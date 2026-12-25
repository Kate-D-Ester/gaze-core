import { expect, test } from "bun:test"
import { desktopProjection } from "../../apps/web/src/features/remote-eye-tracking/use-remote-tracker"
import { projectViewport } from "../../apps/web/src/features/remote-eye-tracking/calibration"
import type { RemoteRequest } from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import {
  RemoteSession,
  type SessionEnvironment,
  type SessionState,
} from "../../apps/web/src/features/remote-eye-tracking/session"

function fixture(overrides: Partial<SessionEnvironment> = {}) {
  let resolveStream!: (stream: MediaStream) => void
  let ended: (() => void) | null = null
  let stopped = 0
  let terminated = 0
  let closed = 0
  let frame:
    ((now: number, metadata?: VideoFrameCallbackMetadata) => void) | null = null
  let captured = 0
  const requests: RemoteRequest[] = []
  const track = {
    stop: () => stopped++,
    addEventListener: (_event: string, cb: () => void) => {
      ended = cb
    },
  }
  const stream = {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage: (request: RemoteRequest) => requests.push(request),
    terminate: () => terminated++,
  } as unknown as Worker
  const video = {
    srcObject: null,
    currentTime: 0,
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    play: async () => {},
    pause: () => {},
  } as unknown as HTMLVideoElement
  const states: SessionState[] = []
  const env: SessionEnvironment = {
    getStream: () =>
      new Promise((resolve) => {
        resolveStream = resolve
      }),
    enumerate: async () => [],
    worker: () => worker,
    capture: async () => {
      captured++
      return { close: () => closed++ } as ImageBitmap
    },
    requestFrame: (cb) => {
      frame = cb
      return 1
    },
    cancelFrame: () => {
      frame = null
    },
    ...overrides,
  }
  const session = new RemoteSession(video, (state) => states.push(state), env)
  const ready = () =>
    worker.onmessage?.({
      data: { type: "ready", method: "test" },
    } as MessageEvent)
  return {
    session,
    states,
    stream,
    worker,
    requests,
    ready,
    resolve: () => resolveStream(stream),
    tick: (metadata?: VideoFrameCallbackMetadata) =>
      frame?.(performance.now(), metadata),
    ended: () => ended?.(),
    stopped: () => stopped,
    terminated: () => terminated,
    closed: () => closed,
    captured: () => captured,
    video,
  }
}
const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

test("app switching drops stale frames without releasing the live camera", async () => {
  const camera = fixture()
  const started = camera.session.start("webcam")
  camera.resolve()
  await started
  camera.ready()
  camera.session.setCameraHidden(true)
  camera.tick()
  expect(camera.captured()).toBe(0)
  expect(camera.stopped()).toBe(0)
  expect(camera.terminated()).toBe(0)
  expect(camera.states.at(-1)?.observation).toBeNull()
  camera.session.setCameraHidden(false)
  camera.tick()
  await flush()
  expect(camera.captured()).toBe(1)
  expect(camera.states.at(-1)?.status).toBe("ready")
  camera.session.dispose()
  expect(camera.stopped()).toBe(1)
})

test.each(["mobile", "webcam"] as const)(
  "%s discards obsolete captures before inference and accepts the next frame",
  async (mode) => {
    const originalNow = performance.now
    let clock = 100
    performance.now = () => clock
    let finishCapture!: (bitmap: ImageBitmap) => void
    let rejectCapture!: (reason: Error) => void
    let closed = 0
    const bitmap = { close: () => closed++ } as ImageBitmap
    const camera = fixture({
      capture: () =>
        new Promise((resolve, reject) => {
          finishCapture = resolve
          rejectCapture = reject
        }),
    })
    let resize!: () => void
    Object.assign(camera.video, {
      addEventListener(event: string, callback: () => void) {
        if (event === "resize") {
          resize = callback
        }
      },
    })
    try {
      const started = camera.session.start(mode)
      camera.resolve()
      await started
      camera.ready()
      camera.tick()
      clock += 10
      camera.session.setCameraHidden(true)
      camera.session.setCameraHidden(false)
      rejectCapture(new DOMException("Interrupted", "InvalidStateError"))
      await flush()
      expect(camera.states.at(-1)?.status).toBe("ready")
      for (const reason of ["resume", "resize", "timeout"]) {
        camera.video.currentTime++
        camera.tick()
        clock += 10
        if (reason === "resume") {
          camera.session.setCameraHidden(true)
          camera.session.setCameraHidden(false)
        } else if (reason === "resize") {
          Object.assign(camera.video, { videoWidth: 800 })
          resize()
        } else {
          clock += 1000
        }
        finishCapture(bitmap)
        await flush()
        expect(
          camera.requests.some((request) => request.type === "frame")
        ).toBe(false)
      }
      expect(closed).toBe(3)
      camera.video.currentTime++
      camera.tick()
      finishCapture(bitmap)
      await flush()
      expect(camera.requests.at(-1)?.type).toBe("frame")
      expect(camera.states.at(-1)?.status).toBe("ready")
    } finally {
      performance.now = originalNow
      camera.session.dispose()
    }
  }
)

