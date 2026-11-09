import { describe, expect, test } from "bun:test"
import { SceneSession } from "../src/domain/binocular/web-scene-core"

describe("web binocular scene calibration on mobile", () => {
  test("prevents the one-point shortcut when both eyes are enabled", () => {
    const session = new SceneSession("one-point")
    session.setBinocular(true)
    session.setMethod("one-point")
    expect(session.getSnapshot().method).toBe("hand")
  })
  test("starts the same binocular calibration collector as the web", () => {
    const session = new SceneSession("hand")
    session.setBinocular(true)
    session.startCapture("calibration")
    expect(session.getSnapshot().binocular).toBe(true)
    expect(session.getSnapshot().capture).toBe("calibration")
    expect(session.getSnapshot().collection?.target).toEqual([0.5, 0.5])
  })
})

test("projects converging eye rays into scene space and rejects parallel rays", async () => {
  const { projectBinocularSceneGeometry } = await import("../src/domain/binocular/web-scene-core")
  const rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const model = {
    horizontalFov: 90,
    first: { rotation, translation: [-30, 0, 0] },
    second: { rotation, translation: [30, 0, 0] },
  }
  const rays = {
    first: { origin: [0, 0, 0], direction: [30, 0, 600] },
    second: { origin: [0, 0, 0], direction: [-30, 0, 600] },
  }
  const result = projectBinocularSceneGeometry(model, rays, 640, 480)
  expect(result).not.toBeNull()
  expect(result.position[0]).toBeCloseTo(0.5, 5)
  expect(result.position[1]).toBeCloseTo(0.5, 5)
  expect(result.eyeDistance).toBeCloseTo(600, 2)
  expect(projectBinocularSceneGeometry(model, {
    first: { ...rays.first, direction: [0, 0, 1] },
    second: { ...rays.second, direction: [0, 0, 1] },
  }, 640, 480)).toBeNull()
})

test("pairs each eye frame only when both are fresh and synchronized", async () => {
  const { BinocularFrameSynchronizer } = await import("../src/domain/binocular/web-scene-core")
  const sync = new BinocularFrameSynchronizer()
  const eye = (id: number, timestamp: number) => ({
    id, timestamp,
    gaze: { origin: [0, 0, 60], direction: [0.1, 0.2, -1] },
    detection: { ellipse: { confidence: 0.95 }, tracking: "tracking" },
  })
  expect(sync.read(eye(1, 1000), eye(1, 1100), 1100)).toBeNull()
  const pair = sync.read(eye(2, 1100), eye(2, 1110), 1110)
  expect(pair?.secondEye).toEqual([0.1, 0.2])
  expect(pair?.rays.first.origin).toEqual([0, 0, 60])
  expect(sync.read(eye(2, 1100), eye(2, 1110), 1400)).toBeNull()
})

test("restores a saved mapping when structuredClone is unavailable on the device", async () => {
  const { SceneSession } = await import("../src/domain/binocular/web-scene-core")
  const original = globalThis.structuredClone
  try {
    globalThis.structuredClone = undefined as unknown as typeof structuredClone
    const session = new SceneSession("hand")
    session.setBinocular(true)
    session.restoreCalibration({ calibration: { binocular: {}, bounds: { min: [0, 0], max: [1, 1] }, holds: [] }, method: "hand", offset: [0, 0], delayMs: 0, unverified: true })
    expect(session.getSnapshot().calibration).not.toBeNull()
  } finally { globalThis.structuredClone = original }
})

test("rejects a malformed binocular calibration profile", async () => {
  const { isSceneCalibrationProfile } = await import("../src/domain/binocular/web-scene-core")
  expect(isSceneCalibrationProfile({ calibration: { binocular: {} }, setup: { binocular: true } })).toBe(false)
})
