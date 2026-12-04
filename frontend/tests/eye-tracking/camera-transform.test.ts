import { expect, test } from "bun:test"
import { applyCameraResolution } from "../../apps/web/src/features/eye-tracking/video-source"
import { applyCameraFrameRate } from "../../apps/web/src/features/eye-tracking/video-source"
import { cameraResolutionPresets } from "../../apps/web/src/features/eye-tracking/video-source"
import {
  cameraFrameGeometry,
  normalizeCameraTransform,
} from "../../apps/web/src/features/eye-tracking/camera-transform"

test("a camera resolution change preserves other constraints and requests an exact native size", async () => {
  let settings = { width: 640, height: 480 }
  let applied: MediaTrackConstraints | undefined
  const track = {
    getSettings: () => settings,
    getCapabilities: () => ({ resizeMode: ["none", "crop-and-scale"] }),
    getConstraints: () => ({ frameRate: { max: 30 } }),
    async applyConstraints(constraints: MediaTrackConstraints) {
      applied = constraints
      settings = { width: 1280, height: 720 }
    },
  } as MediaStreamTrack
  await expect(
    applyCameraResolution(track, { width: 1280, height: 720 })
  ).resolves.toBe(true)
  expect(applied).toEqual({
    frameRate: { max: 30 },
    width: { exact: 1280 },
    height: { exact: 720 },
    resizeMode: { exact: "none" },
  })
})

test("portrait camera options include the native 600 × 800 and 624 × 832 sizes", () => {
  const track = {
    getSettings: () => ({ width: 1152, height: 720 }),
    getCapabilities: () => ({
      width: { min: 96, max: 1536 },
      height: { min: 96, max: 1536 },
      aspectRatio: { min: 0.5, max: 2 },
    }),
  } as unknown as MediaStreamTrack
  const options = cameraResolutionPresets(track)
  expect(options).toContainEqual({ width: 600, height: 800 })
  expect(options).toContainEqual({ width: 624, height: 832 })
})

test("a camera can deliver the requested output by browser cropping when native mode is unavailable", async () => {
  let settings = { width: 1152, height: 720, resizeMode: "none" }
  const attempts: MediaTrackConstraints[] = []
  const track = {
    getSettings: () => settings,
    getCapabilities: () => ({ resizeMode: ["none", "crop-and-scale"] }),
    getConstraints: () => ({ frameRate: { max: 20 } }),
    async applyConstraints(constraints: MediaTrackConstraints) {
      attempts.push(constraints)
      if (
        (constraints.resizeMode as ConstrainDOMStringParameters)?.exact ===
        "none"
      ) {
        throw new DOMException("No native mode", "OverconstrainedError")
      }
      settings = { width: 800, height: 600, resizeMode: "crop-and-scale" }
    },
  } as unknown as MediaStreamTrack
  await expect(
    applyCameraResolution(track, { width: 800, height: 600 })
  ).resolves.toBe(true)
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toEqual({
    frameRate: { max: 20 },
    width: { exact: 800 },
    height: { exact: 600 },
    resizeMode: { exact: "crop-and-scale" },
  })
})

test("non-constraint camera errors do not silently switch to cropping", async () => {
  let attempts = 0
  const track = {
    getSettings: () => ({ width: 1152, height: 720 }),
    getCapabilities: () => ({ resizeMode: ["none", "crop-and-scale"] }),
    async applyConstraints() {
      attempts++
      throw new DOMException("Device stopped", "NotReadableError")
    },
  } as unknown as MediaStreamTrack
  await expect(
    applyCameraResolution(track, { width: 800, height: 600 })
  ).rejects.toThrow()
  expect(attempts).toBe(1)
})