test("desktop projections preserve physical pixels and reject incompatible displays", () => {
  const full = {
    width: 1512,
    height: 949,
    top: 33,
    left: 0,
    screenWidth: 1512,
    screenHeight: 982,
    ratio: 2,
  }
  const resized = { ...full, width: 1024, height: 720, left: 120, top: 142 }
  const point = projectViewport([0.5, 0.5], desktopProjection(full, resized))!
  expect(point[0] * 1024 + 120).toBeCloseTo(756)
  expect(point[1] * 720 + 142).toBeCloseTo(507.5)
  expect(projectViewport(null, desktopProjection(full, resized))).toBeNull()
  expect(desktopProjection(full, { ...resized, ratio: 1 })).toBeNull()
  expect(desktopProjection(full, { ...resized, left: 1600 })).toBeNull()
  expect(desktopProjection(full, full)?.changed).toBe(false)
})

test.each(["mobile", "webcam"] as const)(
  "%s returns retain loss markers even if the UI skips intermediate observations",
  async (mode) => {
    const f = fixture()
    const originalNow = performance.now
    let clock = 100
    performance.now = () => clock
    try {
      const start = f.session.start(mode)
      f.resolve()
      await start
      f.ready()
      const observe = (time: number, reason: string | null = null) => {
        clock = time
        f.worker.onmessage?.({
          data: {
            type: "result",
            observation: {
              timestamp: time,
              reason,
              feature: reason ? null : [0.5],
            },
          },
        } as MessageEvent)
        const state = f.states.at(-1)!
        return [state.webcamTrackingEpoch, state.webcamPresenceEpoch]
      }
      expect(observe(100)).toEqual([0, 0])
      expect(observe(210, "blink")).toEqual([0, 0])
      expect(observe(270, "eye-obscured")).toEqual([0, 0])
      expect(observe(320)).toEqual([0, 0])
      expect(observe(400, "face-not-found")).toEqual([1, 0])
      expect(observe(480)).toEqual([1, 0])
      expect(observe(600, "face-not-found")).toEqual([2, 0])
      expect(observe(1550, "face-not-found")).toEqual([2, 1])
      expect(observe(1980, "face-not-found")).toEqual([2, 1])
      expect(observe(2050)).toEqual([2, 1])
      expect(observe(2180, "multiple-faces")).toEqual([3, 2])
      expect(observe(2250)).toEqual([3, 2])
      expect(observe(4000)).toEqual([4, 3])
    } finally {
      f.session.stop()
      performance.now = originalNow
    }
  }
)

test.each(["ir", "webcam", "mobile"] as const)(
  "%s preserves the camera exposure time instead of making delayed pixels look fresh",
  async (mode) => {
    const originalNow = performance.now
    let clock = 1000
    performance.now = () => clock
    const f = fixture({
      capture: async () => {
        clock = 1020
        return { close: () => {} } as ImageBitmap
      },
    })
    try {
      const start = f.session.start(mode)
      f.resolve()
      await start
      f.ready()
      f.tick({
        captureTime: 800,
        presentationTime: 990,
        mediaTime: 1,
      } as VideoFrameCallbackMetadata)
      await flush()
      const request = f.requests.at(-1)
      expect(request?.type).toBe("frame")
      if (request?.type !== "frame") {
        throw new Error("Expected a camera frame")
      }
      expect(request.timestamp).toBe(800)
      clock = 1080
      f.worker.onmessage?.({
        data: {
          type: "result",
          observation: { timestamp: request.timestamp, feature: [0.5] },
        },
      } as MessageEvent)
      expect(f.states.at(-1)?.observation?.timing?.captureMs).toBe(20)
      expect(f.states.at(-1)?.observation?.timing?.endToEndMs).toBe(280)
    } finally {
      f.session.stop()
      performance.now = originalNow
    }
  }
)

test("a low-FPS camera frame is not resampled when only the playback clock advances", async () => {
  const f = fixture()
  let decodedFrames = 1
  f.video.getVideoPlaybackQuality = () =>
    ({
      totalVideoFrames: decodedFrames,
      droppedVideoFrames: 0,
    }) as VideoPlaybackQuality
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    for (let repaint = 0; repaint < 8; repaint++) {
      f.video.currentTime += 1 / 60
      f.tick()
      await flush()
      f.worker.onmessage?.({
        data: {
          type: "result",
          observation: { timestamp: performance.now(), feature: null },
        },
      } as MessageEvent)
    }
    expect(f.captured()).toBe(1)
    decodedFrames++
    f.video.currentTime += 1 / 60
    f.tick()
    await flush()
    expect(f.captured()).toBe(2)
  } finally {
    f.session.stop()
  }
})

