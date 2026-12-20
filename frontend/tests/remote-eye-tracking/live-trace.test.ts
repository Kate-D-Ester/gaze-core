import { expect, test } from "bun:test"
import {
  RemoteCaptureRecorder,
  RemoteLiveTrace,
} from "../../apps/web/src/features/remote-eye-tracking/live-trace"
import type { RemoteLiveTraceEntry } from "../../apps/web/src/features/remote-eye-tracking/live-trace.types"

function reading(timestamp: number): RemoteLiveTraceEntry {
  return {
    observation: {
      timestamp,
      width: 640,
      height: 480,
      feature: [0.02, -0.01],
      pose: {
        kind: "face",
        yaw: 0,
        pitch: 0,
        roll: 0,
        x: 0.5,
        y: 0.5,
        scale: 0.2,
      },
      quality: 0.9,
      reason: null,
      eyes: [],
      faceBox: null,
      basePoint: [0.52, 0.49],
      method: "synthetic",
      processingMs: 1,
    },
    mappedPoint: [1.2, -0.1],
    screenPoint: [1.3, -0.2],
  }
}

test("live diagnostics preserve model and screen coordinates outside the viewport", () => {
  const trace = new RemoteLiveTrace()
  const entry = reading(1000)
  trace.record(entry)
  expect(trace.read(1000)).toEqual([entry])
  expect(trace.read(21001)).toEqual([])
  expect(trace.read(999)).toEqual([])
  expect(trace.read(NaN)).toEqual([])
})

test("live diagnostics are bounded and cannot duplicate or refresh a camera frame", () => {
  const trace = new RemoteLiveTrace()
  for (let timestamp = 0; timestamp <= 30000; timestamp += 10) {
    trace.record(reading(timestamp))
  }
  const entries = trace.read(30000)
  expect(entries).toHaveLength(200)
  expect(entries[0]!.observation.timestamp).toBe(10100)
  expect(entries.at(-1)!.observation.timestamp).toBe(30000)
  trace.record(reading(30000))
  trace.record(reading(29900))
  trace.record(reading(NaN))
  expect(trace.read(30000)).toEqual(entries)
})

test("missing live estimates remain explicit diagnostic gaps", () => {
  const trace = new RemoteLiveTrace()
  const entry = reading(1000)
  entry.observation.reason = "blink"
  entry.observation.feature = null
  entry.mappedPoint = null
  entry.screenPoint = null
  trace.record(entry)
  expect(trace.read(1000)[0]).toEqual(entry)
})

