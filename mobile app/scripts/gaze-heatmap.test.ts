import { expect, test } from "bun:test"
import { buildGazeHeatmap } from "../src/domain/heatmap"

test("weights valid gaze by elapsed time and clips partial intervals to the selected range", () => {
  const map = buildGazeHeatmap([
    { elapsedMs: 0, gaze: [0.25, 0.5], valid: true },
    { elapsedMs: 100, gaze: [0.25, 0.5], valid: true },
    { elapsedMs: 200, gaze: [0.75, 0.5], valid: true },
  ], 20, 10, { startMs: 50, endMs: 150 })
  expect(map.totalDwellMs).toBe(100)
  expect(map.weights.reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 3)
})

test("does not join over invalid gaze, gaps, or positions outside the image", () => {
  const map = buildGazeHeatmap([
    { elapsedMs: 0, gaze: [0.5, 0.5], valid: true },
    { elapsedMs: 50, gaze: null, valid: false },
    { elapsedMs: 100, gaze: [1.2, 0.5], valid: true },
    { elapsedMs: 200, gaze: [0.5, 0.5], valid: true },
    { elapsedMs: 700, gaze: [0.5, 0.5], valid: true },
  ], 20, 10, { startMs: 0, endMs: 700 })
  expect(map.totalDwellMs).toBe(0)
})

test("exports a time-selected density map and labels empty data instead of inventing gaze", async () => {
  const { gazeHeatmapSvg } = await import("../src/domain/heatmap")
  const svg = gazeHeatmapSvg([
    { elapsedMs: 0, gaze: [0.25, 0.5], valid: true },
    { elapsedMs: 100, gaze: [0.25, 0.5], valid: true },
    { elapsedMs: 200, gaze: [0.25, 0.5], valid: true },
  ], { width: 640, height: 480 }, { rotation: 90, mirrorX: true, mirrorY: false }, "abc", { startMs: 50, endMs: 150 })
  expect(svg).toContain('viewBox="0 0 480 640"')
  expect(svg).toContain('translate(240 320) scale(-1 1) rotate(90)')
  expect(svg).toContain('100 ms')
  expect(svg).toContain('data-heatmap-cell=')
  const empty = gazeHeatmapSvg([], { width: 640, height: 480 }, { rotation: 0, mirrorX: false, mirrorY: false }, "")
  expect(empty).toContain('No valid gaze in this range')
})

test("uses the native recording start for range duration and sample timing", async () => {
  const { heatmapRecordingDuration, recordingElapsedMs } = await import("../src/domain/heatmap")
  const session = { startedAt: 1000, recordingStartedAtWallMs: 3000, stoppedAt: 8000 }
  expect(heatmapRecordingDuration(session, 9000)).toBe(5000)
  expect(recordingElapsedMs(5_500_000_000, 3_000_000_000, 6000, 3000)).toBe(2500)
  expect(recordingElapsedMs(null, null, 6000, 3000)).toBe(3000)
})