test("camera metadata, not an advancing playback clock, identifies a fresh frame", async () => {
  const f = fixture()
  try {
    const start = f.session.start("ir")
    f.resolve()
    await start
    f.ready()
    const metadata = {
      presentationTime: performance.now(),
      mediaTime: 1,
    } as VideoFrameCallbackMetadata
    f.tick(metadata)
    await flush()
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: { timestamp: performance.now(), feature: null },
      },
    } as MessageEvent)
    f.video.currentTime += 0.1
    f.tick(metadata)
    await flush()
    expect(f.captured()).toBe(1)
    f.tick({
      ...metadata,
      presentationTime: performance.now(),
      mediaTime: 1.133,
    })
    await flush()
    expect(f.captured()).toBe(2)
  } finally {
    f.session.stop()
  }
})

test("dropped decoder frames cannot refresh the displayed camera pixels", async () => {
  const f = fixture()
  let totalVideoFrames = 1
  let droppedVideoFrames = 0
  f.video.getVideoPlaybackQuality = () =>
    ({ totalVideoFrames, droppedVideoFrames }) as VideoPlaybackQuality
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    f.tick()
    await flush()
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: { timestamp: performance.now(), feature: null },
      },
    } as MessageEvent)
    totalVideoFrames++
    droppedVideoFrames++
    f.video.currentTime += 1 / 30
    f.tick()
    await flush()
    expect(f.captured()).toBe(1)
    totalVideoFrames++
    f.video.currentTime += 1 / 30
    f.tick()
    await flush()
    expect(f.captured()).toBe(2)
  } finally {
    f.session.stop()
  }
})

test("live frames with constant media time still advance with their presented-frame count", async () => {
  const f = fixture()
  try {
    const start = f.session.start("ir")
    f.resolve()
    await start
    f.ready()
    for (const presentedFrames of [1, 2, 2, 3]) {
      f.tick({
        presentationTime: performance.now(),
        mediaTime: 0,
        presentedFrames,
      } as VideoFrameCallbackMetadata)
      await flush()
      f.worker.onmessage?.({
        data: {
          type: "result",
          observation: { timestamp: performance.now(), feature: null },
        },
      } as MessageEvent)
    }
    expect(f.captured()).toBe(3)
  } finally {
    f.session.stop()
  }
})

test("changing only IR roll compensation reaches the next source frame", async () => {
  const f = fixture()
  const settings = { roi: { x: 0, y: 0, width: 1, height: 1 }, threshold: 0 }
  try {
    const start = f.session.start("ir")
    f.resolve()
    await start
    f.ready()
    for (const enabled of [true, false]) {
      f.session.setSettings({ ...settings, irRollCompensation: enabled })
      f.video.currentTime += 0.033
      f.tick()
      await flush()
      const request = f.requests.at(-1)
      expect(request?.type).toBe("frame")
      if (request?.type !== "frame") {
        throw new Error("Expected a captured frame")
      }
      expect(Boolean(request.settings.irRollCompensation)).toBe(enabled)
      f.worker.onmessage?.({
        data: {
          type: "result",
          observation: { timestamp: performance.now(), feature: null },
        },
      } as MessageEvent)
    }
  } finally {
    f.session.stop()
  }
})

test("performance readout separates capture cost from original source latency", async () => {
  const originalNow = performance.now
  let clock = 100
  performance.now = () => clock
  const f = fixture({
    capture: async () => {
      clock = 120
      return { close: () => {} } as ImageBitmap
    },
  })
  try {
    const start = f.session.start("mobile")
    f.resolve()
    await start
    f.ready()
    f.tick()
    await flush()
    clock = 170
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: {
          timestamp: 100,
          feature: [0.5],
          processingMs: 40,
          timing: { landmarksMs: 25, appearanceMs: 10 },
        },
      },
    } as MessageEvent)
    const observation = f.states.at(-1)?.observation
    expect(observation?.timestamp).toBe(100)
    expect(observation?.timing?.captureMs).toBe(20)
    expect(observation?.timing?.endToEndMs).toBe(70)
    expect(observation?.timing?.landmarksMs).toBe(25)
    expect(observation?.processingMs).toBe(40)
  } finally {
    f.session.stop()
    performance.now = originalNow
  }
})