function captureEnvironment() {
  const saved = {
    document: Object.getOwnPropertyDescriptor(globalThis, "document"),
    performance: Object.getOwnPropertyDescriptor(globalThis, "performance"),
    MediaRecorder: Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder"),
    requestAnimationFrame: Object.getOwnPropertyDescriptor(
      globalThis,
      "requestAnimationFrame"
    ),
    cancelAnimationFrame: Object.getOwnPropertyDescriptor(
      globalThis,
      "cancelAnimationFrame"
    ),
  }
  let clock = performance.now()
  const timeOrigin = performance.timeOrigin
  let drawCount = 0
  let trackStops = 0
  let animation: FrameRequestCallback | null = null
  let callback: VideoFrameRequestCallback | null = null
  let recordEmptyVideo = false
  const context = { drawImage: () => drawCount++, fillRect() {}, fillText() {} }
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    captureStream: () => ({ getTracks: () => [{ stop: () => trackStops++ }] }),
  }
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: () => canvas,
  })
  const track = new EventTarget()
  const stream = Object.assign(new EventTarget(), {
    getVideoTracks: () => [track],
  })
  const video = Object.assign(new EventTarget(), {
    readyState: 2,
    videoWidth: 640,
    videoHeight: 480,
    currentTime: 0,
    paused: false,
    ended: false,
    src: "",
    srcObject: stream,
    requestVideoFrameCallback(fn: VideoFrameRequestCallback) {
      callback = fn
      return 1
    },
    cancelVideoFrameCallback() {
      callback = null
    },
  })
  class FakeMediaRecorder {
    static isTypeSupported = () => true
    mimeType = "video/webm"
    state = "inactive"
    ondataavailable: ((event: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null

    start() {
      this.state = "recording"
    }

    stop() {
      this.state = "inactive"
      queueMicrotask(() => {
        if (!recordEmptyVideo)
          this.ondataavailable?.({ data: new Blob(["camera"]) })
        this.onstop?.()
      })
    }
  }
  const globals = {
    document,
    performance: { now: () => clock, timeOrigin },
    MediaRecorder: FakeMediaRecorder,
    requestAnimationFrame(fn: FrameRequestCallback) {
      animation = fn
      return 1
    },
    cancelAnimationFrame() {
      animation = null
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    })
  }
  return {
    document,
    video,
    track,
    canvas,
    get drawCount() {
      return drawCount
    },
    get trackStops() {
      return trackStops
    },
    get pending() {
      return !!callback || !!animation
    },
    emptyVideo() {
      recordEmptyVideo = true
    },
    frame(
      now: number,
      mediaTime: number,
      presentedFrames: number,
      presentationTime: number,
      captureTime?: number,
      drawnAt = now + 0.1
    ) {
      const deliver = callback
      callback = null
      clock = drawnAt
      video.currentTime = mediaTime
      deliver?.(now, {
        mediaTime,
        presentedFrames,
        presentationTime,
        captureTime,
      } as VideoFrameCallbackMetadata)
    },
    animationFrame(now: number, mediaTime: number) {
      const deliver = animation
      animation = null
      clock = now + 0.1
      video.currentTime = mediaTime
      deliver?.(now)
    },
    restore() {
      for (const [key, descriptor] of Object.entries(saved)) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

async function storedEntries(blob: Blob) {
  const data = new DataView(await blob.arrayBuffer())
  const decoder = new TextDecoder()
  const read = (start: number, length: number) =>
    decoder.decode(new Uint8Array(data.buffer, start, length))
  const entries: Record<string, string> = {}
  let offset = 0
  while (data.getUint32(offset, true) === 0x04034b50) {
    expect(data.getUint16(offset + 8, true)).toBe(0)
    const size = data.getUint32(offset + 18, true)
    const length = data.getUint16(offset + 26, true)
    const extra = data.getUint16(offset + 28, true)
    const name = read(offset + 30, length)
    const body = offset + 30 + length + extra
    entries[name] = read(body, size)
    offset = body + size
  }
  return entries
}

test("temporary sessions skip hidden frames and retain both visible intervals", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    recorder.start(env.video as unknown as HTMLVideoElement, { session: true })
    const start = performance.now()
    env.frame(start + 20, 0.02, 1, start + 19)
    env.document.hidden = true
    env.document.dispatchEvent(new Event("visibilitychange"))
    env.video.dispatchEvent(new Event("pause"))
    env.frame(start + 40, 0.04, 2, start + 39)
    expect(env.drawCount).toBe(1)
    expect(recorder.getSnapshot().status).toBe("recording")
    env.document.hidden = false
    env.document.dispatchEvent(new Event("visibilitychange"))
    env.frame(start + 200, 0.2, 3, start + 199)
    const sample = reading(start + 199).observation
    sample.vectors = {
      coordinateSpace: "camera-image-x-right-y-down-z-toward-camera",
      face: null,
      leftEye: null,
      rightEye: null,
    }
    recorder.observe(sample)
    await recorder.stop()
    expect(recorder.getSnapshot()).toMatchObject({
      status: "ready",
      frameCount: 2,
      error: "",
    })
    const entries = await storedEntries(await recorder.archive())
    expect(
      JSON.parse(entries["observations.json"]!)[0].observation.vectors
    ).toEqual(sample.vectors)
    recorder.dispose()
    expect(recorder.getSnapshot().status).toBe("idle")
    await expect(recorder.archive()).rejects.toThrow()
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("calibration capture joins source-time targets and preserves observation gaps", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    const video = env.video as unknown as HTMLVideoElement
    recorder.start(video, { mode: "ir" })
    expect(() => recorder.start(video, {})).toThrow()
    const at = performance.now() + 10
    const target = {
      phase: "calibration" as const,
      stageId: "grid",
      viewport: { width: 1280, height: 720 },
    }
    recorder.target({
      ...target,
      atMs: at + 58,
      targetId: 1,
      target: [0.9, 0.5],
      status: "visible",
    })
    recorder.target({
      ...target,
      atMs: at + 2,
      targetId: 0,
      target: [0.2, 0.5],
      status: "visible",
    })
    recorder.target({
      ...target,
      atMs: at + 52,
      targetId: null,
      target: null,
      status: "transition",
    })
    env.frame(at + 45, 0.1, 1, at + 35, at + 5)
    env.frame(at + 49, 0.1, 1, at + 40, at + 5)
    // The presentation timestamp may land between the callback argument
    // and actual JavaScript execution, as observed in Chrome.
    env.frame(at + 55, 0.2, 2, at + 56, undefined, at + 57)
    const blink = {
      ...reading(at + 5).observation,
      feature: null,
      reason: "blink",
    }
    recorder.observe(blink)
    recorder.observe(blink)
    expect(recorder.getSnapshot().frameCount).toBe(2)
    expect(env.drawCount).toBe(2)
    expect(env.canvas.width).toBe(640)
    expect(env.canvas.height).toBeGreaterThan(480)
    await Promise.all([
      recorder.stop("completed", { verified: false }),
      recorder.stop(),
    ])
    expect(recorder.getSnapshot()).toMatchObject({
      status: "ready",
      frameCount: 2,
      error: "",
    })
    expect(env.pending).toBe(false)
    expect(env.trackStops).toBe(1)
    const entries = await storedEntries(await recorder.archive())
    expect(entries["camera.webm"]).toBe("camera")
    const manifest = JSON.parse(entries["manifest.json"]!)
    expect(manifest).toMatchObject({
      complete: true,
      metadata: { mode: "ir" },
      results: { verified: false },
    })
    const frames = entries["frames.csv"]!.trim()
      .split("\n")
      .map((line) => line.split(","))
    expect(frames).toHaveLength(3)
    const header = frames[0]!
    const values = (name: string) =>
      frames.slice(1).map((row) => row[header.indexOf(name)])
    expect(values("source_ms").map(Number)).toEqual([at + 5, at + 56])
    expect(values("timestamp_quality")).toEqual(["capture", "presentation"])
    expect(values("target_event_index").map(Number)).toEqual([0, 1])
    expect(JSON.parse(entries["observations.json"]!)).toMatchObject([
      { observation: { reason: "blink", feature: null } },
    ])
    expect(() => recorder.start(video, {})).toThrow()
    recorder.clear()
    expect(recorder.getSnapshot().status).toBe("idle")
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("calibration capture fallbacks deduplicate video time and preserve source interruption", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    Reflect.deleteProperty(env.video, "requestVideoFrameCallback")
    Reflect.deleteProperty(env.video, "cancelVideoFrameCallback")
    recorder.start(env.video as unknown as HTMLVideoElement, {})
    const now = performance.now()
    env.animationFrame(now, 0.1)
    env.animationFrame(now + 5, 0.1)
    env.animationFrame(now + 10, 0.2)
    env.track.dispatchEvent(new Event("ended"))
    await recorder.stop()
    const entries = await storedEntries(await recorder.archive())
    expect(JSON.parse(entries["manifest.json"]!)).toMatchObject({
      complete: false,
      reason: "source-ended",
    })
    const frames = entries["frames.csv"]!.trim().split("\n")
    expect(frames).toHaveLength(3)
    expect(frames[1]).toContain(",draw,")
    expect(recorder.getSnapshot().error).toContain("ended")
    expect(env.pending).toBe(false)
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("calibration capture reports empty encoder output and discards late completion on disposal", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    env.emptyVideo()
    recorder.start(env.video as unknown as HTMLVideoElement, {})
    const at = performance.now()
    env.frame(at + 15, 0.1, 1, at + 5)
    await recorder.stop()
    const entries = await storedEntries(await recorder.archive())
    expect(entries["camera.webm"]).toBeUndefined()
    expect(JSON.parse(entries["manifest.json"]!)).toMatchObject({
      complete: false,
    })
    expect(recorder.getSnapshot().error).toContain("video")
    recorder.clear()
    recorder.start(env.video as unknown as HTMLVideoElement, {})
    const stop = recorder.stop("cancelled")
    recorder.dispose()
    await stop
    expect(recorder.getSnapshot().status).toBe("idle")
    expect(env.pending).toBe(false)
    await expect(recorder.archive()).rejects.toThrow()
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("calibration capture stops at the diagnostic limit and retains the submitted frame", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    recorder.start(env.video as unknown as HTMLVideoElement, {})
    const at = performance.now()
    env.frame(at + 15, 0.1, 1, at + 5)
    const observation = reading(at + 5).observation
    recorder.observe({ ...observation, method: "x".repeat(17 * 1024 * 1024) })
    await recorder.stop()
    const entries = await storedEntries(await recorder.archive())
    const manifest = JSON.parse(entries["manifest.json"]!)
    expect(manifest).toMatchObject({
      reason: "diagnostics-limit",
      complete: false,
      frameCount: 1,
      observationCount: 0,
    })
    expect(entries["camera.webm"]).toBe("camera")
    expect(env.pending).toBe(false)
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("calibration capture preserves a substantial result payload and stops on camera resize", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    const video = env.video as unknown as HTMLVideoElement
    recorder.start(video, {})
    expect(() => recorder.clear()).toThrow()
    const at = performance.now()
    recorder.target({
      atMs: at,
      phase: "validation",
      stageId: "validation",
      targetId: 3,
      target: [0.5, 0.6],
      viewport: { width: 640, height: 480 },
      status: "visible",
    })
    env.frame(at + 15, 0.1, 1, at + 5)
    const result = { diagnostics: "x".repeat(600 * 1024) }
    await recorder.stop("completed", result)
    const entries = await storedEntries(await recorder.archive())
    expect(JSON.parse(entries["manifest.json"]!)).toMatchObject({
      complete: true,
      results: result,
    })
    recorder.clear()
    recorder.start(video, {})
    env.video.videoWidth = 800
    env.video.dispatchEvent(new Event("resize"))
    await recorder.stop()
    const partial = await storedEntries(await recorder.archive())
    expect(JSON.parse(partial["manifest.json"]!)).toMatchObject({
      complete: false,
      reason: "dimensions-changed",
      frameCount: 0,
    })
    expect(env.pending).toBe(false)
    expect(env.trackStops).toBe(2)
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("unsupported capture fails at start without leaving a ready bundle", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    Object.defineProperty(globalThis, "MediaRecorder", { value: undefined })
    expect(() =>
      recorder.start(env.video as unknown as HTMLVideoElement, {})
    ).toThrow("cannot record")
    expect(recorder.getSnapshot().status).toBe("idle")
    expect(env.pending).toBe(false)
    await expect(recorder.archive()).rejects.toThrow()
  } finally {
    recorder.dispose()
    env.restore()
  }
})

test("calibration capture stops scheduling after its last allowed frame", async () => {
  const recorder = new RemoteCaptureRecorder()
  const env = captureEnvironment()
  try {
    recorder.start(env.video as unknown as HTMLVideoElement, {})
    const at = performance.now()
    for (let id = 1; id <= 18001; id++) {
      env.frame(at + id * 33, id / 30, id, at + id * 33)
    }
    await recorder.stop()
    expect(recorder.getSnapshot()).toMatchObject({
      status: "ready",
      frameCount: 18000,
      error: "The capture frame limit was reached.",
    })
    expect(env.pending).toBe(false)
    expect(env.drawCount).toBe(18000)
    expect(env.trackStops).toBe(1)
  } finally {
    recorder.dispose()
    env.restore()
  }
})
