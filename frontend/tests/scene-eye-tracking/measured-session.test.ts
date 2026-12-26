import { expect, test } from "bun:test"
import {
  SceneSession,
  canUseSceneCalibration,
} from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import type {
  MeasuredGazeModel,
  RigWearerValidation,
} from "../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import type { RigidTransform3D } from "../../apps/web/src/features/eye-tracking/geometry.types"
const pose: RigidTransform3D = {
  rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  translation: [0, 0, 0],
}
const model: MeasuredGazeModel = {
  rigId: "rig",
  poses: { left: pose, right: pose },
  offsetDegrees: { left: [0, 0], right: [0, 0] },
  sceneLens: {
    width: 640,
    height: 480,
    fx: 500,
    fy: 500,
    cx: 300,
    cy: 225,
    distortion: [0, 0, 0, 0],
  },
}
const check: RigWearerValidation = {
  passed: true,
  pairs: 10,
  holds: 1,
  pixelRms: 1,
  maxPixelError: 1,
  normalizedRms: 0.001,
  maxNormalizedError: 0.001,
  angularRmsDegrees: 0.1,
  leftAngularRmsDegrees: 0.1,
  rightAngularRmsDegrees: 0.1,
  targetSeparationDegrees: 10,
  depthRelativeRms: 0.01,
}
test("measured mapping reaches live scene pixels, mirrors with the preview and expires on hardware changes", () => {
  const session = new SceneSession()
  session.setBinocular(true)
  const base = { rotation: 0, mirrorX: false, mirrorY: false } as const
  session.setCameraOrientation({ eye: base, scene: { ...base, mirrorX: true } })
  session.acceptMeasuredWearer(model, check)
  expect(canUseSceneCalibration(session.getSnapshot())).toBe(true)
  const norm = Math.hypot(32, 500)
  session.addEye({
    id: 1,
    timestamp: 100,
    valid: true,
    feature: null,
    confidence: 0.96,
    measuredEyeTimes: [100, 104],
    measuredRays: {
      first: { origin: [-32, 0, 0], direction: [32 / norm, 0, 500 / norm] },
      second: { origin: [32, 0, 0], direction: [-32 / norm, 0, 500 / norm] },
    },
  })
  session.measure(
    { id: 1, generation: 1, timestamp: 104, width: 640, height: 480 },
    110
  )
  const m = session.getSnapshot().measurement
  expect(m?.valid).toBe(true)
  expect(m?.pixels?.[0]).toBeCloseTo(339)
  expect(m?.geometry3D?.distanceMm).toBeCloseTo(500)
  session.measure(
    { id: 2, generation: 1, timestamp: 104, width: 320, height: 240 },
    110
  )
  expect(session.getSnapshot().measurement?.valid).toBe(false)
  session.addEye({
    id: 2,
    timestamp: 1090,
    valid: true,
    feature: null,
    confidence: 0.96,
    measuredEyeTimes: [1090, 1180],
    measuredRays: {
      first: { origin: [-32, 0, 0], direction: [32 / norm, 0, 500 / norm] },
      second: { origin: [32, 0, 0], direction: [-32 / norm, 0, 500 / norm] },
    },
  })
  session.measure(
    { id: 3, generation: 1, timestamp: 1000, width: 640, height: 480 },
    1190
  )
  expect(session.getSnapshot().measurement?.valid).toBe(false)
  session.invalidate()
  expect(canUseSceneCalibration(session.getSnapshot())).toBe(false)
  expect(session.getSnapshot().trace).toHaveLength(0)
})

test("direction-only gaze works with parallel rays and never exports an invented 3D point or restored verification", () => {
  const session = new SceneSession()
  session.setBinocular(true)
  const screen = { ...model, directionOnly: true as const }
  const measure = () => {
    session.addEye({
      id: 3,
      timestamp: 155,
      valid: true,
      confidence: 1,
      feature: null,
      measuredEyeTimes: [155, 160],
      measuredRays: {
        first: { origin: [-32, 0, 0], direction: [0, 0, 1] },
        second: { origin: [32, 0, 0], direction: [0, 0, 1] },
      },
    })
    session.measure(
      { id: 10, generation: 2, timestamp: 159, width: 640, height: 480 },
      165
    )
    return session.getSnapshot().measurement
  }
  session.acceptMeasuredWearer(screen, { ...check, depthRelativeRms: null })
  expect(measure()?.pixels).toEqual([300, 225])
  expect(session.getSnapshot().measurement?.geometry3D).toBeUndefined()
  session.resumeMeasuredWearer(screen)
  expect(measure()?.estimated).toBe(true)
  expect(session.getSnapshot().validation).toBeNull()
  expect(session.getSnapshot().measurement?.valid).toBe(true)
})
