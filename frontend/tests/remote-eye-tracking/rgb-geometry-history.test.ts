import { expect, test } from "bun:test"
import {
  inspectRgbFace,
  prepareBlazeGazeGeometry,
} from "../../apps/web/src/features/remote-eye-tracking/rgb-features"
import {
  reusableRgbGeometry,
  RgbLidReadoutGuard,
} from "../../apps/web/src/features/remote-eye-tracking/rgb-geometry-history"
import type { RgbGeometryHistory } from "../../apps/web/src/features/remote-eye-tracking/rgb-geometry-history.types"
import { face } from "./face-fixture"

const history: RgbGeometryHistory = {
  model: { faceWidthCm: 38.4, depth: 65 },
  width: 640,
  height: 480,
  timestamp: 1000,
}

test.each([640, 1280, 1920])(
  "lid compensation scales with eye size at %i pixels and releases for a downward glance",
  (width) => {
    const height = width * 0.75
    const geometry = inspectRgbFace(face(), width, height)
    if (!geometry.valid) throw Error(geometry.reason)
    for (const sign of [-1, 1]) {
      const guard = new RgbLidReadoutGuard()
      const changed = structuredClone(geometry)
      guard.read(geometry, [0.5, 0.6], [0.1, 0.2], 1000, width, height)
      for (const eye of changed.eyes) eye.apertureRatio! += sign * 0.08
      changed.pose.x += 0.002
      changed.irisOffsets[1] += 0.004
      changed.irisOffsets[3] -= 0.004
      const guarded = guard.read(
        changed,
        [0.52, 0.6 - sign * 0.18],
        [0.12, 0.2 - sign * 0.1],
        1200,
        width,
        height
      )
      expect(guarded.point).toEqual([0.5, 0.6])
      expect(guarded.direction).toEqual([0.1, 0.2])
      const reading = structuredClone(changed)
      reading.irisOffsets[0] += 0.007
      reading.irisOffsets[2] += 0.007
      expect(
        guard.read(reading, [0.56, 0.48], null, 1240, width, height).point[0]
      ).toBe(0.56)
      changed.irisOffsets[1] += 0.026
      changed.irisOffsets[3] += 0.026
      const glance = guard.read(
        changed,
        [0.52, 0.88],
        null,
        1300,
        width,
        height
      )
      expect(glance.point).toEqual([0.52, 0.88])
      expect(glance.weight).toBe(0)
    }
  }
)

test("lid-only widening preserves vertical gaze while genuine iris, head and camera changes release immediately", () => {
  const geometry = inspectRgbFace(face(), 640, 480)
  if (!geometry.valid) throw Error(geometry.reason)
  const wide = structuredClone(geometry)
  for (const eye of wide.eyes) eye.apertureRatio! += 0.12
  const guard = new RgbLidReadoutGuard()
  const read = (g: typeof geometry, t: number, y: number) =>
    guard.read(g, [0.6, y], [0.2, y - 0.5], t, 640, 480)
  read(geometry, 1000, 0.4)
  expect(read(wide, 1030, 0.7).point).toEqual([0.6, 0.4])
  expect(read(wide, 1060, 0.7).direction![1]).toBeCloseTo(-0.1)
  const glance = structuredClone(wide)
  glance.irisOffsets[1] += 0.035
  glance.irisOffsets[3] += 0.035
  expect(read(glance, 1090, 0.76).point[1]).toBe(0.76)
  read(geometry, 1140, 0.4)
  const turned = structuredClone(wide)
  turned.pose.pitch += 0.05
  expect(read(turned, 1170, 0.7).point[1]).toBe(0.7)
  read(geometry, 1200, 0.4)
  guard.reset()
  expect(read(wide, 1230, 0.7).point[1]).toBe(0.7)
  expect(read(geometry, 2400, 0.4).point[1]).toBe(0.4)
  expect(guard.read(wide, [0.6, 0.7], null, 2430, 1280, 960).point[1]).toBe(0.7)
})

test("a brief blink cannot replace person scale with a quantized iris measurement", () => {
  const reopened = face()
  for (const index of [469, 474]) {
    reopened.faceLandmarks[0][index].x += 1 / 640
  }
  for (const index of [471, 476]) {
    reopened.faceLandmarks[0][index].x -= 1 / 640
  }
  const geometry = inspectRgbFace(reopened, 640, 480)
  if (!geometry.valid) {
    throw new Error(geometry.reason)
  }
  const retained = reusableRgbGeometry(history, {
    width: 640,
    height: 480,
    timestamp: 1120,
    reason: "blink",
  })
  const input = prepareBlazeGazeGeometry(geometry, 640, 480, retained)
  expect(input.faceWidthCm).toBeCloseTo(38.4)
  expect(input.faceOrigin.every(Number.isFinite)).toBe(true)
})

test("fresh valid frames reuse the reconstructed model without changing their timestamp", () => {
  const retained = reusableRgbGeometry(history, {
    width: 640,
    height: 480,
    timestamp: 1200,
    reason: null,
  })
  expect(retained).toEqual({ faceWidthCm: 38.4, depth: 65 })
  expect(history.timestamp).toBe(1000)
})

test("face loss, ambiguous faces and invalid geometry cannot reuse person scale", () => {
  for (const reason of [
    "face-not-found",
    "multiple-faces",
    "pose-unavailable",
  ]) {
    expect(
      reusableRgbGeometry(history, {
        width: 640,
        height: 480,
        timestamp: 1120,
        reason,
      })
    ).toBeUndefined()
  }
})

test("expired, changed-resolution and nonmonotonic contexts cannot reuse geometry", () => {
  for (const frame of [
    { width: 640, height: 480, timestamp: 2001, reason: null },
    { width: 1280, height: 960, timestamp: 1120, reason: null },
    { width: 640, height: 480, timestamp: 999, reason: null },
    { width: 640, height: 480, timestamp: NaN, reason: null },
  ]) {
    expect(reusableRgbGeometry(history, frame)).toBeUndefined()
  }
})

test("gradual bilateral lid changes cannot drag the reference during a fixation", () => {
  const geometry = inspectRgbFace(face(), 640, 480)
  if (!geometry.valid) throw Error(geometry.reason)
  for (const sign of [-1, 1]) {
    const guard = new RgbLidReadoutGuard()
    for (let i = 0; i <= 160; i++) {
      const frame = structuredClone(geometry)
      const delta = sign * (1 - Math.abs(i - 80) / 80)
      for (const eye of frame.eyes) eye.apertureRatio! += 0.06 * delta
      const result = guard.read(
        frame,
        [0.5 + 0.09 * delta, 0.4 - 0.18 * delta],
        [0, 0.1 - 0.12 * delta],
        i * 50,
        640,
        480
      )
      expect(Math.abs(result.point[1] - 0.4)).toBeLessThan(0.015)
      expect(Math.abs(result.point[0] - 0.5)).toBeLessThan(0.01)
      expect(Math.abs(result.direction![1] - 0.1)).toBeLessThan(0.01)
    }
  }
})

test("a subtle shared lid change keeps the mobile response unchanged", () => {
  const geometry = inspectRgbFace(face(), 640, 480)
  if (!geometry.valid) throw Error(geometry.reason)
  const guard = new RgbLidReadoutGuard("mobile")
  guard.read(geometry, [0.5, 0.4], null, 0, 640, 480)
  for (const eye of geometry.eyes) eye.apertureRatio! -= 0.015
  expect(guard.read(geometry, [0.5, 0.45], null, 50, 640, 480).weight).toBe(0)
})
