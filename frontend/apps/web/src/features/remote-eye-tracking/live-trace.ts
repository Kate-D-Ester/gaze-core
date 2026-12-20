import {
  createRecordingArchive,
  createSceneRecording,
} from "../scene-eye-tracking/recording"
import type { RecordingResult } from "../scene-eye-tracking/recording.types"
import type { RemoteTargetEvent } from "./calibration-overlay.types"
import type {
  RemoteCaptureFrame,
  RemoteCaptureRun,
  RemoteCaptureSnapshot,
  RemoteLiveTraceEntry,
} from "./live-trace.types"
import type { RemoteObservation } from "./remote-eye-tracking.types"

const WINDOW_MS = 20000
const MIN_INTERVAL_MS = 100
const MAX_READINGS = 200

/** Bounded in-memory diagnostics, downloaded only through Results export. */
export class RemoteLiveTrace {
  private entries: RemoteLiveTraceEntry[] = []

  record(entry: RemoteLiveTraceEntry): void {
    const timestamp = entry.observation.timestamp
    if (!Number.isFinite(timestamp)) {
      return
    }
    const previous = this.entries.at(-1)?.observation.timestamp
    if (previous !== undefined && timestamp - previous < MIN_INTERVAL_MS) {
      return
    }
    this.entries = this.read(timestamp)
    this.entries.push(entry)
    if (this.entries.length > MAX_READINGS) {
      this.entries.shift()
    }
  }

  read(now = performance.now()): RemoteLiveTraceEntry[] {
    if (!Number.isFinite(now)) {
      return []
    }
    return this.entries.filter((entry) => {
      const age = now - entry.observation.timestamp
      return age >= 0 && age <= WINDOW_MS
    })
  }
}

const MAX_CAPTURE_MS = 600_000
const MAX_VIDEO_BYTES = 256 * 1024 * 1024
const MAX_FRAME_COUNT = 18_000
const MAX_DIAGNOSTIC_BYTES = 16 * 1024 * 1024
const MAX_METADATA_BYTES = 512 * 1024
const FOOTER_HEIGHT = 36
const FRAME_ID_BITS = 15
const PROGRESS_INTERVAL_MS = 250
const utf8 = new TextEncoder()

