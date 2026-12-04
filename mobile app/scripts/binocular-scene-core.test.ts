import { describe, expect, test } from "bun:test"
import { compactSceneCalibration, isSceneCalibrationProfile, SceneSession } from "../src/domain/binocular/web-scene-core"

describe("web binocular scene calibration on mobile", () => {
  test("prevents the one-point shortcut when both eyes are enabled", () => {
    const session = new SceneSession("one-point")
    session.setBinocular(true)
    session.setMethod("one-point")
    expect(session.getSnapshot().method).toBe("hand")
  })
  test("captures and restores the same five-point hand calibration as the web", () => {
    const session = new SceneSession("hand")
    session.setBinocular(true)
    session.startCapture("calibration", { fixedDistance: true })
    expect(session.getSnapshot().binocular).toBe(true)
    expect(session.getSnapshot().capture).toBe("calibration")
    expect(session.getSnapshot().collection?.target).toEqual([0.5, 0.5])
    const targets = [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.85, 0.85], [0.15, 0.85]] as const
    let id = 0
    for (const [x, y] of targets) {
      expect(session.getSnapshot().collection?.target).toEqual([x, y])
      for (let frame = 0; frame < 32; frame++) {
        const time = ++id * 50
        session.addEye({ id, timestamp: time, feature: [x - 0.5, y - 0.5], secondEye: [0.3 - x, y], confidence: 0.95, valid: true }, time)
        session.observeReference({ scene: { id, timestamp: time, width: 640, height: 480, generation: 1 }, kind: "hand", position: [x, y] }, time)
      }
    }
    const state = session.getSnapshot()
    expect(state.calibration).not.toBeNull()
    expect(state.capture).toBeNull()
    expect(state.validation).toBeNull()
    expect(state.collection?.holds).toHaveLength(5)
    const transform = { rotation: 0, mirrorX: false, mirrorY: false }
    const profile = {
      id: "five", name: "Five points", updatedAt: new Date().toISOString(),
      method: "hand", offset: [0, 0], delayMs: 0, unverified: true,
      calibration: compactSceneCalibration(state.calibration!),
      setup: { trackerFormat: "spatial", binocular: true, fingerprint: "rig", orientation: { eye: transform, scene: transform } },
    }
    expect(isSceneCalibrationProfile(profile)).toBe(true)
    if (isSceneCalibrationProfile(profile)) {
      const restored = new SceneSession("hand")
      restored.setBinocular(true)
      restored.restoreCalibration(profile)
      expect(restored.getSnapshot().fixedDistance).toBe(true)
      expect(restored.getSnapshot().calibration).toEqual(profile.calibration)
    }
  })
  test("a pupil dropout pauses the current hold and resumes with fresh pairs", () => {
    const session = new SceneSession("marker", 2_000)
    session.setBinocular(true)
    session.startCapture("calibration")
    const observe = (id: number, available = true) => {
      const time = id * 50
      session.addEye({
        id,
        timestamp: time,
        feature: available ? [0, 0] : null,
        secondEye: available ? [0, 0] : undefined,
        confidence: available ? 0.9 : 0,
        valid: available,
      }, time)
      session.observeReference({
        scene: { id, timestamp: time, width: 640, height: 480, generation: 1 },
        kind: "marker",
        position: [0.5, 0.5],
      }, time)
      session.checkCaptureFreshness(time)
    }
    observe(1)
    session.lockPoint()
    for (let id = 2; id <= 16; id++) observe(id)
    const before = session.getSnapshot().collection!
    expect(before.samples).toBeGreaterThan(0)
    for (let id = 17; id <= 44; id++) observe(id, false)
    const paused = session.getSnapshot().collection!
    expect(paused.status).toBe("paused")
    expect(paused.samples).toBe(before.samples)
    expect(paused.progress).toBe(before.progress)
    for (let id = 45; id <= 80 && session.getSnapshot().collection?.status !== "saved"; id++) observe(id)
    expect(session.getSnapshot().collection?.status).toBe("saved")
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
