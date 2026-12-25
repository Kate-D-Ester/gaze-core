import { preview } from "./preview"
import { isRgbMode } from "./remote-eye-tracking.types"
import type {
  RemoteMode,
  RemoteResponse,
  RemoteSettings,
} from "./remote-eye-tracking.types"
import type {
  FrameResult,
  RemoteFrameTiming,
  SessionEnvironment,
  SessionState,
} from "./session.types"
import { videoFrameTimestamp } from "../eye-tracking/video-frame-clock"
import { restoreCameraResolution } from "../eye-tracking/video-source"
export type { SessionEnvironment, SessionState } from "./session.types"
const initialState = (): SessionState => ({
  status: "idle",
  error: "",
  observation: null,
  webcamTrackingEpoch: 0,
  webcamPresenceEpoch: 0,
  devices: [],
  cameraAccess: "idle",
  cameraError: "",
  fps: 0,
  source: null,
  sourceName: "",
})
const WEBCAM_PRESENCE_GAP_MS = 1000
const FRAME_MAX_AGE_MS = 1000

function webcamFacePresent(observation: SessionState["observation"]): boolean {
  return (
    !!observation &&
    (observation.reason === "blink" ||
      observation.reason === "eye-obscured" ||
      (!observation.reason &&
        (!!observation.feature || !!observation.singleRgbEye)))
  )
}

function cameraDevices(): MediaDevices {
  const devices = globalThis.navigator?.mediaDevices
  if (!globalThis.isSecureContext || !devices) {
    throw new Error(
      "Camera access needs HTTPS or localhost. Open the phone page through a secure connection."
    )
  }
  return devices
}
export function browserEnvironment(
  video: HTMLVideoElement
): SessionEnvironment {
  const clock = preview()?.clock
  return {
    getStream: async (constraints) => {
      const devices = cameraDevices()
      if (typeof devices.getUserMedia !== "function") {
        throw new Error("This browser does not support camera access.")
      }
      return devices.getUserMedia(constraints)
    },
    enumerate: async () => {
      const devices = cameraDevices()
      if (typeof devices.enumerateDevices !== "function") {
        throw new Error("This browser cannot list available cameras.")
      }
      return devices.enumerateDevices()
    },
    onDeviceChange: (refresh) => {
      const devices = navigator.mediaDevices
      if (!devices?.addEventListener) {
        return () => {}
      }
      devices.addEventListener("devicechange", refresh)
      return () => devices.removeEventListener("devicechange", refresh)
    },
    worker: () =>
      new Worker(new URL("./remote.worker.ts", import.meta.url), {
        type: "module",
      }),
    capture: (video) => createImageBitmap(video),
    createObjectURL: (file) => URL.createObjectURL(file),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    requestFrame: (callback) => {
      if (clock) {
        return clock.request(() => callback(performance.now()))
      }
      return typeof video.requestVideoFrameCallback === "function"
        ? video.requestVideoFrameCallback(callback)
        : requestAnimationFrame(callback)
    },
    cancelFrame: (id) => {
      if (clock) {
        clock.cancel(id)
        return
      }
      if (typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(id)
      } else {
        cancelAnimationFrame(id)
      }
    },
  }
}
function denied(error: unknown) {
  return (
    error instanceof DOMException &&
    ["NotAllowedError", "SecurityError"].includes(error.name)
  )
}

function cameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (denied(error)) {
      if (preview()?.desktop) {
        return "Camera access is off. Enable GazeCore in your system camera settings and try again."
      }
      return "Camera permission was denied. Allow camera access in your browser and try again."
    }
    if (error.name === "NotFoundError") {
      return "No camera was found. Connect a camera and try again."
    }
    if (error.name === "NotReadableError") {
      return "The camera is busy. Close other camera apps and try again."
    }
    if (error.name === "OverconstrainedError") {
      return "The selected camera or capture settings are unavailable. Refresh the list and choose another camera."
    }
  }
  return error instanceof Error
    ? error.message
    : "Camera could not start. Please try again."
}
/** Owns one local media source, one worker, and at most one frame. Epochs discard late asynchronous responses. */
export class RemoteSession {
  private env: SessionEnvironment
  private state = initialState()
  private generation = 0
  private deviceRevision = 0
  private disposed = false
  private permissionStream: MediaStream | null = null
  private removeDeviceChange: (() => void) | undefined
  private stream: MediaStream | null = null
  private worker: Worker | null = null
  private frameId = 0
  private videoCallback?: number
  private onWorkerIdle?: () => void
  private busy = false
  private modelReady = false
  private mediaReady = false
  private objectUrl: string | null = null
  private resumeReplay = false
  private removeMediaEvents: (() => void) | undefined
  private resetReplay: (() => void) | undefined
  private results: FrameResult[] = []
  private liveWebcam = false
  private lastWebcamFaceAt: number | null = null
  private resizedAt = -Infinity
  private lastCapture: RemoteFrameTiming | null = null
  private lastVideoTime = -1
  private lastPresentedFrame = -1
  private freshnessTimer: ReturnType<typeof setTimeout> | null = null
  private initTimer: ReturnType<typeof setTimeout> | null = null
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null
  private frameTimer: ReturnType<typeof setTimeout> | null = null
  private firstFrame = true
  private settings: RemoteSettings = {
    roi: { x: 0, y: 0, width: 1, height: 1 },
    threshold: 0,
  }
  private video: HTMLVideoElement
  private notify: (state: SessionState) => void
  constructor(
    video: HTMLVideoElement,
    notify: (state: SessionState) => void,
    env?: SessionEnvironment
  ) {
    this.video = video
    this.notify = notify
    this.env = env ?? browserEnvironment(video)
    this.removeDeviceChange = this.env.onDeviceChange?.(
      () => void this.refreshDevices()
    )
    void this.refreshDevices()
  }
  private update(patch: Partial<SessionState>): void {
    if (this.disposed) {
      return
    }
    if (this.liveWebcam && patch.observation !== undefined) {
      const observation = patch.observation
      const time = observation?.timestamp ?? performance.now()
      const present = webcamFacePresent(observation)
      const expired =
        this.lastWebcamFaceAt !== null &&
        time - this.lastWebcamFaceAt >= WEBCAM_PRESENCE_GAP_MS
      if (
        (!present && webcamFacePresent(this.state.observation)) ||
        (present && expired)
      ) {
        patch.webcamTrackingEpoch = this.state.webcamTrackingEpoch + 1
      }
      if (
        this.lastWebcamFaceAt !== null &&
        (expired || observation?.reason === "multiple-faces")
      ) {
        patch.webcamPresenceEpoch = this.state.webcamPresenceEpoch + 1
        this.lastWebcamFaceAt = null
      }
      if (present) {
        this.lastWebcamFaceAt = time
      }
    }
    this.state = { ...this.state, ...patch }
    this.notify(this.state)
  }
  async refreshDevices(): Promise<void> {
    await this.discoverDevices()
  }
  private async discoverDevices(generation?: number): Promise<void> {
    if (this.disposed) {
      return
    }
    const revision = ++this.deviceRevision
    const current = () =>
      !this.disposed &&
      revision === this.deviceRevision &&
      (generation === undefined || generation === this.generation)
    try {
      const devices = (await this.env.enumerate()).filter(
        (device) => device.kind === "videoinput"
      )
      if (!current()) {
        return
      }
      let cameraAccess = this.state.cameraAccess
      if (
        cameraAccess !== "requesting" &&
        devices.some((device) => device.label)
      ) {
        cameraAccess = "granted"
      }
      this.update({ devices, cameraAccess, cameraError: "" })
    } catch (error) {
      if (current()) {
        this.update({
          cameraAccess:
            this.state.cameraAccess === "requesting" ? "requesting" : "error",
          cameraError: cameraError(error),
        })
      }
    }
  }
  async requestCameraAccess(): Promise<void> {
    const cameraAccess = this.state.cameraAccess
    if (this.disposed || cameraAccess === "requesting") {
      return
    }
    if (this.stream || this.state.status === "loading") {
      await this.refreshDevices()
      return
    }
    const generation = this.generation
    this.update({ cameraAccess: "requesting", cameraError: "" })
    let stream: MediaStream | null = null
    try {
      stream = await this.env.getStream({ audio: false, video: true })
      if (this.disposed || generation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      this.permissionStream = stream
      await this.discoverDevices(generation)
      if (
        !this.disposed &&
        generation === this.generation &&
        this.state.cameraAccess === "requesting"
      ) {
        this.update({ cameraAccess: "granted" })
      }
    } catch (error) {
      if (!this.disposed && generation === this.generation) {
        this.update({ cameraAccess: "error", cameraError: cameraError(error) })
      }
    } finally {
      if (stream && this.permissionStream === stream) {
        this.permissionStream = null
        stream.getTracks().forEach((track) => track.stop())
      }
    }
  }
  dispose(): void {
    this.disposed = true
    this.removeDeviceChange?.()
    this.removeDeviceChange = undefined
    this.stop()
  }
  setSettings(settings: RemoteSettings): void {
    const previous = this.settings
    if (
      previous.threshold === settings.threshold &&
      previous.roi.x === settings.roi.x &&
      previous.roi.y === settings.roi.y &&
      previous.roi.width === settings.roi.width &&
      previous.roi.height === settings.roi.height &&
      Boolean(previous.irRollCompensation) ===
        Boolean(settings.irRollCompensation)
    ) {
      return
    }
    this.settings = settings
    this.resetReplay?.()
  }
  private cameraHidden = false

  setCameraHidden(hidden: boolean): void {
    if (this.state.source !== "camera" || this.cameraHidden === hidden) {
      return
    }
    this.cameraHidden = hidden
    this.resizedAt = performance.now()
    if (hidden) {
      if (this.frameTimer) {
        clearTimeout(this.frameTimer)
      }
      if (this.freshnessTimer) {
        clearTimeout(this.freshnessTimer)
      }
      this.lastWebcamFaceAt = null
      this.results.length = 0
      this.update({
        observation: null,
        fps: 0,
        webcamTrackingEpoch: this.state.webcamTrackingEpoch + 1,
      })
      return
    }
    const generation = this.generation
    if (this.busy) {
      this.watchFrame(generation)
    }
    if (this.mediaReady && this.video.paused) {
      void this.video.play().catch((error) => {
        if (generation === this.generation && !this.cameraHidden) {
          this.fail(cameraError(error))
        }
      })
    }
  }

  private watchFrame(generation: number) {
    if (this.cameraHidden) {
      return
    }
    this.frameTimer = setTimeout(
      () => {
        if (generation === this.generation && !this.cameraHidden) {
          this.fail("Tracking stopped responding. Restart tracking.")
        }
      },
      preview()?.desktop && this.firstFrame ? 60000 : 10000
    )
  }

  private clearTracking(): void {
    this.cameraHidden = false
    this.liveWebcam = false
    this.lastWebcamFaceAt = null
    this.onWorkerIdle = undefined
    if (this.videoCallback !== undefined) {
      this.video.cancelVideoFrameCallback?.(this.videoCallback)
      this.videoCallback = undefined
    }
    this.env.cancelFrame(this.frameId)
    if (this.initTimer) {
      clearTimeout(this.initTimer)
    }
    if (this.frameTimer) {
      clearTimeout(this.frameTimer)
    }
    if (this.freshnessTimer) {
      clearTimeout(this.freshnessTimer)
    }
    this.cancelRecovery()
    this.freshnessTimer = null
    this.initTimer = this.frameTimer = null
    this.worker?.terminate()
    this.worker = null
    this.modelReady = this.busy = false
    this.results.length = 0
    this.resizedAt = -Infinity
    this.lastCapture = null
    this.lastVideoTime = -1
    this.lastPresentedFrame = -1
  }
  stop(): void {
    this.generation++
    this.clearTracking()
    this.removeMediaEvents?.()
    this.removeMediaEvents = undefined
    this.resetReplay = undefined
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.permissionStream?.getTracks().forEach((track) => track.stop())
    this.permissionStream = null
    this.video.pause()
    this.video.srcObject = null
    if (this.objectUrl) {
      this.video.removeAttribute("src")
      this.video.load()
      const revoke = this.env.revokeObjectURL ?? URL.revokeObjectURL
      revoke(this.objectUrl)
      this.objectUrl = null
    }
    this.mediaReady = this.resumeReplay = false
    this.update({
      status: "idle",
      startup: undefined,
      observation: null,
      error: "",
      fps: 0,
      source: null,
      cameraDeviceId: "",
      cameraTrack: undefined,
      resumePreview: undefined,
      sourceName: "",
      cameraDenial: undefined,
      cameraAccess:
        this.state.cameraAccess === "requesting"
          ? "idle"
          : this.state.cameraAccess,
    })
  }
  private fail(message: string): void {
    this.stop()
    this.update({ status: "error", error: message })
  }
  // Measure both rates across the same second. Averaging individual 1/dt
  // values overstates throughput when inference alternates fast and slow.
  private measureRates(now: number) {
    const frame = this.lastPresentedFrame
    const results = this.results
    if (frame < (results.at(-1)?.frame ?? -1)) {
      results.length = 0
    }
    results.push({ time: now, frame })
    while (results.length > 1 && now - results[1]!.time >= 1000) {
      results.shift()
    }
    const first = results[0]!
    const seconds = (now - first.time) / 1000
    if (
      seconds < 0.5 &&
      this.liveWebcam &&
      (preview()?.desktop ||
        typeof this.video.requestVideoFrameCallback === "function")
    ) {
      return { fps: 0, inputFps: undefined }
    }
    return {
      fps: seconds > 0 ? (results.length - 1) / seconds : 0,
      inputFps:
        first.frame >= 0 && seconds > 0
          ? (frame - first.frame) / seconds
          : undefined,
    }
  }

  private releaseFrame(): void {
    this.busy = false
    if (this.frameTimer) {
      clearTimeout(this.frameTimer)
    }
    this.frameTimer = null
  }
  private cancelRecovery() {
    if (this.recoveryTimer !== null) {
      clearTimeout(this.recoveryTimer)
    }
    this.recoveryTimer = null
  }

  private startWorker(
    mode: RemoteMode,
    generation: number,
    preferCpu = false
  ): void {
    this.firstFrame = true
    this.liveWebcam = isRgbMode(mode) && this.state.source === "camera"
    this.update({ status: "loading" })
    const worker = this.env.worker()
    this.worker = worker
    worker.onmessage = (event: MessageEvent<RemoteResponse>) => {
      if (generation !== this.generation || worker !== this.worker) {
        return
      }
      const message = event.data
      if (message.type === "ready") {
        this.modelReady = true
        this.activate(generation)
      } else if (message.type === "error") {
        this.fail(message.message)
      } else {
        this.releaseFrame()
        this.firstFrame = false
        if (
          this.cameraHidden ||
          message.observation.timestamp < this.resizedAt
        ) {
          return
        }
        if (
          this.state.source === "video" &&
          (this.video.seeking || this.video.ended)
        ) {
          return
        }
        const now = performance.now()
        const { fps, inputFps } = this.measureRates(now)
        const capture =
          this.lastCapture?.timestamp === message.observation.timestamp
            ? this.lastCapture
            : undefined
        const observation =
          now - message.observation.timestamp < FRAME_MAX_AGE_MS
            ? {
                ...message.observation,
                source: this.state.source ?? "camera",
                timing: {
                  ...message.observation.timing,
                  captureMs: capture?.captureMs,
                  waitMs: capture?.waitMs,
                  inputFps,
                  endToEndMs: now - message.observation.timestamp,
                },
              }
            : null
        if (this.freshnessTimer) {
          clearTimeout(this.freshnessTimer)
        }
        this.freshnessTimer = setTimeout(
          () => {
            if (generation === this.generation) {
              this.results.length = 0
              this.update({ observation: null, fps: 0 })
            }
          },
          Math.max(0, FRAME_MAX_AGE_MS - (now - message.observation.timestamp))
        )
        this.update({
          observation,
          fps,
        })
        this.onWorkerIdle?.()
      }
    }
    worker.onerror = () => {
      if (generation === this.generation && worker === this.worker) {
        this.fail("Tracking worker failed. Reload or restart tracking.")
      }
    }
    worker.postMessage({
      type: "init",
      mode,
      ...((preferCpu || preview()?.phone === "android") && { preferCpu: true }),
    })
    if (preferCpu) {
      return
    }
    this.initTimer = setTimeout(
      () => {
        if (generation === this.generation) {
          if (this.mediaReady && !this.modelReady && this.liveWebcam) {
            this.fail(
              "Eye tracking could not finish loading. Restart tracking or update your browser or app."
            )
            return
          }
          this.fail(
            this.state.source === "video"
              ? "Video or model setup timed out. Choose a supported local video and reload the page."
              : "Camera or model setup timed out. Check camera permission and reload the page."
          )
        }
      },
      preview()?.desktop ? 90000 : 45000
    )
  }
  async start(mode: RemoteMode, deviceId?: string): Promise<void> {
    if (this.disposed) {
      return
    }
    this.stop()
    const generation = this.generation
    this.update({ source: "camera", startup: "access" })
    try {
      this.startWorker(mode, generation)
      let source: MediaTrackConstraints =
        mode === "mobile" ? { facingMode: { ideal: "user" } } : {}
      if (deviceId) {
        source = { deviceId: { exact: deviceId } }
      }
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          ...source,
          width: { ideal: mode === "mobile" ? 1280 : 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
      }
      if (mode === "webcam") {
        this.recoveryTimer = setTimeout(() => {
          if (generation === this.generation && !this.stream) {
            this.fail(
              "No response from the camera. Check the permission prompt, close other camera apps, then try again."
            )
          }
        }, 25000)
      }
      let stream: MediaStream
      try {
        stream = await this.env.getStream(constraints)
      } catch (error) {
        if (
          generation !== this.generation ||
          mode !== "webcam" ||
          !(error instanceof DOMException) ||
          !["OverconstrainedError", "NotReadableError"].includes(error.name)
        ) {
          throw error
        }
        // Let the driver choose a supported format, retaining the selected device.
        stream = await this.env.getStream({
          audio: false,
          video: deviceId ? source : true,
        })
      }
      if (generation !== this.generation) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      this.cancelRecovery()
      this.stream = stream
      const tracks = stream.getVideoTracks()
      const cameraTrack = tracks[0]
      if (!cameraTrack || cameraTrack.readyState === "ended") {
        this.fail("No active camera feed. Reconnect the camera and try again.")
        return
      }
      for (const track of tracks) {
        track.addEventListener(
          "ended",
          () => {
            if (generation === this.generation) {
              this.fail("Camera disconnected. Reconnect it and start again.")
            }
          },
          { once: true }
        )
      }
      this.update({
        startup: "playback",
        cameraAccess: "granted",
        cameraError: "",
      })
      if (mode === "webcam") {
        this.recoveryTimer = setTimeout(() => {
          if (
            generation === this.generation &&
            !this.mediaReady &&
            !this.state.resumePreview
          ) {
            this.fail(
              "Camera opened but no video arrived. Close other camera apps or choose another camera and retry."
            )
          }
        }, 12000)
      }
      await restoreCameraResolution(cameraTrack, preview()?.account?.id)
      if (generation !== this.generation) {
        return
      }
      this.update({
        cameraDeviceId:
          cameraTrack.getSettings?.().deviceId ||
          deviceId ||
          (cameraTrack.label ? "camera-label:" + cameraTrack.label : ""),
        cameraTrack,
      })
      this.video.srcObject = stream
      await this.playCamera(generation)
    } catch (error) {
      if (generation === this.generation) {
        const blocked = !this.stream && denied(error)
        this.fail(cameraError(error))
        if (blocked) {
          this.update({ cameraDenial: generation, cameraAccess: "error" })
        }
      }
    }
  }
  // WebKit can require a user gesture even for an already authorized, muted
  // stream. Keep the existing track and the setup timeout until the user acts.
  private async playCamera(generation: number, retry = false): Promise<void> {
    if (generation !== this.generation || !this.stream) {
      return
    }
    if (retry) {
      this.update({ resumePreview: undefined })
    }
    try {
      await this.video.play()
    } catch (error) {
      if (generation !== this.generation) {
        return
      }
      if (
        !retry &&
        error instanceof DOMException &&
        error.name === "NotAllowedError"
      ) {
        this.update({
          cameraAccess: "granted",
          resumePreview: () => this.playCamera(generation, true),
        })
      } else {
        this.fail(
          "Camera playback could not start. Stop other video apps and try again."
        )
      }
      return
    }
    if (generation !== this.generation) {
      return
    }
    let captureWidth = this.video.videoWidth
    let captureHeight = this.video.videoHeight
    const syncCaptureSize = () => {
      const { videoWidth: width, videoHeight: height } = this.video
      if (generation !== this.generation || !width || !height) {
        return
      }
      if (captureWidth === width && captureHeight === height) {
        return
      }
      captureWidth = width
      captureHeight = height
      this.resizedAt = performance.now()
      this.update({ observation: null })
    }
    this.video.addEventListener?.("resize", syncCaptureSize)
    this.removeMediaEvents = () =>
      this.video.removeEventListener?.("resize", syncCaptureSize)
    this.mediaReady = true
    this.cancelRecovery()
    if (this.liveWebcam && !preview()?.phone && !this.modelReady) {
      this.update({ startup: "model" })
      // A graphics driver can stall during worker initialization without an
      // error. Keep the playing stream and the original overall deadline.
      this.recoveryTimer = setTimeout(() => {
        if (generation !== this.generation || this.modelReady) {
          return
        }
        this.worker?.terminate()
        this.worker = null
        this.update({ startup: "cpu" })
        try {
          this.startWorker("webcam", generation, true)
        } catch (error) {
          this.fail(cameraError(error))
        }
      }, 15000)
    }
    this.activate(generation)
    this.update({ cameraAccess: "granted", cameraError: "" })
    void this.refreshDevices()
  }
  async startVideo(mode: RemoteMode, file: File): Promise<void> {
    if (this.disposed) {
      return
    }
    this.stop()
    const generation = this.generation
    this.update({ source: "video", sourceName: file.name })
    try {
      const url = (this.env.createObjectURL ?? URL.createObjectURL)(file)
      this.objectUrl = url
      const current = () => !this.disposed && this.objectUrl === url
      this.resumeReplay = true
      const listen = (name: string, listener: () => void) => {
        this.video.addEventListener(name, listener)
        return () => this.video.removeEventListener(name, listener)
      }
      const restart = () => {
        if (!current() || this.worker) {
          return
        }
        try {
          this.mediaReady = this.video.readyState >= 2
          this.startWorker(mode, this.generation)
        } catch (error) {
          this.fail(cameraError(error))
        }
      }
      let ignoredPauses = 0
      const pausePlayback = () => {
        if (!this.video.paused) {
          ignoredPauses++
        }
        this.video.pause()
      }
      const reset = () => {
        if (!current()) {
          return
        }
        this.resumeReplay ||= !this.video.paused
        pausePlayback()
        this.generation++
        this.clearTracking()
        this.update({ observation: null, fps: 0, status: "loading" })
        if (!this.video.seeking) {
          restart()
        }
      }
      this.resetReplay = reset
      const removers = [
        listen("seeking", reset),
        listen("seeked", restart),
        listen("play", () => {
          if (!current() || this.video.paused || this.video.seeking) {
            return
          }
          if (!this.modelReady) {
            this.resumeReplay = true
          }
          restart()
        }),
        listen("pause", () => {
          if (!current()) {
            return
          }
          if (ignoredPauses) {
            ignoredPauses--
          } else if (this.video.paused) {
            this.resumeReplay = false
          }
        }),
        listen("ended", () => {
          if (!current()) {
            return
          }
          this.generation++
          this.clearTracking()
          this.update({ observation: null, fps: 0 })
        }),
        listen("error", () => {
          if (current()) {
            this.fail(
              "This video could not be played. Choose a supported local video file."
            )
          }
        }),
      ]
      this.removeMediaEvents = () => removers.forEach((remove) => remove())
      this.startWorker(mode, generation)
      this.video.src = url
      await this.video.play()
      if (!current() || generation !== this.generation) {
        return
      }
      pausePlayback()
      this.mediaReady = this.video.readyState >= 2
      this.activate(this.generation)
    } catch (error) {
      if (generation === this.generation) {
        this.fail(cameraError(error))
      }
    }
  }
  private activate(generation: number): void {
    if (!this.mediaReady || !this.modelReady || this.state.status === "ready") {
      return
    }
    if (this.initTimer) {
      clearTimeout(this.initTimer)
    }
    this.initTimer = null
    this.cancelRecovery()
    this.update({ status: "ready", startup: undefined })
    if (this.resumeReplay) {
      this.resumeReplay = false
      void this.video.play().catch((error) => {
        if (generation === this.generation) {
          this.fail(cameraError(error))
        }
      })
    }
    const readFrame = (
      metadata?: VideoFrameCallbackMetadata,
      requireCounter = false
    ) => {
      if (generation !== this.generation) {
        return
      }
      if (
        this.state.observation &&
        performance.now() - this.state.observation.timestamp >= FRAME_MAX_AGE_MS
      ) {
        this.update({ observation: null })
      }
      if (this.busy || this.cameraHidden) {
        return
      }
      const now = performance.now()
      const replaying = this.state.source === "video"
      // The playhead can differ from the actual frame PTS. A paused seek
      // can have no frame callback, so retain the seek position in that case.
      const mediaTime = metadata?.mediaTime ?? this.video.currentTime
      // Live streams may keep mediaTime at zero. Prefer their composition count;
      // on older WebViews use the count of displayed (not dropped) frames.
      const playbackQuality =
        metadata || this.state.source !== "camera"
          ? undefined
          : this.video.getVideoPlaybackQuality?.()
      // totalVideoFrames includes frames dropped before display; those cannot
      // make the pixels available to createImageBitmap fresh.
      const presentedFrames =
        this.state.source !== "camera"
          ? undefined
          : (metadata?.presentedFrames ??
            (playbackQuality && playbackQuality.totalVideoFrames > 0
              ? playbackQuality.totalVideoFrames -
                playbackQuality.droppedVideoFrames
              : undefined))
      const hasFrameCounter =
        presentedFrames !== undefined &&
        Number.isFinite(presentedFrames) &&
        presentedFrames >= 0
      if (requireCounter && !hasFrameCounter) {
        return
      }
      const advancedMediaTime = replaying
        ? Number.isFinite(mediaTime) && mediaTime > this.lastVideoTime
        : mediaTime !== this.lastVideoTime
      const freshFrame = hasFrameCounter
        ? (metadata !== undefined || presentedFrames > 0) &&
          presentedFrames !== this.lastPresentedFrame
        : advancedMediaTime
      const timestamp = metadata ? videoFrameTimestamp(metadata, now) : now
      if (
        !this.video.seeking &&
        !this.video.ended &&
        this.video.readyState >= 2 &&
        this.video.videoWidth > 0 &&
        freshFrame &&
        timestamp !== null &&
        now - timestamp < FRAME_MAX_AGE_MS
      ) {
        this.lastVideoTime = mediaTime
        if (hasFrameCounter) {
          this.lastPresentedFrame = presentedFrames
        } else {
          this.lastPresentedFrame = -1
        }
        void this.sendFrame(generation, timestamp, mediaTime)
      }
    }
    // WebKit may report playback statistics in batches. Prefer presentation
    // notifications while available, and poll only when they stop (e.g. hidden).
    let presented: VideoFrameCallbackMetadata | undefined
    let notifiedAt = -Infinity
    const takeCameraFrame = (requireCounter: boolean) => {
      if (performance.now() - notifiedAt < 150) {
        if (presented && !this.busy) {
          const latest = presented
          presented = undefined
          readFrame(latest)
        }
        return
      }
      presented = undefined
      readFrame(undefined, requireCounter)
    }
    const desktopClock =
      this.liveWebcam && preview()?.clock && !preview()?.phone
    if (this.liveWebcam) {
      this.onWorkerIdle = () => {
        if (desktopClock || presented) {
          takeCameraFrame(true)
        }
      }
    }
    const present = (metadata: VideoFrameCallbackMetadata) => {
      notifiedAt = performance.now()
      // A callback may lack a usable capture clock in desktop browsers and WebViews.
      // Use presentation time when the source clock is from another epoch.
      const sourceTime = videoFrameTimestamp(metadata, notifiedAt)
      presented =
        sourceTime !== null && sourceTime > 0
          ? metadata
          : {
              ...metadata,
              captureTime: undefined,
              presentationTime:
                metadata.presentationTime > 0 &&
                metadata.presentationTime <= notifiedAt
                  ? metadata.presentationTime
                  : notifiedAt,
            }
      takeCameraFrame(true)
    }
    if (desktopClock) {
      if (typeof this.video.requestVideoFrameCallback === "function") {
        notifiedAt = performance.now()
        const onPresented: VideoFrameRequestCallback = (_now, metadata) => {
          if (generation !== this.generation) {
            return
          }
          this.videoCallback = this.video.requestVideoFrameCallback(onPresented)
          present(metadata)
        }
        this.videoCallback = this.video.requestVideoFrameCallback(onPresented)
      }
    }
    const tick = (_now?: number, metadata?: VideoFrameCallbackMetadata) => {
      if (generation !== this.generation) {
        return
      }
      if (this.liveWebcam && metadata) {
        // Retain the newest presentation during inference on the web too.
        // Do not wait for another exposure after the worker becomes free.
        present(metadata)
      } else if (this.videoCallback !== undefined) {
        takeCameraFrame(false)
      } else {
        readFrame(metadata)
      }
      if (generation === this.generation) {
        this.frameId = this.env.requestFrame(tick)
      }
    }
    // A paused seek already presents its selected frame; no future video callback is guaranteed.
    if (this.state.source === "video" && this.video.paused) {
      tick()
    } else {
      this.frameId = this.env.requestFrame(tick)
    }
  }
  private cameraFrameInvalidated(timestamp: number): boolean {
    return (
      this.state.source === "camera" &&
      (this.cameraHidden || timestamp < this.resizedAt)
    )
  }

  private async sendFrame(
    generation: number,
    timestamp: number,
    mediaTime: number
  ): Promise<void> {
    this.busy = true
    this.watchFrame(generation)
    const captureStarted = performance.now()
    const mediaTimestamp =
      this.state.source === "video" ? mediaTime * 1000 : undefined
    let frame: ImageBitmap
    try {
      frame = await this.env.capture(this.video)
    } catch (error) {
      if (generation !== this.generation) {
        return
      }
      if (this.cameraFrameInvalidated(timestamp)) {
        this.releaseFrame()
      } else {
        this.fail(cameraError(error))
      }
      return
    }
    if (generation !== this.generation || !this.worker) {
      frame.close()
      return
    }
    const capturedAt = performance.now()
    if (
      this.cameraFrameInvalidated(timestamp) ||
      (this.state.source === "camera" &&
        capturedAt - timestamp >= FRAME_MAX_AGE_MS)
    ) {
      frame.close()
      this.releaseFrame()
      return
    }
    const previous = this.results.at(-1)
    this.lastCapture = {
      timestamp,
      captureMs: capturedAt - captureStarted,
      waitMs: previous ? captureStarted - previous.time : undefined,
    }
    try {
      this.worker.postMessage(
        {
          type: "frame",
          frame,
          timestamp,
          mediaTimestamp,
          settings: this.settings,
        },
        [frame]
      )
    } catch (error) {
      frame.close()
      if (generation === this.generation) {
        this.fail(cameraError(error))
      }
    }
  }
}
