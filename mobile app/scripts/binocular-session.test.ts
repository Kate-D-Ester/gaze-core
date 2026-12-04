import { expect, test } from "bun:test"
import { MobileBinocularSession } from "../src/domain/binocular/session"
import type { EyeObservation, SceneObservation } from "../src/cameras/types"

function eye(frameId: number, timestampNs: number): EyeObservation {
  return { frameId, timestampNs, width: 640, height: 480, status: "tracking",
    pupil: { x: 2, y: 3, major: 2, minor: 1, angle: 0, confidence: 0.95 },
    gazeFeature: { x: 0.1, y: 0.2 }, gazeRay: { origin: [0, 0, 60], direction: [0.1, 0.2, -1] } }
}

test("binocular session requires both eyes and preserves their independent gaze rays", () => {
  const session = new MobileBinocularSession()
  expect(session.addEye("eye", eye(1, 1_000_000_000), true, 1000)).toBeNull()
  const pair = session.addEye("eye2", eye(2, 1_020_000_000), true, 1020)
  expect(pair?.rays?.first.origin).toEqual([0, 0, 60])
  expect(pair?.rays?.second.direction).toEqual([0.1, 0.2, -1])
  expect(session.addEye("eye2", eye(3, 1_400_000_000), true, 1400)).toBeNull()
})

test("invalid scene observations cannot invent a calibration target", () => {
  const session = new MobileBinocularSession()
  session.engine.startCapture("calibration")
  const scene: SceneObservation = { frameId: 1, timestampNs: 1_000_000_000, width: 640, height: 480, hands: [], marker: null }
  session.addScene(scene, 1000, { rotation: 0, mirrorX: false, mirrorY: false })
  expect(session.engine.getSnapshot().collection?.samples).toBe(0)
})

test("recordings retrieve the eye pair used for a measured sample", () => {
  const session = new MobileBinocularSession()
  session.addEye("eye", eye(1, 1_000_000_000), true, 1000)
  session.addEye("eye2", eye(2, 1_020_000_000), true, 1020)
  expect(session.getEyePair(2)?.secondEye).toEqual([0.1, 0.2])
  session.reset()
  expect(session.getEyePair(2)).toBeNull()
})

test("does not arm calibration for a hand missing required landmarks", () => {
  const collect = (count: number) => {
    const session = new MobileBinocularSession()
    session.engine.startCapture("calibration")
    const landmarks = Array.from({ length: count }, () => ({ x: 0.5, y: 0.5, z: 0 }))
    for (let index = 0; index < 3; index++) {
      const ms = 1000 + 50 * index
      session.addEye("eye", eye(index * 2 + 1, ms * 1_000_000), true, ms)
      session.addEye("eye2", eye(index * 2 + 2, ms * 1_000_000), true, ms)
      session.addScene({ frameId: index + 1, timestampNs: ms * 1_000_000, width: 640, height: 480, hands: [{ handedness: "Right", confidence: 1, landmarks }], marker: null }, ms, { rotation: 0, mirrorX: false, mirrorY: false })
    }
    return session.engine.getSnapshot().collection?.canLock
  }
  expect(collect(21)).toBe(true)
  expect(collect(9)).toBe(false)
})

test("completes depth calibration and validation through the mobile camera adapter", async () => {
  const { BINOCULAR_CALIBRATION_TARGETS, VALIDATION_TARGETS } = await import("../src/domain/binocular/web-scene-core")
  const session = new MobileBinocularSession()
  session.engine.startCapture("calibration")
  let id = 0
  const feed = (x: number, y: number, depth: number) => {
    const point = [(x - 0.5) * depth, (y - 0.5) * depth * 0.75, depth]
    const ray = (center: [number, number, number]): [number, number, number] => [center[0] - point[0]!, point[1]! - center[1], center[2] - point[2]!]
    const first = ray([-78, 10, -15]); const second = ray([-15, 10, -15])
    const ms = ++id * 50
    const observation = (frameId: number, direction: [number, number, number]): EyeObservation => ({
      ...eye(frameId, ms * 1_000_000),
      gazeRay: { origin: [0, 0, 60], direction },
      gazeFeature: { x: direction[0] / -direction[2], y: direction[1] / -direction[2] },
    })
    session.addEye("eye", observation(id * 2, first), true, ms)
    session.addEye("eye2", observation(id * 2 + 1, second), true, ms)
    session.addScene({ frameId: id, timestampNs: ms * 1_000_000, width: 640, height: 480,
      hands: [{ handedness: "Right", confidence: 0.95, landmarks: Array.from({ length: 21 }, () => ({ x, y, z: 0 })) }], marker: null }, ms,
      { rotation: 0, mirrorX: false, mirrorY: false })
  }
  const hold = (x: number, y: number, depth: number) => {
    for (let frame = 0; frame < 35; frame++) { feed(x, y, depth); if (session.engine.getSnapshot().collection?.canLock) session.engine.lockPoint() }
  }
  hold(0.5, 0.5, 450)
  expect(session.engine.getSnapshot().depthSweep).toBe("ready")
  session.engine.startDepthSweep()
  for (let frame = 0; frame < 60; frame++) feed(0.5, 0.5, 350 + 650 * (1 - Math.abs(frame - 30) / 30))
  session.engine.finishDepthSweep()
  for (const [index, [x, y]] of BINOCULAR_CALIBRATION_TARGETS.entries()) if (index) hold(x, y, index % 2 ? 900 : 450)
  expect(session.engine.getSnapshot().calibration?.geometry?.assumedEyeSpacingMm).toBe(63)
  expect(session.engine.getSnapshot().capture).toBe("validation")
  for (const [x, y] of VALIDATION_TARGETS) hold(x, y, 750)
  expect(session.engine.getSnapshot().validation?.passed).toBe(true)
  feed(0.73, 0.41, 1000)
  expect(session.engine.getSnapshot().measurement?.valid).toBe(true)
  expect(session.engine.getSnapshot().measurement?.position?.[0]).toBeCloseTo(0.73, 2)
  expect(session.engine.getSnapshot().measurement?.geometry3D?.distanceMm).toBeGreaterThan(0)
}, 20000)