test("a permission response arriving after Stop is released and never activates the camera", async () => {
  const f = fixture()
  const start = f.session.start("mobile")
  f.session.stop()
  f.resolve()
  await start
  expect(f.stopped()).toBe(1)
  expect(f.video.srcObject).toBeNull()
  expect(f.states.at(-1)?.status).toBe("idle")
})
test("camera and model must both be ready before tracking starts", async () => {
  const f = fixture()
  const start = f.session.start("webcam")
  f.resolve()
  await start
  expect(f.states.at(-1)?.status).toBe("loading")
  f.ready()
  await flush()
  expect(f.states.at(-1)?.status).toBe("ready")
  f.session.stop()
  expect(f.stopped()).toBe(1)
  expect(f.terminated()).toBe(1)
})
test("fatal model errors release an active stream and are visible", async () => {
  const f = fixture()
  const start = f.session.start("webcam")
  f.resolve()
  await start
  f.worker.onmessage?.({
    data: { type: "error", fatal: true, message: "Model could not load" },
  } as MessageEvent)
  expect(f.states.at(-1)?.status).toBe("error")
  expect(f.states.at(-1)?.error).toBe("Model could not load")
  expect(f.stopped()).toBe(1)
  expect(f.terminated()).toBe(1)
})
test("camera disconnection clears the last result and releases resources", async () => {
  const f = fixture()
  const start = f.session.start("ir")
  f.resolve()
  await start
  f.ready()
  f.ended()
  expect(f.states.at(-1)?.status).toBe("error")
  expect(f.states.at(-1)?.observation).toBeNull()
  expect(f.stopped()).toBe(1)
})
test.each(["missing", "ended"])(
  "a %s camera track fails before playback and releases the stream",
  async (condition) => {
    const camera = fixture()
    const track = camera.stream.getVideoTracks()[0]!
    if (condition === "ended") {
      Object.assign(track, { readyState: "ended" })
    } else {
      camera.stream.getVideoTracks = () => []
    }
    const start = camera.session.start("mobile")
    camera.resolve()
    await start
    expect(camera.states.at(-1)?.status).toBe("error")
    expect(camera.states.at(-1)?.error).toContain("camera")
    expect(camera.video.srcObject).toBeNull()
    expect(camera.stopped()).toBe(1)
    expect(camera.terminated()).toBe(1)
    camera.session.dispose()
  }
)

test("an unavailable device suggests choosing another camera", async () => {
  const camera = fixture({
    getStream: async () => {
      throw new DOMException("deviceId", "OverconstrainedError")
    },
  })
  await camera.session.start("webcam", "disconnected")
  expect(camera.states.at(-1)?.error).toContain("another camera")
  expect(camera.terminated()).toBe(1)
  camera.session.dispose()
})

test("a current capture failure releases the camera", async () => {
  const camera = fixture({
    capture: async () => {
      throw new DOMException("Unavailable", "InvalidStateError")
    },
  })
  const start = camera.session.start("webcam")
  camera.resolve()
  await start
  camera.ready()
  camera.tick()
  await flush()
  expect(camera.states.at(-1)?.status).toBe("error")
  expect(camera.stopped()).toBe(1)
  camera.session.dispose()
})

test("a stalled bitmap capture times out and closes its late result", async () => {
  let finish!: (frame: ImageBitmap) => void
  const camera = fixture({
    capture: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  })
  const start = camera.session.start("webcam")
  camera.resolve()
  await start
  camera.ready()
  const originalTimeout = globalThis.setTimeout
  let timeout: (() => void) | undefined
  try {
    globalThis.setTimeout = ((callback: () => void, delay: number) => {
      if (delay === 10000) {
        timeout = callback
      }
      return originalTimeout(callback, delay)
    }) as typeof setTimeout
    camera.tick()
    expect(timeout).toBeDefined()
    timeout?.()
    expect(camera.states.at(-1)?.status).toBe("error")
    expect(camera.stopped()).toBe(1)
    let closed = 0
    finish({ close: () => closed++ } as ImageBitmap)
    await flush()
    expect(closed).toBe(1)
    expect(camera.requests.some((request) => request.type === "frame")).toBe(
      false
    )
  } finally {
    globalThis.setTimeout = originalTimeout
    camera.session.dispose()
  }
})

test("a frame captured after Stop is closed instead of posted to a terminated worker", async () => {
  const f = fixture()
  const start = f.session.start("webcam")
  f.resolve()
  await start
  f.ready()
  f.tick()
  f.session.stop()
  await flush()
  expect(f.closed()).toBe(1)
})

test("an unchanged physical video frame is not captured again as a fresh observation", async () => {
  const f = fixture()
  const start = f.session.start("webcam")
  f.resolve()
  await start
  f.ready()
  f.tick()
  await flush()
  f.worker.onmessage?.({
    data: {
      type: "result",
      observation: { timestamp: performance.now(), feature: null },
    },
  } as MessageEvent)
  f.tick()
  await flush()
  expect(f.captured()).toBe(1)
  f.video.currentTime = 0.033
  f.tick()
  await flush()
  expect(f.captured()).toBe(2)
  f.session.stop()
})

test("gaze and frame rate expire when the camera stops presenting frames", async () => {
  const f = fixture()
  const start = f.session.start("webcam")
  f.resolve()
  await start
  f.ready()
  const present = () => {
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: { timestamp: performance.now(), feature: [0.5] },
      },
    } as MessageEvent)
  }
  present()
  await new Promise((resolve) => setTimeout(resolve, 10))
  present()
  expect(f.states.at(-1)?.fps).toBeGreaterThan(0)
  expect(f.states.at(-1)?.observation).not.toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 1050))
  expect(f.states.at(-1)?.observation).toBeNull()
  expect(f.states.at(-1)?.fps).toBe(0)
  present()
  expect(f.states.at(-1)?.fps).toBe(0)
  f.session.stop()
})

