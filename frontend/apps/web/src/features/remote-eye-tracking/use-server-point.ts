import { useEffect, useRef, useState } from "react"
import type {
  RemoteCalibration,
  RemoteObservation,
  Point,
} from "./remote-eye-tracking.types"
import type {
  ServerSample,
  DisplayCorrection,
  ServerReading,
  ServerFrame,
} from "./preview.types"
import { SCREEN_ACCEPTED_FRAME_MAX_AGE_MS } from "../tracking-calibration/screen-calibration-protocol"
import {
  AuthorizationError,
  LIVE_PREVIEW_MAX_AGE_MS,
  preview,
  measurement,
  livePreviewLifetime,
} from "./preview"

export function serverPoint(sample: RemoteObservation | null): Point | null {
  return (sample as ServerSample | null)?.servicePoint ?? null
}

export function useServerPoint(
  model: RemoteCalibration | null,
  observation: RemoteObservation | null,
  epoch: number,
  display?: DisplayCorrection,
  validating = false
) {
  const [reading, setReading] = useState<ServerReading | null>(null)
  const [status, setStatus] = useState("Connecting")
  const send = useRef<((value: ServerFrame | null) => void) | null>(null)
  useEffect(() => {
    const runtime = preview()
    if (!model || !runtime?.ticket || !runtime.endpoint) {
      return
    }
    const url = new URL("/api/tracking/stream", runtime.endpoint)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    let stopped = false
    let socket: WebSocket | undefined
    let retry: ReturnType<typeof setTimeout>
    let watchdog: ReturnType<typeof setTimeout>
    let expiry: ReturnType<typeof setTimeout>
    let sequence = 0
    let lastReply: { at: number; interval: number } | undefined
    // Validation needs a continuous series of distinct camera frames.
    // Bound outstanding work and keep only the newest unsent frame.
    const pending = new Map<number, ServerFrame>()
    let latest: ServerFrame | null = null
    let delay = 500
    function queue(value: ServerFrame | null) {
      latest = value
    }
    send.current = queue
    function disconnect() {
      if (stopped) {
        return
      }
      if (socket) {
        socket.onclose = null
        socket.close()
        socket = undefined
      }
      pending.clear()
      lastReply = undefined
      latest = null
      send.current = queue
      clearTimeout(watchdog)
      clearTimeout(expiry)
      setReading(null)
      setStatus("Tracking disconnected · reconnecting")
      retry = setTimeout(connect, delay)
      delay = Math.min(delay * 2, 15000)
    }
    function submit(value: ServerFrame | null) {
      if (!value) {
        clearTimeout(watchdog)
        clearTimeout(expiry)
        lastReply = undefined
        latest = null
        pending.clear()
        setReading(null)
        return
      }
      const liveLimit = model?.mode === "webcam" ? 2 : 1
      if (pending.size >= (value.validating ? 4 : liveLimit)) {
        latest = value
        return
      }
      if (socket?.readyState !== WebSocket.OPEN) {
        return
      }
      latest = null
      pending.set(++sequence, value)
      socket.send(
        JSON.stringify({
          type: "frame",
          sequence,
          epoch: value.epoch,
          display: value.display,
          observation: measurement(value.observation),
        })
      )
      if (pending.size === 1) {
        clearTimeout(watchdog)
        watchdog = setTimeout(disconnect, 3000)
      }
    }
    async function connect() {
      try {
        const ticket = await runtime!.ticket!()
        if (stopped) {
          return
        }
        setReading(null)
        setStatus("Connecting")
        const ws = new WebSocket(url)
        socket = ws
        watchdog = setTimeout(disconnect, 10000)
        ws.onopen = () => ws.send(JSON.stringify({ ticket }))
        ws.onclose = disconnect
        ws.onmessage = ({ data }) => {
          if (stopped || ws !== socket) {
            return
          }
          let response
          try {
            response = JSON.parse(data)
            if (!response || typeof response.type !== "string") {
              throw Error()
            }
          } catch {
            disconnect()
            return
          }
          if (response.type === "authorized") {
            ws.send(JSON.stringify({ type: "restore", model }))
            return
          }
          if (response.type === "ready") {
            delay = 500
            clearTimeout(watchdog)
            setStatus("Connected")
            send.current = submit
            if (latest) {
              const frame = latest
              latest = null
              if (
                performance.now() - frame.observation.timestamp <
                livePreviewLifetime(frame.observation.timing?.endToEndMs)
              ) {
                submit(frame)
              }
            }
            return
          }
          const frame = pending.get(response.sequence)
          if (response.type !== "point" || !frame) {
            return
          }
          const { observation: sample, epoch: sampleEpoch, display } = frame
          // WebSocket responses are ordered. Ignore any superseded replies.
          for (const id of pending.keys()) {
            if (id <= response.sequence) {
              pending.delete(id)
            }
          }
          clearTimeout(watchdog)
          if (pending.size) {
            watchdog = setTimeout(disconnect, 3000)
          }
          clearTimeout(expiry)
          const now = performance.now()
          const age = now - sample.timestamp
          // A burst of fast replies can alternate with a regular longer gap.
          // Decay the recent peak instead of shrinking the window on each burst.
          if (
            model?.mode === "webcam" &&
            !frame.validating &&
            response.point &&
            age < LIVE_PREVIEW_MAX_AGE_MS
          ) {
            const interval: number =
              lastReply && now - lastReply.at < LIVE_PREVIEW_MAX_AGE_MS
                ? Math.max(now - lastReply.at, lastReply.interval * 0.9)
                : 0
            lastReply = { at: now, interval }
          } else {
            lastReply = undefined
          }
          // Account for transport latency as well as detector time. Preserve
          // the source timestamp and reject replies beyond the hard limit.
          const maxAgeMs = frame.validating
            ? SCREEN_ACCEPTED_FRAME_MAX_AGE_MS
            : livePreviewLifetime(
                sample.timing?.endToEndMs,
                model?.mode === "webcam" ? age : 0,
                lastReply?.interval
              )
          const remaining = maxAgeMs - age
          const validPoint = (point: unknown) =>
            point === null ||
            (Array.isArray(point) &&
              point.length === 2 &&
              point.every(Number.isFinite))
          if (
            !validPoint(response.point) ||
            (display && !validPoint(response.calibrated))
          ) {
            disconnect()
            return
          }
          const weight = response.areaWeight
          if (
            weight !== undefined &&
            (!Number.isFinite(weight) || weight < 0 || weight > 1)
          ) {
            disconnect()
            return
          }
          if (remaining > 0) {
            setReading({
              maxAgeMs: frame.validating
                ? livePreviewLifetime(sample.timing?.endToEndMs)
                : maxAgeMs,
              model: model!,
              observation: Object.assign(
                { ...sample },
                {
                  servicePoint: response.point,
                  serviceAreaWeight: weight,
                  serviceStabilized: response.stabilized === true,
                }
              ),
              display,
              calibrated: display ? response.calibrated : response.point,
              before: response.before,
              point: response.point,
              epoch: sampleEpoch,
            })
          } else {
            setReading(null)
          }
          expiry = setTimeout(() => setReading(null), Math.max(0, remaining))
          if (latest) {
            const next = latest
            latest = null
            submit(next)
          }
        }
      } catch (error) {
        if (
          !stopped &&
          error instanceof AuthorizationError &&
          runtime?.unauthorized
        ) {
          runtime.unauthorized()
          return
        }
        disconnect()
      }
    }
    void connect()
    return () => {
      stopped = true
      send.current = null
      clearTimeout(retry)
      clearTimeout(expiry)
      clearTimeout(watchdog)
      socket?.close()
    }
  }, [model])
  useEffect(() => {
    send.current?.(
      observation ? { observation, epoch, display, validating } : null
    )
  }, [model, observation, epoch, display, validating])
  const current =
    reading?.model === model &&
    reading?.epoch === epoch &&
    reading?.display === display &&
    observation &&
    !observation.reason
      ? reading
      : null
  return { reading: current, status }
}
