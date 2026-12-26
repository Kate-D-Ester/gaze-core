import { useCallback, useEffect, useRef, useState } from "react"
import type { SceneClient } from "./scene-client"
import type {
  Inputs,
  SceneRig,
  SceneHold,
  ScenePrediction,
  SceneStream,
  SceneFrame,
} from "./scene.types"
import { frameTimes, readRays } from "./inputs"

export function useSceneStream(
  inputs: Inputs,
  client: SceneClient,
  rig?: SceneRig
) {
  const [status, setStatus] = useState("")
  const [live, setLive] = useState(false)
  const [point, setPoint] = useState<ScenePrediction>()
  const [collecting, setCollecting] = useState(false)
  const [verified, setVerified] = useState(false)
  const [holds, setHolds] = useState<SceneHold[]>([])
  const current = useRef(inputs)
  const channel = useRef<SceneStream | null>(null)
  const generation = useRef(0)
  const seq = useRef(0)
  const valid = useRef(new Map<number, number>())
  const pending = useRef<SceneHold | undefined>(undefined)
  const started = useRef(0)
  const last = useRef<SceneFrame | undefined>(undefined)
  const shownAt = useRef(0)
  useEffect(() => {
    current.current = inputs
  })
  const stop = useCallback(() => {
    generation.current++
    channel.current?.close()
    channel.current = null
    pending.current = undefined
    last.current = undefined
    valid.current.clear()
    setPoint(undefined)
    setLive(false)
    setCollecting(false)
    setStatus("")
  }, [])
  const reset = useCallback(() => {
    stop()
    setVerified(false)
    setHolds([])
  }, [stop])
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) {
        stop()
      }
    }
    document.addEventListener("visibilitychange", hidden)
    return () => {
      document.removeEventListener("visibilitychange", hidden)
      stop()
    }
  }, [stop])
  useEffect(() => {
    if (!rig || (!collecting && !live)) {
      return
    }
    const timer = setInterval(() => {
      const now = performance.now()
      if (collecting && now - started.current >= 10000) {
        stop()
        setStatus(
          "No steady hold. Check each eye lock, timing and pupil visibility."
        )
        return
      }
      if (collecting && now - started.current < 900) {
        return
      }
      const frame = readRays(current.current, rig, seq.current + 1, now)
      if (!frame) {
        valid.current.clear()
        setPoint(undefined)
        return
      }
      if (now - shownAt.current > 250) {
        setPoint(undefined)
      }
      const previous = last.current
      const times = frameTimes(frame)
      if (previous) {
        const prior = frameTimes(previous)
        if (times.some((t, i) => t <= prior[i])) {
          return
        }
        if (pending.current && times.some((t, i) => t - prior[i] > 350)) {
          pending.current.frames = []
        }
      }
      last.current = frame
      seq.current = frame.seq
      const hold = pending.current
      if (hold) {
        hold.frames.push(frame)
        const span =
          Math.min(...times) - Math.max(...frameTimes(hold.frames[0]))
        if (hold.frames.length >= 8 && span >= 720) {
          pending.current = undefined
          setHolds((list) => [...list, hold])
          setCollecting(false)
          setStatus("Hold recorded.")
        }
      } else if (channel.current) {
        const queue = valid.current
        for (const [id, time] of queue) {
          if (now - time > 250) {
            queue.delete(id)
          }
        }
        queue.set(frame.seq, Math.min(...times))
        channel.current.send(frame)
      }
    }, 16)
    return () => clearInterval(timer)
  }, [rig, collecting, live, stop])

  function record(hold: SceneHold) {
    if (live || collecting) {
      return
    }
    setVerified(false)
    pending.current = hold
    started.current = performance.now()
    setCollecting(true)
    setStatus("Look at the real target. Hold still.")
  }
  async function verify() {
    if (!rig) {
      return
    }
    setVerified(false)
    const id = generation.current
    const result = await client.calibrate(rig.id, {
      revision: rig.revision,
      holds,
      checkOnly: rig.ready && holds.length === 1 ? true : undefined,
    })
    if (id !== generation.current) {
      return
    }
    reset()
    setVerified(true)
    return result
  }
  async function start() {
    if (!rig?.ready || !verified || live) {
      return
    }
    const token = ++generation.current
    setLive(true)
    setStatus("Connecting to the active rig…")
    const failed = (message: string) => {
      if (token !== generation.current) {
        return
      }
      stop()
      setStatus(message)
    }
    try {
      const session = await client.connect(
        rig,
        (result) => {
          const time = valid.current.get(result.seq)
          if (
            token !== generation.current ||
            time === undefined ||
            performance.now() - time > 250
          ) {
            return
          }
          shownAt.current = time
          setPoint(result)
        },
        failed
      )
      if (token !== generation.current) {
        session.close()
        return
      }
      channel.current = session
      setStatus("Live · waiting for synchronized eye vectors")
    } catch (error) {
      failed(
        error instanceof Error ? error.message : "Scene connection failed."
      )
    }
  }
  return {
    live,
    point,
    collecting,
    holds,
    status,
    start,
    record,
    stop,
    reset,
    verified,
    verify,
    undo: () => setHolds((list) => list.slice(0, -1)),
  }
}
