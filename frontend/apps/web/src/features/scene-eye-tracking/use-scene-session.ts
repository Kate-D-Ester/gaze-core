import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { BinocularFrameSynchronizer } from "../eye-tracking/calibration"
import type {
  TrackerController,
  TrackerSource,
} from "../eye-tracking/use-tracker.types"
import { measuredPair } from "./rig-camera-input"
import type { MeasuredRigProfile } from "./rig-profile"
import { readCalibrationMethod } from "./calibration-preferences"
import { MIN_EYE_CONFIDENCE } from "./calibration"
import { sceneEyeEvidence } from "./eye-evidence"
import type {
  EyeModel,
  FrameDimensions,
} from "../eye-tracking/eye-tracking.types"
import type { SceneCamera } from "./scene-camera"
import type { SceneSource } from "./scene-camera.types"
import { SceneSession } from "./scene-session"
export function stableSceneCameraKey(
  source: TrackerSource | SceneSource | null,
  processed?: FrameDimensions
) {
  if (!source) {
    return null
  }
  const size = source.captureSize
  const distinctCaptureSize =
    size &&
    (size.width !== processed?.width || size.height !== processed?.height)
  return JSON.stringify([
    source.kind,
    source.deviceId || source.url || source.name,
    ...(distinctCaptureSize ? [size.width, size.height] : []),
  ])
}
export function stableSceneSetupKey(
  tracker: TrackerController,
  camera: SceneCamera,
  lockedModel: EyeModel | null
) {
  const scene = camera.getSnapshot()
  if (
    !tracker.settings.locked ||
    !tracker.source ||
    !scene.source ||
    !lockedModel ||
    tracker.dimensions.width <= 0 ||
    tracker.dimensions.height <= 0 ||
    camera.rawCanvas.width <= 0 ||
    camera.rawCanvas.height <= 0
  ) {
    return null
  }
  return JSON.stringify([
    stableSceneCameraKey(tracker.source, tracker.dimensions),
    tracker.settings,
    tracker.dimensions,
    tracker.transform,
    scene.transform,
    stableSceneCameraKey(scene.source, camera.rawCanvas),
    camera.rawCanvas.width,
    camera.rawCanvas.height,
    lockedModel.center,
    lockedModel.radius,
  ])
}
export function useSceneSession(
  tracker: TrackerController,
  camera: SceneCamera,
  identity: string,
  secondTracker?: TrackerController,
  measuredRig?: MeasuredRigProfile | null
) {
  const [session] = useState(
    () =>
      new SceneSession(readCalibrationMethod(), 2_000, {
        allowEarlyHandLock: true,
      })
  )
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const binocular = !!secondTracker
  const secondFrame = secondTracker?.frame
  const secondLocked = secondTracker?.settings.locked
  const secondTransform = secondTracker?.transform
  const pairing = useRef({
    synchronizer: new BinocularFrameSynchronizer(),
    previousId: null as number | null,
    measuredIds: [-1, -1],
    previousIssue: null as string | null,
    sequence: 0,
  })
  useEffect(() => {
    session.setCameraOrientation({
      eye: tracker.transform,
      secondEye: secondTransform,
      scene: camera.getSnapshot().transform,
    })
  }, [session, tracker.transform, secondTransform, camera, identity])
  useEffect(() => {
    session.invalidate()
    session.setBinocular(binocular)
    pairing.current.synchronizer = new BinocularFrameSynchronizer()
    pairing.current.measuredIds = [-1, -1]
    pairing.current.previousId = null
    pairing.current.previousIssue = null
  }, [session, identity, binocular])
  useEffect(() => {
    const frame = tracker.frame
    const now = performance.now()
    if (measuredRig && secondTracker) {
      const capture = pairing.current
      const pair = measuredPair(tracker, secondTracker, measuredRig, now)
      if (pair) {
        if (pair.eyeIds.some((id, i) => id <= capture.measuredIds[i])) {
          return
        }
        capture.measuredIds = pair.eyeIds
        capture.previousIssue = null
        session.addEye(
          {
            id: ++capture.sequence,
            timestamp: Math.min(...pair.eyeTimestamps),
            valid: true,
            feature: null,
            confidence: pair.confidence,
            measuredEyeTimes: pair.eyeTimestamps,
            measuredRays: pair.rays,
          },
          now
        )
      } else if (!capture.previousIssue) {
        capture.previousIssue = "Waiting for two fresh eye rays."
        session.addEye(
          {
            id: ++capture.sequence,
            timestamp: now,
            valid: false,
            feature: null,
            confidence: 0,
            reason: capture.previousIssue,
          },
          now
        )
      }
      return
    }
    if (binocular) {
      const capture = pairing.current
      const candidate = capture.synchronizer.read(
        tracker.settings.locked ? frame : null,
        secondLocked ? (secondFrame ?? null) : null,
        now
      )
      const pair =
        candidate && candidate.confidence >= MIN_EYE_CONFIDENCE
          ? candidate
          : null
      const id = pair?.id ?? null
      let issue = null
      let timestamp = now
      if (!pair) {
        const left = sceneEyeEvidence(frame, tracker.settings.locked, now)
        const right = sceneEyeEvidence(secondFrame ?? null, !!secondLocked, now)
        const leftTime = left.observation?.timestamp ?? now
        const rightTime = right.observation?.timestamp ?? now
        // Loss and recovery must use the same clock. Worker delivery time
        // can be later than the capture time of the next valid pair.
        if (!right.ready && left.ready) {
          issue = `Right eye · ${right.hint}`
          timestamp = rightTime
        } else if (!left.ready && right.ready) {
          issue = `Left eye · ${left.hint}`
          timestamp = leftTime
        } else {
          issue = "Waiting for fresh, synchronized readings from both eyes."
          timestamp = Math.min(leftTime, rightTime)
        }
      }
      if (capture.previousId !== id || capture.previousIssue !== issue) {
        capture.previousId = id
        capture.previousIssue = issue
        session.addEye(
          {
            timestamp: Number.isFinite(timestamp) ? timestamp : now,
            confidence: 0,
            feature: null,
            ...pair,
            id: ++capture.sequence,
            valid: !!pair,
            ...(issue ? { reason: issue } : {}),
          },
          now
        )
      }
      return
    }
    if (!frame) {
      return
    }
    const { observation } = sceneEyeEvidence(
      frame,
      tracker.settings.locked,
      now
    )
    if (observation) {
      session.addEye(observation, now)
    }
  }, [
    session,
    tracker.frame,
    tracker.settings.locked,
    identity,
    binocular,
    secondFrame,
    secondLocked,
    tracker,
    secondTracker,
    measuredRig,
  ])
  useEffect(() => {
    const measure = () => {
      const now = performance.now()
      session.measure(camera.latest, now)
      session.checkCaptureFreshness(now)
    }
    const unsubscribe = camera.subscribe(measure)
    const timer = setInterval(measure, 100)
    return () => {
      unsubscribe()
      clearInterval(timer)
    }
  }, [camera, session])
  return { session, ...state }
}