function camera(deviceId: string, label: string): MediaDeviceInfo {
  const value = { deviceId, label, kind: "videoinput" as const, groupId: "" }
  return { ...value, toJSON: () => value }
}

test("camera discovery lists available video devices before opening a stream", async () => {
  const microphone = {
    ...camera("mic", "Microphone"),
    kind: "audioinput" as const,
  }
  const f = fixture({
    enumerate: async () => [
      camera("front", "Built-in camera"),
      microphone,
      camera("usb", "USB camera"),
    ],
    getStream: async () => {
      throw new Error("Discovery must not request camera access")
    },
    worker: () => {
      throw new Error("Discovery must not load tracking models")
    },
  })
  await flush()
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "front",
    "usb",
  ])
  expect(f.states.at(-1)?.status).toBe("idle")
  expect(f.video.srcObject).toBeNull()
  f.session.stop()
})

test("camera choices remain available during setup and after Stop", async () => {
  const f = fixture({ enumerate: async () => [camera("usb", "USB camera")] })
  await flush()
  const start = f.session.start("webcam", "usb")
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "usb",
  ])
  f.session.stop()
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "usb",
  ])
  f.resolve()
  await start
})

test("devicechange refreshes the available camera choices without starting tracking", async () => {
  let devices = [camera("front", "Built-in camera")]
  const changes = new EventTarget()
  const f = fixture({
    enumerate: async () => devices,
    onDeviceChange: (refresh) => {
      changes.addEventListener("devicechange", refresh)
      return () => changes.removeEventListener("devicechange", refresh)
    },
  })
  await flush()
  devices = [camera("front", "Built-in camera"), camera("usb", "USB camera")]
  changes.dispatchEvent(new Event("devicechange"))
  await flush()
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "front",
    "usb",
  ])
  f.session.stop()
  devices = [camera("usb", "USB camera")]
  changes.dispatchEvent(new Event("devicechange"))
  await flush()
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "usb",
  ])
  expect(f.states.at(-1)?.status).toBe("idle")
})

test("a newer discovery result cannot be overwritten by an older device list", async () => {
  let resolveInitial!: (devices: MediaDeviceInfo[]) => void
  let initial = true
  const f = fixture({
    enumerate: () => {
      if (initial) {
        initial = false
        return new Promise((resolve) => {
          resolveInitial = resolve
        })
      }
      return Promise.resolve([camera("usb", "USB camera")])
    },
  })
  await f.session.refreshDevices()
  resolveInitial([camera("front", "Built-in camera")])
  await flush()
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "usb",
  ])
})

test("a failed camera refresh preserves known choices and reports discovery failure separately", async () => {
  let reject = false
  const f = fixture({
    enumerate: async () => {
      if (reject) {
        throw new DOMException("Blocked", "NotAllowedError")
      }
      return [camera("usb", "USB camera")]
    },
  })
  await flush()
  reject = true
  await f.session.refreshDevices()
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "usb",
  ])
  expect(f.states.at(-1)?.cameraError).toContain("permission")
  expect(f.states.at(-1)?.error).toBe("")
  expect(f.states.at(-1)?.status).toBe("idle")
})

test("an empty camera list remains recoverable without opening a permission prompt", async () => {
  const f = fixture({
    enumerate: async () => [],
    getStream: async () => {
      throw new Error("Unexpected permission prompt")
    },
  })
  await flush()
  expect(f.states.at(-1)?.devices).toEqual([])
  expect(f.states.at(-1)?.cameraAccess).toBe("idle")
  expect(f.states.at(-1)?.cameraError).toBe("")
  expect(f.states.at(-1)?.status).toBe("idle")
})

test("explicit camera access reveals labels and releases video without loading a model", async () => {
  let unlocked = false
  let requested: MediaStreamConstraints | undefined
  const f = fixture({
    enumerate: async () =>
      unlocked
        ? [camera("front", "Built-in camera"), camera("usb", "USB camera")]
        : [camera("", "")],
    getStream: async (constraints) => {
      requested = constraints
      unlocked = true
      return f.stream
    },
    worker: () => {
      throw new Error("Permission discovery must not load a model")
    },
  })
  await flush()
  await f.session.requestCameraAccess()
  expect(requested).toEqual({ audio: false, video: true })
  expect(f.states.at(-1)?.devices.map((device) => device.deviceId)).toEqual([
    "front",
    "usb",
  ])
  expect(f.states.at(-1)?.cameraAccess).toBe("granted")
  expect(f.states.at(-1)?.status).toBe("idle")
  expect(f.video.srcObject).toBeNull()
  expect(f.stopped()).toBe(1)
})

test("denied camera discovery permission leaves tracking idle with a recoverable camera error", async () => {
  const f = fixture({
    getStream: async () => {
      throw new DOMException("Denied", "NotAllowedError")
    },
  })
  await flush()
  await f.session.requestCameraAccess()
  expect(f.states.at(-1)?.cameraAccess).toBe("error")
  expect(f.states.at(-1)?.cameraError).toContain("permission")
  expect(f.states.at(-1)?.status).toBe("idle")
  expect(f.states.at(-1)?.error).toBe("")
})

