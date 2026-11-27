import { heatmapCanvas } from "./heatmap"
import type { HeatmapRange, HeatmapSample } from "./heatmap.types"

/** Times in the gaze log use performance.now(); video time starts at its recorder start. */
export function heatmapVideoBounds(
  range: HeatmapRange,
  startedAt: number,
  offsetMs: number
) {
  const videoStart = startedAt + offsetMs
  const startSeconds = Math.max(0, (range.startMs - videoStart) / 1000)
  const endSeconds = (range.endMs - videoStart) / 1000
  if (
    ![videoStart, startSeconds, endSeconds].every(Number.isFinite) ||
    endSeconds <= startSeconds
  ) {
    throw new Error("The selected time range does not contain scene video.")
  }
  return { startSeconds, endSeconds }
}

/** A short moving window avoids leaving gaze from earlier camera views on the current frame. */
export function heatmapVideoFrameRange(
  range: HeatmapRange,
  startedAt: number,
  offsetMs: number,
  videoSeconds: number
): HeatmapRange | null {
  const endMs = Math.min(
    range.endMs,
    startedAt + offsetMs + videoSeconds * 1000
  )
  const startMs = Math.max(range.startMs, endMs - 1000)
  return Number.isFinite(endMs) && endMs > startMs ? { startMs, endMs } : null
}

function waitForMedia(
  video: HTMLVideoElement,
  event: "loadedmetadata" | "seeked"
) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(
      () => finish(new Error("Could not read the selected video.")),
      15000
    )
    const finish = (error?: Error) => {
      clearTimeout(timer)
      video.removeEventListener(event, success)
      video.removeEventListener("error", failure)
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    }
    const success = () => finish()
    const failure = () =>
      finish(new Error("Could not read the selected video."))
    video.addEventListener(event, success, { once: true })
    video.addEventListener("error", failure, { once: true })
  })
}

export async function exportHeatmapVideo(options: {
  video: Blob
  samples: HeatmapSample[]
  range: HeatmapRange
  startedAt: number
  videoStartOffsetMs: number
  includePreview: boolean
}): Promise<Blob> {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("This browser cannot export heatmap video.")
  }
  const { startSeconds, endSeconds } = heatmapVideoBounds(
    options.range,
    options.startedAt,
    options.videoStartOffsetMs
  )
  const mimeType = ["video/webm;codecs=vp8", "video/webm", "video/mp4"].find(
    (mime) => MediaRecorder.isTypeSupported(mime)
  )
  if (!mimeType) {
    throw new Error("No supported video codec is available.")
  }
  const url = URL.createObjectURL(options.video)
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  let stream: MediaStream | null = null
  let recorder: MediaRecorder | null = null
  let animation = 0
  try {
    const loaded = waitForMedia(video, "loadedmetadata")
    video.src = url
    await loaded
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error("The selected file has no video frames.")
    }
    if (Number.isFinite(video.duration) && startSeconds >= video.duration) {
      throw new Error("The selected range starts after the video ends.")
    }
    if (startSeconds > 0) {
      const sought = waitForMedia(video, "seeked")
      video.currentTime = startSeconds
      await sought
      if (Math.abs(video.currentTime - startSeconds) > 0.25) {
        throw new Error("This video cannot seek to the selected time.")
      }
    }
    const canvas = document.createElement("canvas")
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext("2d")
    if (!ctx || typeof canvas.captureStream !== "function") {
      throw new Error("This browser cannot capture heatmap video.")
    }
    const draw = () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const range = heatmapVideoFrameRange(
        options.range,
        options.startedAt,
        options.videoStartOffsetMs,
        video.currentTime
      )
      const frame = heatmapCanvas(
        options.samples,
        canvas,
        range ?? undefined,
        options.includePreview,
        true,
        range === null
      )
      ctx.drawImage(frame, 0, 0)
    }
    draw()
    stream = canvas.captureStream(30)
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 4000000,
    })
    const chunks: Blob[] = []
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = (event) => {
        if (event.data.size) {
          chunks.push(event.data)
        }
      }
      recorder!.onstop = () =>
        chunks.length
          ? resolve(new Blob(chunks, { type: mimeType }))
          : reject(new Error("The heatmap video was empty."))
      recorder!.onerror = () =>
        reject(new Error("The heatmap video encoder failed."))
    })
    recorder.start(1000)
    await video.play()
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        try {
          draw()
          if (video.ended || video.currentTime >= endSeconds) {
            return resolve()
          }
          animation = requestAnimationFrame(tick)
        } catch (cause) {
          reject(cause)
        }
      }
      video.addEventListener(
        "error",
        () => reject(new Error("The scene video could not be decoded.")),
        { once: true }
      )
      animation = requestAnimationFrame(tick)
    })
    video.pause()
    recorder.stop()
    return await finished
  } finally {
    cancelAnimationFrame(animation)
    video.pause()
    if (recorder && recorder.state !== "inactive") {
      recorder.stop()
    }
    stream?.getTracks().forEach((track) => track.stop())
    video.removeAttribute("src")
    video.load()
    URL.revokeObjectURL(url)
  }
}
