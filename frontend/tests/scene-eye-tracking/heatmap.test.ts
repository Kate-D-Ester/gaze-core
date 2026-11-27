import { expect, test } from "bun:test"
import { buildHeatmap } from "../../apps/web/src/features/scene-eye-tracking/heatmap"
import type { GazeMeasurement } from "../../apps/web/src/features/scene-eye-tracking/scene.types"
function point(
  time: number,
  position: [number, number] | null = [0.5, 0.5],
  valid = true
): GazeMeasurement {
  return {
    timestamp: time,
    position,
    pixels: null,
    valid,
    eyeId: time,
    sceneId: time,
    eyeTimestamp: time,
    sceneTimestamp: time,
    confidence: 0.9,
    reason: "",
    extrapolated: false,
  }
}
test("heatmap weights dwell time and conserves mass rather than counting frames", () => {
  const map = buildHeatmap([point(100), point(200), point(300)], 20, 10)
  expect(map.totalDwellMs).toBe(200)
  expect(map.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(200, 3)
  expect(map.weights[5 * 20 + 10]).toBeGreaterThan(map.weights[0])
})
test("heatmap excludes invalid, outside-frame and dropout-gap intervals", () => {
  const map = buildHeatmap(
    [
      point(100),
      point(200, null, false),
      point(300, [1.1, 0.4]),
      point(1000),
      point(1600),
    ],
    20,
    10
  )
  expect(map.totalDwellMs).toBe(0)
})

test("heatmap includes only the requested time range, including partial intervals", () => {
  const map = buildHeatmap([point(100), point(200), point(300)], 20, 10, {
    startMs: 150,
    endMs: 250,
  })
  expect(map.totalDwellMs).toBe(100)
  expect(map.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 3)
})

test("a selected time range does not bridge missing or stale gaze samples", () => {
  const map = buildHeatmap(
    [point(0), point(100, null, false), point(200), point(600)],
    20,
    10,
    { startMs: 25, endMs: 500 }
  )
  expect(map.totalDwellMs).toBe(0)
})

test("validates a recording-relative time range", async () => {
  const { recordingHeatmapRange } =
    await import("../../apps/web/src/features/scene-eye-tracking/heatmap")
  expect(recordingHeatmapRange("0.5", "1.5", 2000, 10000)).toEqual({
    startMs: 10500,
    endMs: 11500,
  })
  expect(recordingHeatmapRange("", "", 2000, 10000)).toEqual({
    startMs: 10000,
    endMs: 12000,
  })
  expect(() => recordingHeatmapRange("2", "1", 2000, 10000)).toThrow()
  expect(() => recordingHeatmapRange("0", "3", 2000, 10000)).toThrow()
})

test("a heat-map export rejects a range without any valid gaze dwell", async () => {
  const { heatmapCanvas } =
    await import("../../apps/web/src/features/scene-eye-tracking/heatmap")
  const background = { width: 640, height: 480 } as HTMLCanvasElement
  expect(() =>
    heatmapCanvas([point(100), point(200, null, false)], background, {
      startMs: 100,
      endMs: 200,
    })
  ).toThrow("No valid gaze")
})

test("unverified preview gaze is included only with explicit opt-in", () => {
  const samples = [
    { ...point(100, [0.4, 0.5], false), preview: true },
    { ...point(200, [0.4, 0.5], false), preview: true },
    { ...point(300, [0.4, 0.5], false), preview: false },
  ]
  expect(buildHeatmap(samples, 20, 10).totalDwellMs).toBe(0)
  expect(buildHeatmap(samples, 20, 10, undefined, true).totalDwellMs).toBe(100)
})

test("video frames use a recent gaze window aligned to the recorded scene video", async () => {
  const { heatmapVideoFrameRange, heatmapVideoBounds } =
    await import("../../apps/web/src/features/scene-eye-tracking/heatmap-video")
  const range = { startMs: 12000, endMs: 18000 }
  expect(heatmapVideoBounds(range, 10000, 500)).toEqual({
    startSeconds: 1.5,
    endSeconds: 7.5,
  })
  expect(heatmapVideoFrameRange(range, 10000, 500, 3)).toEqual({
    startMs: 12500,
    endMs: 13500,
  })
  expect(heatmapVideoFrameRange(range, 10000, 500, 1.5)).toBeNull()
  expect(heatmapVideoFrameRange(range, 10000, 500, 9)).toEqual({
    startMs: 17000,
    endMs: 18000,
  })
  expect(() =>
    heatmapVideoBounds({ startMs: 10000, endMs: 10400 }, 10000, 500)
  ).toThrow()
})
