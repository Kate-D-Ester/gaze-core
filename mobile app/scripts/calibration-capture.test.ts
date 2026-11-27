import { expect, test } from "bun:test"
import type { EyeObservation, SceneObservation } from "../src/cameras/types"
import { readCalibrationSample, type CalibrationTarget } from "../src/domain/scene/calibration-capture"

const target: CalibrationTarget = { point: [0.5, 0.5], kind: "marker" }
const transform = { rotation: 0, mirrorX: false, mirrorY: false } as const
const eye: EyeObservation = {
  frameId: 2,
  timestampNs: 1_900_000_000,
  width: 640,
  height: 480,
  pupil: { x: 120, y: 100, major: 20, minor: 10, angle: 0, confidence: 0.9 },
  gazeFeature: { x: 0.01, y: 0.02 },
  model: { x: 120, y: 110, radius: 40, samples: 30, coverage: 0.7, ready: true, progress: 1 },
  status: "tracking",
}
const scene: SceneObservation = {
  frameId: 3,
  timestampNs: 1_920_000_000,
  width: 640,
  height: 480,
  hands: [],
  marker: { center: { x: 0.505, y: 0.5 }, corners: [], confidence: 0.9 },
}
const read = (eyeValue = eye, sceneValue = scene, eyeReceivedAt = 1930) => readCalibrationSample(
  { value: eyeValue, receivedAt: eyeReceivedAt },
  { value: sceneValue, receivedAt: 1930 },
  target, transform, 20, 1940
)

test("a pending calibration point requires fresh tracked pupil and synchronized target evidence", () => {
  expect(read({ ...eye, status: "lost", pupil: null, gazeFeature: null })).toBeNull()
  expect(read(eye, scene, 1600)).toBeNull()
  expect(read(eye, { ...scene, timestampNs: 1_780_000_000 })).toBeNull()
  expect(read(eye, { ...scene, marker: { ...scene.marker!, center: { x: 0.65, y: 0.5 } } })).toBeNull()
  expect(read()).toMatchObject({ frameId: 2, sceneFrameId: 3, feature: [0.01, 0.02], scene: [0.505, 0.5] })
})