test.each(["stop", "dispose"] as const)(
  "a camera discovery stream arriving after %s is released without changing state",
  async (action) => {
    const f = fixture()
    await flush()
    const permission = f.session.requestCameraAccess()
    f.session[action]()
    const count = f.states.length
    f.resolve()
    await permission
    expect(f.stopped()).toBe(1)
    expect(f.states).toHaveLength(count)
    expect(f.video.srcObject).toBeNull()
  }
)

test("Stop releases a discovery stream while its device enumeration is still pending", async () => {
  let initial = true
  let resolveDevices!: (devices: MediaDeviceInfo[]) => void
  const f = fixture({
    enumerate: () => {
      if (initial) {
        initial = false
        return Promise.resolve([])
      }
      return new Promise((resolve) => {
        resolveDevices = resolve
      })
    },
  })
  await flush()
  const permission = f.session.requestCameraAccess()
  f.resolve()
  await flush()
  f.session.stop()
  expect(f.stopped()).toBe(1)
  const count = f.states.length
  resolveDevices([camera("usb", "USB camera")])
  await permission
  expect(f.states).toHaveLength(count)
  expect(f.states.at(-1)?.devices).toEqual([])
  expect(f.stopped()).toBe(1)
})

test("dispose removes devicechange discovery and ignores an enumeration already in flight", async () => {
  const changes = new EventTarget()
  let enumerations = 0
  let resolveDevices!: (devices: MediaDeviceInfo[]) => void
  const f = fixture({
    enumerate: () => {
      enumerations++
      return new Promise((resolve) => {
        resolveDevices = resolve
      })
    },
    onDeviceChange: (refresh) => {
      changes.addEventListener("devicechange", refresh)
      return () => changes.removeEventListener("devicechange", refresh)
    },
  })
  f.session.dispose()
  const count = f.states.length
  changes.dispatchEvent(new Event("devicechange"))
  expect(enumerations).toBe(1)
  resolveDevices([camera("usb", "USB camera")])
  await flush()
  expect(f.states).toHaveLength(count)
})

test.each([false, true])(
  "browser discovery handles unavailable secure camera APIs (secure context: %s)",
  async (secure) => {
    const originalNavigator = Object.getOwnPropertyDescriptor(
      globalThis,
      "navigator"
    )
    const originalSecure = Object.getOwnPropertyDescriptor(
      globalThis,
      "isSecureContext"
    )
    const states: SessionState[] = []
    const video = {
      pause: () => {},
      cancelVideoFrameCallback: () => {},
    } as unknown as HTMLVideoElement
    let session: RemoteSession | undefined
    try {
      Object.defineProperty(globalThis, "isSecureContext", {
        configurable: true,
        value: secure,
      })
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
          mediaDevices: secure
            ? undefined
            : { enumerateDevices: async () => [camera("usb", "USB camera")] },
        },
      })
      session = new RemoteSession(video, (state) => states.push(state))
      await flush()
      expect(states.at(-1)?.cameraAccess).toBe("error")
      expect(states.at(-1)?.cameraError).toContain("HTTPS")
      expect(states.at(-1)?.status).toBe("idle")
      expect(states.at(-1)?.devices).toEqual([])
    } finally {
      session?.dispose()
      if (originalNavigator) {
        Object.defineProperty(globalThis, "navigator", originalNavigator)
      } else {
        Reflect.deleteProperty(globalThis, "navigator")
      }
      if (originalSecure) {
        Object.defineProperty(globalThis, "isSecureContext", originalSecure)
      } else {
        Reflect.deleteProperty(globalThis, "isSecureContext")
      }
    }
  }
)

test("a refresh failure during a pending permission request cannot open a second camera request", async () => {
  const pending: ((stream: MediaStream) => void)[] = []
  const f = fixture({
    enumerate: async () => {
      throw new DOMException("Blocked", "NotAllowedError")
    },
    getStream: () =>
      new Promise((resolve) => {
        pending.push(resolve)
      }),
  })
  await flush()
  const first = f.session.requestCameraAccess()
  await f.session.refreshDevices()
  const second = f.session.requestCameraAccess()
  try {
    expect(pending).toHaveLength(1)
  } finally {
    f.session.stop()
    pending.forEach((resolve) => resolve(f.stream))
    await Promise.all([first, second])
  }
})

test("blocked preview playback can resume without requesting the camera again", async () => {
  const camera = fixture()
  let plays = 0
  camera.video.play = async () => {
    if (++plays === 1) {
      throw new DOMException("Gesture required", "NotAllowedError")
    }
  }
  const started = camera.session.start("webcam")
  camera.resolve()
  await started
  camera.ready()
  const blocked = camera.states.at(-1)!
  expect(blocked.cameraAccess).toBe("granted")
  expect(blocked.status).toBe("loading")
  expect(blocked.resumePreview).toBeFunction()
  await blocked.resumePreview!()
  expect(camera.video.srcObject).toBe(camera.stream)
  expect(camera.states.at(-1)?.status).toBe("ready")
  expect(camera.states.at(-1)?.resumePreview).toBeUndefined()
  expect(plays).toBe(2)
  camera.session.dispose()
  expect(camera.stopped()).toBe(1)
})

