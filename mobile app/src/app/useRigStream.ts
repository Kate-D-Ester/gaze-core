import { useCallback, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"
import type {
  SceneClient,
  SceneFrame,
  SceneHold,
  ScenePrediction,
  SceneRig,
  SceneStream,
} from "../domain/scene-client"
import { collect } from "../domain/rig-frames"
import { isValidDepth, makeTarget, targetOptions } from "../domain/scene-client"

export function useRigStream(
  client: SceneClient,
  rig: SceneRig | undefined,
  report: (text: string) => void,
) {
  const [prediction, setPrediction] = useState<ScenePrediction>()
  const [tracking, setTracking] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [verified, setVerified] = useState(false)
  const [holds, setHolds] = useState<SceneHold[]>([])
  const [depth, setDepth] = useState("")
  const [refitting, setRefitting] = useState(false)
  const options = targetOptions(rig, holds, refitting)
  const stream = useRef<SceneStream | null>(null)
  const hold = useRef<SceneHold | null>(null)
  const generation = useRef(0)
  const last = useRef(0)
  const sent = useRef(new Map<number, number>())
  const stop = useCallback(() => {
    generation.current++
    sent.current.clear()
    stream.current?.close()
    stream.current = null
    hold.current = null
    setPrediction(undefined)
    setTracking(false)
    setCapturing(false)
  }, [])
  const reset = useCallback(() => {
    stop()
    setVerified(false)
    setHolds([])
    setDepth("")
    setRefitting(false)
  }, [stop])
  useEffect(() => {
    const state = AppState.addEventListener("change", (value) => {
      if (value !== "active") stop()
    })
    const timer = setInterval(() => {
      if (Date.now() - last.current > 250) setPrediction(undefined)
      if (hold.current && Date.now() - last.current > 5000) {
        stop()
        report(
          "No steady synchronized rays. Check camera resolutions, model locks and pupil visibility.",
        )
      }
    }, 32)
    return () => {
      state.remove()
      clearInterval(timer)
      stop()
    }
  }, [stop, report])
  const receive = useCallback((frame: SceneFrame) => {
    if (stream.current) {
      const now = Date.now()
      for (const [seq, at] of sent.current) {
        if (now - at > 250) sent.current.delete(seq)
      }
      const oldest = Math.min(
        frame.scene.time,
        frame.left?.time ?? frame.now,
        frame.right?.time ?? frame.now,
      )
      sent.current.set(frame.seq, now - (frame.now - oldest))
      stream.current.send(frame)
    }
    const target = hold.current
    if (target && Date.now() - last.current >= 900 && collect(target, frame)) {
      hold.current = null
      setCapturing(false)
      setHolds((old) => [...old, target])
      setDepth("")
    }
  }, [])
  async function verify() {
    if (!rig || !options.canVerify) return
    setVerified(false)
    const id = generation.current
    const result = await client.calibrate(rig.id, {
      revision: rig.revision,
      holds,
      checkOnly: options.checking ? true : undefined,
    })
    if (id !== generation.current) return
    reset()
    setVerified(true)
    return result
  }
  async function start() {
    if (!rig?.ready || !verified) return
    report("")
    setTracking(true)
    const id = ++generation.current
    const fail = (error: string) => {
      if (id === generation.current) {
        stop()
        report(error)
      }
    }
    try {
      const connection = await client.connect(
        rig,
        (point) => {
          if (id !== generation.current) return
          const at = sent.current.get(point.seq)
          if (at === undefined || Date.now() - at > 250) return
          last.current = at
          setPrediction(point)
        },
        fail,
      )
      if (id !== generation.current) connection.close()
      else stream.current = connection
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to start tracking.")
    }
  }
  function tap(pixel: SceneHold["pixel"]) {
    if (!rig || verified || tracking || capturing) return
    if (!isValidDepth(depth, options.requireDepth)) {
      report("Enter a distance between 80 and 10000 mm.")
      return
    }
    const target = makeTarget(pixel, depth, options)
    last.current = Date.now()
    report("")
    setVerified(false)
    hold.current = target
    setCapturing(true)
  }
  return {
    prediction,
    tracking,
    capturing,
    holds,
    options,
    switchFit: () => {
      reset()
      setRefitting(options.checking)
    },
    depth,
    setDepth,
    stop,
    reset,
    receive,
    start,
    tap,
    verified,
    verify,
    undo: () => setHolds(holds.slice(0, -1)),
  }
}
