import { expect, test } from "bun:test"
import { createHeatmapArchiveEntry } from "../../apps/web/src/features/gaze-recording/heatmap-archive"
import { createSessionLog } from "../../apps/web/src/features/scene-eye-tracking/session"

test("keeps each recording's timestamps and gaze samples independent in its archive entry", () => {
  const log = createSessionLog(100, { coordinateSpace: "normalized-screen" })
  log.endedAt = 300
  log.measurements.push({
    timestamp: 150,
    position: [0.2, 0.4],
    valid: true,
    eyeId: 1,
    sceneId: null,
    eyeTimestamp: 150,
    sceneTimestamp: null,
    confidence: 0.8,
    pixels: null,
    reason: "",
    extrapolated: false,
  })
  const entry = createHeatmapArchiveEntry("screen", log, 640, 480, null)
  expect(entry.id).toContain("screen:")
  expect(entry.startedAt).toBe(100)
  expect(entry.durationMs).toBe(200)
  expect(entry.samples).toEqual([
    { timestamp: 150, position: [0.2, 0.4], valid: true },
  ])
  log.measurements[0]!.position![0] = 0.9
  expect(entry.samples[0]!.position![0]).toBe(0.2)
})

test("imports a saved scene session without mistaking unrelated data for gaze", async () => {
  const { importHeatmapArchiveEntry } =
    await import("../../apps/web/src/features/gaze-recording/heatmap-archive")
  const log = createSessionLog(100, { sceneWidth: 800, sceneHeight: 600 })
  log.endedAt = 300
  log.measurements.push({
    timestamp: 150,
    position: [0.2, 0.4],
    valid: true,
    eyeId: 1,
    sceneId: 2,
    eyeTimestamp: 150,
    sceneTimestamp: 150,
    confidence: 0.8,
    pixels: null,
    reason: "",
    extrapolated: false,
  })
  const item = importHeatmapArchiveEntry("scene", {
    ...log,
    coordinates: "camera-image: normalized x right / y down",
  })
  expect(item.samples).toHaveLength(1)
  expect([item.width, item.height]).toEqual([800, 600])
  expect(item.background).toBeNull()
  expect(() =>
    importHeatmapArchiveEntry("screen", { ...log, coordinates: "camera-image" })
  ).toThrow()
})

test("workspace cleanup saves an active recording but never overwrites an already saved one", async () => {
  const { preserveActiveHeatmap } =
    await import("../../apps/web/src/features/gaze-recording/heatmap-archive")
  const log = createSessionLog(100, {})
  log.endedAt = 200
  let stops = 0
  let saves = 0
  let active = false
  const recorder = {
    getSnapshot: () => ({
      recording: active,
      finalizing: false,
      log,
      background: null,
    }),
    stop: async () => {
      stops++
    },
  }
  const save = async () => {
    saves++
    return true
  }
  await preserveActiveHeatmap(recorder, "screen", save)
  expect(stops).toBe(0)
  expect(saves).toBe(0)
  active = true
  await preserveActiveHeatmap(recorder, "screen", save)
  expect(stops).toBe(1)
  expect(saves).toBe(1)
})

test("preserves diagnostic preview status in saved and imported scene recordings", async () => {
  const { importHeatmapArchiveEntry } =
    await import("../../apps/web/src/features/gaze-recording/heatmap-archive")
  const log = createSessionLog(100, { sceneWidth: 800, sceneHeight: 600 })
  log.endedAt = 300
  log.measurements.push({
    timestamp: 150,
    position: [0.2, 0.4],
    valid: false,
    preview: true,
    eyeId: 1,
    sceneId: 2,
    eyeTimestamp: 150,
    sceneTimestamp: 150,
    confidence: 0.8,
    pixels: null,
    reason: "Accuracy check required",
    extrapolated: false,
  })
  const saved = createHeatmapArchiveEntry("scene", log, 800, 600, null)
  const imported = importHeatmapArchiveEntry("scene", {
    ...log,
    coordinates: "camera-image: normalized",
  })
  expect(saved.samples[0]?.preview).toBe(true)
  expect(imported.samples[0]?.preview).toBe(true)
  expect(saved.samples[0]?.valid).toBe(false)
  expect(imported.samples[0]?.valid).toBe(false)
})

test("scene session import preserves the video start offset for synchronized export", async () => {
  const { importHeatmapArchiveEntry } =
    await import("../../apps/web/src/features/gaze-recording/heatmap-archive")
  const log = createSessionLog(100, {
    sceneWidth: 800,
    sceneHeight: 600,
    videos: { scene: { offsetMs: 125 } },
  })
  log.endedAt = 300
  const item = importHeatmapArchiveEntry("scene", {
    ...log,
    coordinates: "camera-image: normalized",
  })
  expect(item.videoStartOffsetMs).toBe(125)
  expect(
    createHeatmapArchiveEntry("scene", log, 800, 600, null).videoStartOffsetMs
  ).toBe(125)
})