test("a dismissed preview cannot replay a stopped camera", async () => {
  const camera = fixture()
  let plays = 0
  camera.video.play = async () => {
    plays++
    throw new DOMException("Gesture required", "NotAllowedError")
  }
  const started = camera.session.start("mobile")
  camera.resolve()
  await started
  const retry = camera.states.at(-1)!.resumePreview!
  camera.session.stop()
  await retry()
  expect(plays).toBe(1)
  expect(camera.stopped()).toBe(1)
  expect(camera.states.at(-1)?.resumePreview).toBeUndefined()
  camera.session.dispose()
})

test("desktop takes the newest displayed frame immediately when inference finishes, once", async () => {
  const { configurePreview } =
    await import("../../apps/web/src/features/remote-eye-tracking/preview")
  configurePreview({
    desktop: true,
    endpoint: "http://localhost",
    ticket: async () => "unused",
    clock: { request: () => 1, cancel: () => {} },
  })
  const f = fixture()
  let total = 1
  let dropped = 0
  f.video.getVideoPlaybackQuality = () =>
    ({
      totalVideoFrames: total,
      droppedVideoFrames: dropped,
    }) as VideoPlaybackQuality
  const finish = () =>
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: { timestamp: performance.now(), feature: null },
      },
    } as MessageEvent)
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    f.tick()
    await flush()
    total = 4
    f.tick()
    expect(f.captured()).toBe(1)
    finish()
    await flush()
    expect(f.captured()).toBe(2)
    total++
    dropped++
    f.video.currentTime += 0.1
    finish()
    f.tick()
    expect(f.captured()).toBe(2)
    total++
    f.tick()
    expect(f.captured()).toBe(3)
    f.session.stop()
    total++
    finish()
    expect(f.captured()).toBe(3)
  } finally {
    f.session.dispose()
    configurePreview(undefined)
  }
})

test("diagnostics distinguish camera throughput from time spent waiting for a new frame", async () => {
  const original = performance.now
  let now = 1000
  performance.now = () => now
  const f = fixture()
  let frames = 10
  f.video.getVideoPlaybackQuality = () =>
    ({
      totalVideoFrames: frames,
      droppedVideoFrames: 2,
    }) as VideoPlaybackQuality
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    for (let i = 0; i < 5; i++) {
      f.tick()
      await flush()
      const timestamp = now
      now += 40
      f.worker.onmessage?.({
        data: { type: "result", observation: { timestamp, feature: null } },
      } as MessageEvent)
      frames += 6
      now += i % 2 ? 360 : 60
    }
    const result = f.states.at(-1)!
    expect(result.fps).toBe(4)
    expect(result.observation?.timing?.inputFps).toBe(24)
    expect(result.observation?.timing?.waitMs).toBe(360)
    expect(result.observation?.timing?.endToEndMs).toBe(40)
  } finally {
    f.session.dispose()
    performance.now = original
  }
})

test("desktop uses frame notifications between batched playback statistics, with one frame in flight", async () => {
  const { configurePreview } =
    await import("../../apps/web/src/features/remote-eye-tracking/preview")
  configurePreview({
    desktop: true,
    endpoint: "http://localhost",
    ticket: async () => "unused",
    clock: { request: () => 1, cancel: () => {} },
  })
  const f = fixture()
  let next: VideoFrameRequestCallback | undefined
  f.video.requestVideoFrameCallback = (cb) => {
    next = cb
    return 1
  }
  f.video.cancelVideoFrameCallback = () => {
    next = undefined
  }
  f.video.getVideoPlaybackQuality = () =>
    ({ totalVideoFrames: 8, droppedVideoFrames: 0 }) as VideoPlaybackQuality
  const notify = (presentedFrames: number) =>
    next?.(performance.now(), {
      presentationTime: performance.now(),
      mediaTime: presentedFrames / 30,
      presentedFrames,
    } as VideoFrameCallbackMetadata)
  const finish = () =>
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: { timestamp: performance.now(), feature: null },
      },
    } as MessageEvent)
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    notify(8)
    await flush()
    notify(9)
    notify(10)
    expect(f.captured()).toBe(1)
    finish()
    await flush()
    expect(f.captured()).toBe(2)
    finish()
    f.tick()
    expect(f.captured()).toBe(2)
    notify(11)
    expect(f.captured()).toBe(3)
    f.session.stop()
    expect(next).toBeUndefined()
  } finally {
    f.session.dispose()
    configurePreview(undefined)
  }
})

