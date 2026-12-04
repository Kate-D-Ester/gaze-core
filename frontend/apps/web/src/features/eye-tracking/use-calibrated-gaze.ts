import { useEffect, useState } from "react"
import { BinocularFrameSynchronizer } from "./calibration"
import { synchronizedHeadPose } from "./head-tracking/head-pose"
import { GazeFrameSynchronizer } from "./head-tracking/head-synchronization"
import { getScreenGaze } from "./screen-gaze"
import type { ScreenGazeReading } from "./screen-gaze.types"
import type { UseCalibratedGazeOptions } from "./use-calibrated-gaze.types"
export function useCalibratedGaze({
  calibration,
  eye,
  secondEye,
  head,
  headHistory,
  onDiagnosticReading,
}: UseCalibratedGazeOptions): ScreenGazeReading {
  const [reading, setReading] = useState<ScreenGazeReading>({
    point: null,
    status: "not-calibrated",
    message: "Calibrate your screen first.",
  })
  useEffect(() => {
    const synchronizer = new GazeFrameSynchronizer()
    const binocularSynchronizer = new BinocularFrameSynchronizer()
    const timer = setInterval(() => {
      const now = performance.now()
      let frame = eye.current
      let pose = head.current
      if (calibration?.headCompensation && headHistory) {
        const pair = synchronizer.read(frame, headHistory.current, now)
        frame = pair?.eye ?? eye.current
        pose = pair?.head ?? null
      }
      const pair = secondEye
        ? binocularSynchronizer.read(frame, secondEye.current, now)
        : null
      const next = getScreenGaze(calibration, frame, pose, now, pair)
      const timestamp = calibration?.binocular
        ? pair?.timestamp
        : frame?.timestamp
      if (calibration && onDiagnosticReading) {
        onDiagnosticReading({
          mode: "live",
          now,
          eye: frame,
          head: head.current,
          pairedHead: synchronizedHeadPose(pose, frame?.timestamp ?? NaN, now),
          point: next.point,
          status: next.status,
        })
      }
      if (next.status !== "tracking" || !next.point) {
        setReading((current) => {
          if (
            !current.point &&
            !next.point &&
            current.status === next.status &&
            current.message === next.message
          ) {
            return current
          }
          return { ...next, timestamp }
        })
        return
      }
      // Keep measurement output unsmoothed. Only the shared bubble filters its display.
      setReading({ ...next, timestamp })
    }, 40)
    return () => clearInterval(timer)
  }, [calibration, eye, secondEye, head, headHistory, onDiagnosticReading])
  return reading
}
