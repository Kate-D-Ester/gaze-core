import { expect, test } from "bun:test"
import { BinocularRecorder } from "../src/domain/binocular/recorder"

test("writes both eye observations and scene measurements before finalizing video", async () => {
  const batches: any[] = []
  let finished = false
  const runtime = {
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id: string, json: string) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => { finished = true; return [{ role: "eye2", uri: "file:///right.mp4", mimeType: "video/mp4", sizeBytes: 42 }] },
    loadRecordingSession: async () => null,
  }
  const recorder = new BinocularRecorder(runtime)
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.append({ timestamp: 10, eyeId: 2, sceneId: 1, confidence: 0.9, position: [0.4, 0.5], pixels: [256, 240], valid: true, reason: "", extrapolated: false }, { first: [0.1, 0.2], second: [0.3, 0.4] })
  const result = await recorder.stop()
  expect(batches[0].records[0].eyes.second).toEqual([0.3, 0.4])
  expect(batches[0].records[0].gaze).toEqual([0.4, 0.5])
  expect(finished).toBe(true)
  expect(result.videos[0].role).toBe("eye2")
})

test("recovers pending gaze data when the native recorder stops unexpectedly", async () => {
  const batches: any[] = []
  let nativeStopCalls = 0
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => { nativeStopCalls++; return [] },
    loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.append({ timestamp: 10, eyeId: 1, sceneId: 1, confidence: 0.9, position: [0.4, 0.5], pixels: [1, 2], valid: true, reason: "", extrapolated: false }, null)
  const result = await recorder.finishExternal([{ role: "eye", uri: "file:///left.mp4", mimeType: "video/mp4", sizeBytes: 42 }])
  expect(batches[0].records).toHaveLength(1)
  expect(nativeStopCalls).toBe(0)
  expect(result.videos[0].role).toBe("eye")
})

test("reattaches to an active session without starting a second native recording", async () => {
  let starts = 0
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => { starts++; return { sessionId: "sample", mimeType: "video/mp4" } },
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [],
    loadRecordingSession: async () => null,
  })
  recorder.attach({ id: "sample", startedAt: Date.now() }, 3)
  recorder.append({ timestamp: 10, eyeId: 2, sceneId: 1, confidence: 0.9, position: [0.4, 0.5], pixels: [1, 2], valid: true, reason: "", extrapolated: false }, null)
  await recorder.stop()
  expect(starts).toBe(0)
  expect(batches[0].records).toHaveLength(1)
})

test("persists a background capture gap with the gaze batch", async () => {
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.appendGap({ id: "gap", mode: "eye-tracking", startedAt: 10, resumedAt: 20, durationMs: 10 })
  await recorder.stop()
  expect(batches[0].captureGaps[0].durationMs).toBe(10)
})

test("preserves the capture timestamps for both eye frames and the scene frame", async () => {
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.append({ timestamp: 150, eyeId: 1, sceneId: 2, eyeTimestamp: 100, sceneTimestamp: 120, confidence: 0.9, position: [0.4, 0.5], pixels: [1, 2], valid: true, reason: "", extrapolated: false }, { first: [0.1, 0.2], second: [0.3, 0.4], timestampsNs: [100_000_000, 105_000_000] })
  await recorder.stop()
  expect(batches[0].records[0].eyeTimestampNs).toBe(100_000_000)
  expect(batches[0].records[0].sceneTimestampNs).toBe(120_000_000)
  expect(batches[0].records[0].eyes.timestampsNs).toEqual([100_000_000, 105_000_000])
})

test("aligns a gaze row to the recording start using monotonic scene time", async () => {
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4", startedAtNs: 100_000_000 }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.append({ timestamp: 150, eyeId: 1, sceneId: 2, eyeTimestamp: 120, sceneTimestamp: 140, confidence: 0.9, position: [0.4, 0.5], pixels: [1, 2], valid: true, reason: "", extrapolated: false }, null)
  await recorder.stop()
  expect(batches[0].records[0].elapsedMs).toBe(40)
})

