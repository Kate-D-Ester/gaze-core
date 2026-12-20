import { useEffect, useRef, useState } from "react"
import type {
  RemoteCalibration,
  RemoteObservation,
  CalibrationSample,
} from "./remote-eye-tracking.types"
import type { ServerReading, ServerFrame } from "./preview.types"
import { AuthorizationError, preview, measurement, training } from "./preview"

// Give a slow detector time to replace its last point, bounded by source age.
// This allowance only affects display. It never changes the measurement time.
export function livePreviewLifetime(endToEndMs?: number) {
  return endToEndMs !== undefined && Number.isFinite(endToEndMs)
    ? Math.min(750, Math.max(350, endToEndMs + 300))
    : 350
}

export function useServerPoint(
  model: RemoteCalibration | null,
  samples: CalibrationSample[],
  observation: RemoteObservation | null,
  epoch: number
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
    let pending: ServerFrame | null = null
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
      pending = null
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
        latest = null
        pending = null
        setReading(null)
        return
      }
      if (pending) {
        latest = value
        return
      }
      if (socket?.readyState !== WebSocket.OPEN) {
        return
      }
      pending = value
      socket.send(
        JSON.stringify({
          type: "frame",
          sequence: ++sequence,
          epoch: value.epoch,
          observation: measurement(value.observation),
        })
      )
      clearTimeout(watchdog)
      watchdog = setTimeout(disconnect, 3000)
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
            const fit =
              samples.length >= 90 &&
              samples.length <= 600 &&
              model?.targetCount === 5 &&
              !model.headCorrection &&
              !model.motionFit &&
              !model.webcamDrift &&
              model.webcamTurnGain === undefined
            ws.send(
              JSON.stringify(
                fit
                  ? {
                      type: "fit",
                      mode: model.mode,
                      samples: training(samples),
                      viewport: { width: innerWidth, height: innerHeight },
                    }
                  : { type: "restore", model }
              )
            )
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
              if (performance.now() - frame.observation.timestamp < 350) {
                submit(frame)
              }
            }
            return
          }
          if (
            response.type !== "point" ||
            !pending ||
            sequence !== response.sequence
          ) {
            return
          }
          const { observation: sample, epoch: sampleEpoch } = pending
          pending = null
          clearTimeout(watchdog)
          clearTimeout(expiry)
          const remaining =
            livePreviewLifetime(sample.timing?.endToEndMs) -
            (performance.now() - sample.timestamp)
          if (remaining > 0) {
            setReading({
              model: model!,
              observation: sample,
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
  }, [model, samples])
  useEffect(() => {
    send.current?.(observation ? { observation, epoch } : null)
  }, [model, samples, observation, epoch])
  const current =
    reading?.model === model &&
    reading?.epoch === epoch &&
    observation &&
    !observation.reason
      ? reading
      : null
  return { reading: current, status }
}