test("web and desktop keep the newest presentation while inference is busy", async () => {
  const f = fixture()
  const tick = (presentedFrames: number) =>
    f.tick({
      presentationTime: performance.now(),
      mediaTime: presentedFrames / 30,
      presentedFrames,
    } as VideoFrameCallbackMetadata)
  const finish = () =>
    f.worker.onmessage?.({
      data: {
        type: "result",
        observation: { timestamp: performance.now(), feature: null },
      },
    } as MessageEvent)
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    tick(1)
    await flush()
    tick(2)
    tick(3)
    expect(f.captured()).toBe(1)
    finish()
    await flush()
    expect(f.captured()).toBe(2)
    finish()
    tick(3)
    expect(f.captured()).toBe(2)
    tick(4)
    expect(f.captured()).toBe(3)
  } finally {
    f.session.dispose()
  }
})

test("each denied start prompts again and a successful retry clears the prompt", async () => {
  let attempts = 0
  const f = fixture({
    getStream: async (): Promise<MediaStream> => {
      attempts++
      if (attempts < 3) throw new DOMException("Denied", "NotAllowedError")
      return f.stream
    },
  })
  await f.session.start("webcam")
  const first = f.states.at(-1)?.cameraDenial
  expect(first).toBeDefined()
  await f.session.start("webcam")
  expect(f.states.at(-1)?.cameraDenial).toBeDefined()
  expect(f.states.at(-1)?.cameraDenial).not.toBe(first)
  await f.session.start("webcam")
  expect(attempts).toBe(3)
  expect(f.states.at(-1)?.cameraDenial).toBeUndefined()
  expect(f.video.srcObject).toBe(f.stream)
  f.session.dispose()
})

test("a busy webcam does not trigger permission recovery", async () => {
  const f = fixture({
    getStream: async () => {
      throw new DOMException("Busy", "NotReadableError")
    },
  })
  await f.session.start("webcam")
  expect(f.states.at(-1)?.cameraDenial).toBeUndefined()
  expect(f.states.at(-1)?.error).toContain("busy")
  f.session.dispose()
})

test("webcam retries incompatible capture settings on the same device", async () => {
  const attempts: MediaStreamConstraints[] = []
  const camera = fixture({
    getStream: async (constraints) => {
      attempts.push(constraints)
      if (attempts.length === 1)
        throw new DOMException("frameRate", "OverconstrainedError")
      return camera.stream
    },
  })
  try {
    await camera.session.start("webcam", "usb")
    expect(attempts[1]).toEqual({
      audio: false,
      video: { deviceId: { exact: "usb" } },
    })
    expect(camera.video.srcObject).toBe(camera.stream)
    expect(camera.states.at(-1)?.startup).toBe("model")
    camera.ready()
    expect(camera.states.at(-1)?.status).toBe("ready")
  } finally {
    camera.session.dispose()
  }
})

test("a stalled webcam model retries once on CPU without reopening the camera", async () => {
  const original = globalThis.setTimeout
  let retry: (() => void) | undefined
  const camera = fixture()
  try {
    globalThis.setTimeout = ((callback: () => void, delay: number) => {
      if (delay === 15000) retry = callback
      return original(callback, delay)
    }) as typeof setTimeout
    const start = camera.session.start("webcam")
    camera.resolve()
    await start
    expect(retry).toBeDefined()
    retry?.()
    expect(camera.requests.at(-1)).toMatchObject({
      type: "init",
      preferCpu: true,
    })
    expect(camera.stopped()).toBe(0)
    expect(camera.terminated()).toBe(1)
    camera.ready()
    expect(camera.states.at(-1)?.status).toBe("ready")
  } finally {
    globalThis.setTimeout = original
    camera.session.dispose()
  }
})

test("a webcam with a missing capture clock uses its presentation timestamp", async () => {
  const f = fixture()
  try {
    const start = f.session.start("webcam")
    f.resolve()
    await start
    f.ready()
    const presentationTime = performance.now()
    f.tick({
      presentedFrames: 1,
      mediaTime: 0,
      captureTime: 0,
      presentationTime,
    } as VideoFrameCallbackMetadata)
    await flush()
    expect(f.requests.at(-1)).toMatchObject({
      type: "frame",
      timestamp: presentationTime,
    })
  } finally {
    f.session.dispose()
  }
})

test("a camera arriving after the access deadline is released without replacing the retry", async () => {
  const original = globalThis.setTimeout
  let expire: (() => void) | undefined
  const camera = fixture()
  try {
    globalThis.setTimeout = ((callback: () => void, delay: number) => {
      if (delay === 25000) expire = callback
      return original(callback, delay)
    }) as typeof setTimeout
    const pending = camera.session.start("webcam")
    expect(expire).toBeDefined()
    expire?.()
    expect(camera.states.at(-1)?.error).toContain("permission prompt")
    camera.resolve()
    await pending
    expect(camera.stopped()).toBe(1)
    expect(camera.video.srcObject).toBeNull()
    const retry = camera.session.start("webcam")
    camera.resolve()
    await retry
    camera.ready()
    expect(camera.states.at(-1)?.status).toBe("ready")
  } finally {
    globalThis.setTimeout = original
    camera.session.dispose()
  }
})