const EMPTY_CAPTURE: RemoteCaptureSnapshot = {
  status: "idle",
  elapsedMs: 0,
  frameCount: 0,
  error: "",
  byteSize: 0,
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function serializeDetails(
  details: Record<string, unknown>,
  maxBytes: number,
  name: string
) {
  const json = JSON.stringify(details)
  if (typeof json !== "string") {
    throw new Error(`Capture ${name} could not be serialized.`)
  }
  if (utf8.encode(json).byteLength > maxBytes) {
    throw new Error(`Capture ${name} exceeded its size limit.`)
  }
  return json
}

function csv(rows: (string | number | null)[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((value) => {
            const field = String(value ?? "")
            return /[",\r\n]/.test(field)
              ? '"' + field.replaceAll('"', '""') + '"'
              : field
          })
          .join(",")
      )
      .join("\n") + "\n"
  )
}

function sourceClock(value: number | undefined, drawMs: number) {
  return value !== undefined &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= drawMs
    ? value
    : null
}

function drawCaptureFrame(
  context: CanvasRenderingContext2D,
  run: RemoteCaptureRun,
  frame: RemoteCaptureFrame
) {
  context.drawImage(run.video, 0, 0)
  context.fillStyle = "#000"
  context.fillRect(0, run.height, run.width, FOOTER_HEIGHT)
  context.fillStyle = "#fff"
  context.font = "12px monospace"
  context.fillText(
    `Frame ${frame.id}  Source ${frame.sourceMs.toFixed(3)} ms`,
    4,
    run.height + 14
  )
  const bits =
    "1010" + frame.id.toString(2).padStart(FRAME_ID_BITS, "0") + "0101"
  const cell = Math.floor(Math.min(run.width, 368) / bits.length)
  if (cell > 0) {
    for (const [index, bit] of Array.from(bits).entries()) {
      if (bit === "1") {
        context.fillRect(index * cell, run.height + 19, cell, 12)
      }
    }
  }
}

function buildCaptureArchive(run: RemoteCaptureRun) {
  const targets = [...run.targets].sort((a, b) => a.atMs - b.atMs)
  const targetRows: (string | number | null)[][] = [
    [
      "event_index",
      "at_ms",
      "phase",
      "stage_id",
      "target_id",
      "target_x",
      "target_y",
      "viewport_width",
      "viewport_height",
      "status",
    ],
  ]
  for (const [index, event] of targets.entries()) {
    targetRows.push([
      index,
      event.atMs,
      event.phase,
      event.stageId,
      event.targetId,
      event.target?.[0] ?? null,
      event.target?.[1] ?? null,
      event.viewport.width,
      event.viewport.height,
      event.status,
    ])
  }
  const frameRows: (string | number | null)[][] = [
    [
      "frame_id",
      "source_ms",
      "timestamp_quality",
      "capture_ms",
      "presentation_ms",
      "callback_ms",
      "draw_ms",
      "media_ms",
      "presented_frames",
      "target_event_index",
    ],
  ]
  for (const frame of run.frames) {
    // Source timestamps can arrive out of order when timing quality changes.
    let lower = 0
    let upper = targets.length
    while (lower < upper) {
      const mid = (lower + upper) >>> 1
      if (targets[mid]!.atMs <= frame.sourceMs) {
        lower = mid + 1
      } else {
        upper = mid
      }
    }
    frameRows.push([
      frame.id,
      frame.sourceMs,
      frame.timestampQuality,
      frame.captureMs,
      frame.presentationMs,
      frame.callbackMs,
      frame.drawMs,
      frame.mediaMs,
      frame.presentedFrames,
      lower ? lower - 1 : null,
    ])
  }
  const result = run.result
  const videoName = result?.blob.size ? `camera.${result.extension}` : null
  const manifest = {
    schemaVersion: 1,
    complete: run.reason === "completed" && !run.error,
    reason: run.reason,
    error: run.error,
    timeOrigin: run.timeOrigin,
    startedAtMs: run.startedAt,
    endedAtMs: run.endedAt,
    frameCount: run.frames.length,
    targetEventCount: targets.length,
    observationCount: run.observations.length,
    limits: {
      durationMs: MAX_CAPTURE_MS,
      videoBytes: MAX_VIDEO_BYTES,
      frames: MAX_FRAME_COUNT,
      diagnosticBytes: MAX_DIAGNOSTIC_BYTES,
      resultBytes: MAX_DIAGNOSTIC_BYTES,
    },
    camera: {
      file: videoName,
      mimeType: result?.mimeType ?? null,
      bytes: result?.blob.size ?? 0,
      width: run.width,
      height: run.height,
      footerHeight: FOOTER_HEIGHT,
      encoderStartedAtMs: result?.startedAt ?? null,
      encoderEndedAtMs: result?.endedAt ?? null,
    },
    metadata: JSON.parse(run.metadataJson),
    results: JSON.parse(run.resultsJson),
  }
  const readme = [
    "GazeCore calibration capture",
    "",
    "Targets are fixation instructions. The recording does not independently establish where the person looked.",
    "camera is silent canvas video re-encoded by the browser. The native image occupies the top width × height pixels. There is a 36 px footer beneath it.",
    "Frame IDs increase for every submitted image. Encoders can drop or repeat images, so use the visible or binary footer ID to match decoded images to frames.csv. Discard any frame without a valid ID.",
    "The binary footer is 1010, 15 frame-ID bits (most significant first), then 0101. The first bit starts at x=0, y=height+19. Each bit spans floor(min(width,368)/23) pixels and is 12 pixels tall.",
    "All *_ms clocks except media_ms use this page's performance clock (see timeOrigin in manifest.json). media_ms is the browser's media timeline.",
    "source_ms uses browser capture time when valid, then presentation time, then draw time. Presentation/draw timing is a fallback and cannot recover sensor exposure or network delay. The draw fallback deduplicates by currentTime.",
    "target_event_index points to the last DOM-committed target event at or before source_ms. A blank index means no eligible event. Only visible events with coordinates identify a displayed point.",
    "DOM commit and sensor exposure are different clocks in the acquisition pipeline. Exclude samples near a target transition when timing certainty matters.",
    "observations.json retains each fresh inference source timestamp and observedAtMs delivery time. Associate targets by the source timestamp, never delivery.",
    "A complete manifest means the capture completed and produced video. It does not establish calibration accuracy.",
    "",
  ].join("\n")
  const entries = [
    {
      name: "manifest.json",
      blob: new Blob([JSON.stringify(manifest, null, 2) + "\n"]),
    },
    { name: "frames.csv", blob: new Blob([csv(frameRows)]) },
    { name: "targets.csv", blob: new Blob([csv(targetRows)]) },
    {
      name: "observations.json",
      blob: new Blob(["[\n", run.observations.join(",\n"), "\n]\n"]),
    },
    { name: "README.txt", blob: new Blob([readme]) },
  ]
  if (videoName && result) {
    entries.unshift({ name: videoName, blob: result.blob })
  }
  return createRecordingArchive(entries)
}

/** Owns one local calibration capture and its pending download. */
export class RemoteCaptureRecorder {
  private snapshot = EMPTY_CAPTURE
  private run: RemoteCaptureRun | null = null
  private subscribers = new Set<() => void>()
  private disposed = false

  getSnapshot = (): RemoteCaptureSnapshot => this.snapshot

  subscribe = (subscriber: () => void): (() => void) => {
    this.subscribers.add(subscriber)
    return () => {
      this.subscribers.delete(subscriber)
    }
  }

  private publish(patch: Partial<RemoteCaptureSnapshot>, notify = true) {
    this.snapshot = { ...this.snapshot, ...patch }
    if (notify) {
      this.subscribers.forEach((subscriber) => subscriber())
    }
  }

  start(video: HTMLVideoElement, metadata: Record<string, unknown>): void {
    if (this.disposed || this.run) {
      throw new Error("Clear the previous capture before starting another one.")
    }
    const width = video.videoWidth
    const height = video.videoHeight
    if (
      typeof document === "undefined" ||
      document.hidden ||
      video.readyState < 2 ||
      video.paused ||
      video.ended ||
      width <= 0 ||
      height <= 0
    ) {
      throw new Error("Start a visible camera feed before recording.")
    }
    const metadataJson = serializeDetails(
      metadata,
      MAX_METADATA_BYTES,
      "metadata"
    )
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height + FOOTER_HEIGHT
    const context = canvas.getContext("2d", { alpha: false })
    if (!context) {
      throw new Error("This browser could not create the capture canvas.")
    }
    const { promise: completion, resolve } = Promise.withResolvers<void>()
    const startedAt = performance.now()
    const run: RemoteCaptureRun = {
      session: metadata.session === true,
      controller: createSceneRecording(canvas, {
        maxBytes: MAX_VIDEO_BYTES,
        limitMs: MAX_CAPTURE_MS,
        videoBitsPerSecond: 4_000_000,
        onLimit: () =>
          this.beginStop(
            run,
            "video-limit",
            "The video capture limit was reached."
          ),
        onStopped: (result) => this.finish(run, result),
      }),
      video,
      sourceObject: video.srcObject,
      sourceUrl: video.src,
      width,
      height,
      startedAt,
      endedAt: null,
      timeOrigin: performance.timeOrigin,
      metadataJson,
      resultsJson: "null",
      frames: [],
      targets: [],
      observations: [],
      diagnosticBytes: 0,
      lastObservationMs: -Infinity,
      lastProgressMs: startedAt,
      removeSourceListeners: null,
      cancelFrame: null,
      reason: "",
      error: "",
      result: null,
      completion,
      resolve,
      pendingArchive: null,
    }
    this.run = run
    try {
      run.controller.start()
      this.watchSource(run, context)
    } catch (cause) {
      this.run = null
      this.releaseSource(run)
      run.controller.dispose()
      run.resolve()
      this.publish({
        ...EMPTY_CAPTURE,
        error: errorMessage(cause, "Could not start capture."),
      })
      throw cause
    }
    this.publish({ ...EMPTY_CAPTURE, status: "recording" })
  }

  private watchSource(
    run: RemoteCaptureRun,
    context: CanvasRenderingContext2D
  ) {
    const { video } = run
    const ownerDocument = document
    const sourceObject = run.sourceObject
    const sourceStream =
      sourceObject && "getVideoTracks" in sourceObject ? sourceObject : null
    const tracks = sourceStream?.getVideoTracks() ?? []
    const ended = () =>
      this.beginStop(run, "source-ended", "The camera source ended or stopped.")
    const resized = () => {
      if (video.videoWidth !== run.width || video.videoHeight !== run.height) {
        this.beginStop(
          run,
          "dimensions-changed",
          "The camera image dimensions changed."
        )
      }
    }
    const hidden = () => {
      if (ownerDocument.hidden && !run.session) {
        this.beginStop(run, "page-hidden", "The recording page became hidden.")
      }
    }
    const events = ["ended", "emptied", "error", "abort"]
    const paused = () => {
      if (!run.session || !ownerDocument.hidden) {
        ended()
      }
    }
    video.addEventListener("pause", paused)
    sourceStream?.addEventListener("inactive", ended)
    sourceStream?.addEventListener("removetrack", ended)
    for (const event of events) {
      video.addEventListener(event, ended)
    }
    for (const track of tracks) {
      track.addEventListener("ended", ended)
    }
    video.addEventListener("resize", resized)
    ownerDocument.addEventListener("visibilitychange", hidden)
    run.removeSourceListeners = () => {
      video.removeEventListener("pause", paused)
      for (const event of events) {
        video.removeEventListener(event, ended)
      }
      for (const track of tracks) {
        track.removeEventListener("ended", ended)
      }
      sourceStream?.removeEventListener("inactive", ended)
      sourceStream?.removeEventListener("removetrack", ended)
      video.removeEventListener("resize", resized)
      ownerDocument.removeEventListener("visibilitychange", hidden)
    }

    const videoCallbacks =
      typeof video.requestVideoFrameCallback === "function" &&
      typeof video.cancelVideoFrameCallback === "function"
    let lastMediaTime = videoCallbacks ? -Infinity : video.currentTime
    let lastPresented = -Infinity
    const draw = (
      callbackMs: number,
      metadata?: VideoFrameCallbackMetadata
    ) => {
      run.cancelFrame = null
      if (this.run !== run || run.reason) {
        return
      }
      if (run.session && (ownerDocument.hidden || video.paused)) {
        schedule()
        return
      }
      if (
        video.srcObject !== run.sourceObject ||
        video.src !== run.sourceUrl ||
        video.ended ||
        video.paused
      ) {
        ended()
        return
      }
      if (ownerDocument.hidden) {
        hidden()
        return
      }
      resized()
      if (run.reason) {
        return
      }
      const mediaTime = metadata?.mediaTime ?? video.currentTime
      const presentedFrames =
        metadata && Number.isFinite(metadata.presentedFrames)
          ? metadata.presentedFrames
          : null
      const fresh =
        Number.isFinite(mediaTime) &&
        (presentedFrames !== null
          ? presentedFrames > lastPresented
          : mediaTime > lastMediaTime)
      if (fresh && video.readyState >= 2) {
        const drawMs = performance.now()
        // The browser can provide a presentation timestamp after the
        // callback's nominal time but before JavaScript actually executes.
        const captureMs = sourceClock(metadata?.captureTime, drawMs)
        const presentationMs = sourceClock(metadata?.presentationTime, drawMs)
        const sourceMs = captureMs ?? presentationMs ?? drawMs
        let timestampQuality: RemoteCaptureFrame["timestampQuality"] = "draw"
        if (captureMs !== null) {
          timestampQuality = "capture"
        } else if (presentationMs !== null) {
          timestampQuality = "presentation"
        }
        const frame: RemoteCaptureFrame = {
          id: run.frames.length + 1,
          sourceMs,
          timestampQuality,
          captureMs,
          presentationMs,
          callbackMs,
          drawMs,
          mediaMs: mediaTime * 1000,
          presentedFrames,
        }
        try {
          drawCaptureFrame(context, run, frame)
        } catch (cause) {
          this.beginStop(
            run,
            "frame-draw-failed",
            errorMessage(cause, "Could not capture the camera image.")
          )
          return
        }
        run.frames.push(frame)
        lastMediaTime = mediaTime
        lastPresented = presentedFrames ?? lastPresented
        const notify = drawMs - run.lastProgressMs >= PROGRESS_INTERVAL_MS
        if (notify) {
          run.lastProgressMs = drawMs
        }
        this.publish(
          { elapsedMs: drawMs - run.startedAt, frameCount: run.frames.length },
          notify
        )
        if (run.frames.length >= MAX_FRAME_COUNT) {
          this.beginStop(
            run,
            "frame-limit",
            "The capture frame limit was reached."
          )
          return
        }
      }
      if (this.run === run && !run.reason) {
        schedule()
      }
    }
    const schedule = () => {
      if (videoCallbacks) {
        const id = video.requestVideoFrameCallback(draw)
        run.cancelFrame = () => video.cancelVideoFrameCallback(id)
      } else {
        const id = requestAnimationFrame(draw)
        run.cancelFrame = () => cancelAnimationFrame(id)
      }
    }
    schedule()
  }

  private releaseSource(run: RemoteCaptureRun) {
    run.cancelFrame?.()
    run.cancelFrame = null
    run.removeSourceListeners?.()
    run.removeSourceListeners = null
  }

  private reserveDiagnostic(run: RemoteCaptureRun, bytes: number) {
    if (run.diagnosticBytes + bytes > MAX_DIAGNOSTIC_BYTES) {
      this.beginStop(
        run,
        "diagnostics-limit",
        "The capture diagnostics size limit was reached."
      )
      return false
    }
    run.diagnosticBytes += bytes
    return true
  }

  target(event: RemoteTargetEvent): void {
    const run = this.run
    if (
      !run ||
      run.reason ||
      !Number.isFinite(event.atMs) ||
      event.atMs < run.startedAt
    ) {
      return
    }
    const copy: RemoteTargetEvent = {
      ...event,
      viewport: { ...event.viewport },
      target: event.target ? [...event.target] : null,
    }
    if (
      this.reserveDiagnostic(run, utf8.encode(JSON.stringify(copy)).byteLength)
    ) {
      run.targets.push(copy)
    }
  }

  observe(
    observation: RemoteObservation,
    screenPoint?: RemoteLiveTraceEntry["screenPoint"]
  ): void {
    const run = this.run
    const timestamp = observation.timestamp
    if (
      !run ||
      run.reason ||
      document.hidden ||
      !Number.isFinite(timestamp) ||
      timestamp < run.startedAt ||
      timestamp <= run.lastObservationMs
    ) {
      return
    }
    const json = JSON.stringify({
      observation: run.session
        ? { ...observation, appearanceEmbedding: undefined }
        : observation,
      screenPoint: run.session ? screenPoint : undefined,
      observedAtMs: performance.now(),
    })
    if (this.reserveDiagnostic(run, utf8.encode(json).byteLength)) {
      run.observations.push(json)
      run.lastObservationMs = timestamp
    }
  }

  stop(reason = "completed", results?: Record<string, unknown>): Promise<void> {
    const run = this.run
    if (!run) {
      return Promise.resolve()
    }
    if (!run.reason) {
      try {
        if (results) {
          run.resultsJson = serializeDetails(
            results,
            MAX_DIAGNOSTIC_BYTES,
            "results"
          )
        }
      } catch (cause) {
        this.beginStop(
          run,
          "results-unavailable",
          errorMessage(cause, "Could not preserve capture results.")
        )
        return run.completion
      }
      this.beginStop(
        run,
        reason || "completed",
        reason && reason !== "completed"
          ? `Capture ended early (${reason}).`
          : ""
      )
    }
    return run.completion
  }

  private beginStop(run: RemoteCaptureRun, reason: string, error: string) {
    if (this.run !== run || run.reason) {
      return
    }
    run.reason = reason
    run.error = error
    run.endedAt = performance.now()
    this.releaseSource(run)
    this.publish({
      status: "finalizing",
      elapsedMs: run.endedAt - run.startedAt,
      error,
    })
    void run.controller.stop().catch((cause) => {
      run.error = errorMessage(cause, "The video could not be finalized.")
      this.finish(run, null)
    })
  }

  private finish(run: RemoteCaptureRun, result: RecordingResult | null) {
    if (this.run !== run) {
      return
    }
    this.releaseSource(run)
    run.result = result
    run.endedAt ??= result?.endedAt ?? performance.now()
    run.reason ||= "encoder-ended"
    run.error = result?.error || run.error
    if (!run.error) {
      if (!result?.blob.size || !run.frames.length) {
        run.error = "The browser produced no usable camera video."
      } else if (
        !run.session &&
        !run.targets.some((event) => event.status === "visible" && event.target)
      ) {
        run.error = "No visible targets were recorded."
      } else if (run.reason !== "completed") {
        run.error = "The video encoder ended before capture completed."
      }
    }
    if (run.error && run.reason === "completed") {
      run.reason = "incomplete"
    }
    this.publish({
      status: "ready",
      elapsedMs: run.endedAt - run.startedAt,
      error: run.error,
      frameCount: run.frames.length,
      byteSize: result?.blob.size ?? 0,
    })
    run.resolve()
  }

  async archive(): Promise<Blob> {
    const run = this.run
    if (!run || this.snapshot.status !== "ready") {
      throw new Error("Finish capture before downloading.")
    }
    run.pendingArchive ??= buildCaptureArchive(run)
    try {
      const blob = await run.pendingArchive
      if (this.run !== run) {
        throw new Error("The capture was discarded.")
      }
      return blob
    } catch (cause) {
      run.pendingArchive = null
      throw cause
    }
  }

  clear(): void {
    if (
      this.snapshot.status === "recording" ||
      this.snapshot.status === "finalizing"
    ) {
      throw new Error("Finish capture before clearing it.")
    }
    this.run = null
    this.publish(EMPTY_CAPTURE)
  }

  dispose(): void {
    this.disposed = true
    const run = this.run
    this.run = null
    this.subscribers.clear()
    this.snapshot = EMPTY_CAPTURE
    if (run) {
      this.releaseSource(run)
      run.controller.dispose()
      run.resolve()
    }
  }
}