test("records both raw eye observations even before gaze calibration", async () => {
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  const observation = { frameId: 5, timestampNs: 1_000_000, width: 640, height: 480, status: "tracking" as const, pupil: { x: 4, y: 5, major: 2, minor: 1, angle: 0, confidence: 0.9 }, gazeFeature: null }
  recorder.appendEye("eye", observation)
  recorder.appendEye("eye2", { ...observation, frameId: 6 })
  await recorder.stop()
  expect(batches[0].eyeObservations.map((item: any) => item.role)).toEqual(["eye", "eye2"])
  expect(batches[0].eyeObservations[1].pupil.x).toBe(4)
})

test("marks missing eye-tracking data when frames resume after a long gap", async () => {
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  const frame = { frameId: 1, timestampNs: 1_000_000_000, width: 640, height: 480, status: "tracking" as const, pupil: null, gazeFeature: null }
  recorder.appendEye("eye", frame)
  recorder.appendEye("eye", { ...frame, frameId: 2, timestampNs: 3_000_000_000 })
  await recorder.stop()
  expect(batches[0].captureGaps[0].kind).toBe("eye-observation-gap")
  expect(batches[0].captureGaps[0].durationMs).toBe(2000)
  expect(batches[0].captureGaps[0].eyeRole).toBe("eye")
})

test("marks an unfinished eye-data gap when recording stops without another frame", async () => {
  const batches: any[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4", startedAtNs: 1_000_000_000 }),
    appendRecordingBatch: async (_id, json) => { batches.push(JSON.parse(json)) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.closeEyeGaps(3_000_000_000)
  await recorder.stop()
  expect(batches[0].captureGaps).toHaveLength(2)
  expect(batches[0].captureGaps[0].resumedAt).toBeNull()
  expect(batches[0].captureGaps[0].durationMs).toBe(2000)
})

test("snapshots current gaze rows without stopping the native recording", async () => {
  const rows: unknown[] = []
  let stopped = false
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "live", mimeType: "video/mp4" }),
    appendRecordingBatch: async (_id, json) => { rows.push(...JSON.parse(json).records) },
    stopRecording: async () => { stopped = true; return [] },
    loadRecordingSession: async () => JSON.stringify({ id: "live", records: rows }),
  })
  await recorder.start({ id: "live", startedAt: Date.now() })
  recorder.append({ timestamp: 10, eyeId: 1, sceneId: 2, confidence: 0.9, position: [0.4, 0.5], pixels: [1, 2], valid: true, reason: "", extrapolated: false }, null)
  const current = await recorder.snapshot()
  expect(current.records).toHaveLength(1)
  expect(stopped).toBe(false)
})

test("uses the native recording start time instead of the earlier request time", async () => {
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "delayed", mimeType: "video/mp4", startedAtWallMs: 3000, startedAtNs: 3_000_000_000 }),
    appendRecordingBatch: async () => {}, stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  const result = await recorder.start({ id: "delayed", startedAt: 1000 })
  expect(result.startedAtWallMs).toBe(3000)
  expect((await recorder.snapshot()).recordingStartedAtWallMs).toBe(3000)
})

test("does not include a scene frame captured before recording started", async () => {
  const rows: unknown[] = []
  const recorder = new BinocularRecorder({
    startRecording: async () => ({ sessionId: "sample", mimeType: "video/mp4", startedAtNs: 100_000_000 }),
    appendRecordingBatch: async (_id, json) => { rows.push(...JSON.parse(json).records) },
    stopRecording: async () => [], loadRecordingSession: async () => null,
  })
  await recorder.start({ id: "sample", startedAt: Date.now() })
  recorder.append({ timestamp: 120, eyeId: 1, sceneId: 2, sceneTimestamp: 90, confidence: 0.9, position: [0.4, 0.5], pixels: [1, 2], valid: true, reason: "", extrapolated: false }, null)
  await recorder.stop()
  expect(rows).toHaveLength(0)
})