test("a mismatched camera output is rolled back instead of being reported as successful", async () => {
  let settings = { width: 1152, height: 720 }
  const previous = { width: { ideal: 1280 }, height: { ideal: 720 } }
  const attempts: MediaTrackConstraints[] = []
  const track = {
    getSettings: () => settings,
    getCapabilities: () => ({ resizeMode: ["none"] }),
    getConstraints: () => previous,
    async applyConstraints(next: MediaTrackConstraints) {
      attempts.push(next)
      settings =
        attempts.length === 1
          ? { width: 640, height: 480 }
          : { width: 1152, height: 720 }
    },
  } as unknown as MediaStreamTrack
  await expect(
    applyCameraResolution(track, { width: 800, height: 600 })
  ).rejects.toThrow("could not switch")
  expect(attempts[1]).toEqual(previous)
  expect(track.getSettings()).toEqual({ width: 1152, height: 720 })
})

test("an unsupported exact size leaves the active camera resolution in place", async () => {
  const settings = { width: 640, height: 480 }
  const track = {
    getSettings: () => settings,
    async applyConstraints() {
      throw new DOMException("No matching mode", "OverconstrainedError")
    },
  } as unknown as MediaStreamTrack
  await expect(
    applyCameraResolution(track, { width: 800, height: 600 })
  ).rejects.toThrow("This camera could not switch to 800 × 600.")
  expect(track.getSettings()).toEqual({ width: 640, height: 480 })
})

test("a requested frame rate replaces the old limit without changing the chosen resolution", async () => {
  let constraints: MediaTrackConstraints = {
    width: { exact: 640 },
    height: { exact: 480 },
    frameRate: { max: 30 },
  }
  let fps = 30
  const track = {
    getConstraints: () => constraints,
    getSettings: () => ({ width: 640, height: 480, frameRate: fps }),
    async applyConstraints(next: MediaTrackConstraints) {
      constraints = next
      fps = 60
    },
  } as unknown as MediaStreamTrack
  await applyCameraFrameRate(track, 60)
  expect(constraints).toEqual({
    width: { exact: 640 },
    height: { exact: 480 },
    frameRate: { exact: 60 },
  })
})

test("clockwise rotation preserves the full frame and swaps landscape dimensions", () => {
  const frame = cameraFrameGeometry(640, 480, {
    rotation: 90,
    mirrorX: false,
    mirrorY: false,
  })
  expect([frame.width, frame.height]).toEqual([480, 640])
  const [a, b, c, d, e, f] = frame.matrix
  expect(a).toBeCloseTo(0)
  expect(b).toBeCloseTo(1)
  expect(c).toBeCloseTo(-1)
  expect(d).toBeCloseTo(0)
  expect(e).toBeCloseTo(480)
  expect(f).toBeCloseTo(0)
})

test("mirroring operates in the visible frame axes after rotation", () => {
  const frame = cameraFrameGeometry(640, 480, {
    rotation: 90,
    mirrorX: true,
    mirrorY: false,
  })
  const [a, b, c, d, e, f] = frame.matrix
  expect(a).toBeCloseTo(0)
  expect(b).toBeCloseTo(1)
  expect(c).toBeCloseTo(1)
  expect(d).toBeCloseTo(0)
  expect(e).toBeCloseTo(0)
  expect(f).toBeCloseTo(0)
})

test("an arbitrary camera angle expands the canvas instead of cropping corners", () => {
  const frame = cameraFrameGeometry(100, 50, {
    rotation: 30,
    mirrorX: false,
    mirrorY: false,
  })
  expect([frame.width, frame.height]).toEqual([112, 94])
  const [a, b, c, d, e, f] = frame.matrix
  for (const [x, y] of [
    [0, 0],
    [100, 0],
    [100, 50],
    [0, 50],
  ]) {
    const px = a * x + c * y + e
    const py = b * x + d * y + f
    expect(px).toBeGreaterThanOrEqual(0)
    expect(px).toBeLessThanOrEqual(112)
    expect(py).toBeGreaterThanOrEqual(0)
    expect(py).toBeLessThanOrEqual(94)
  }
})

test("camera angles wrap consistently and reject nonfinite input", () => {
  expect(
    normalizeCameraTransform({ rotation: -90, mirrorX: true, mirrorY: false })
  ).toEqual({ rotation: 270, mirrorX: true, mirrorY: false })
  expect(
    normalizeCameraTransform({
      rotation: Infinity,
      mirrorX: false,
      mirrorY: false,
    }).rotation
  ).toBe(0)
})
