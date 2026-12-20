import { accountKey } from "../remote-eye-tracking/account-storage"
import type {
  CameraTrackCapabilities,
  VideoReadyOptions,
} from "./video-source.types"
import type { ExcludedDeviceIds } from "./use-tracker.types"
import type { FrameDimensions } from "./eye-tracking.types"

const CAMERA_RESOLUTIONS: FrameDimensions[] = [
  { width: 96, height: 96 },
  { width: 144, height: 192 },
  { width: 176, height: 240 },
  { width: 240, height: 240 },
  { width: 304, height: 400 },
  { width: 320, height: 240 },
  { width: 640, height: 360 },
  { width: 640, height: 480 },
  { width: 800, height: 600 },
  { width: 624, height: 832 },
  { width: 960, height: 540 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1280, height: 960 },
  { width: 1280, height: 1024 },
  { width: 1440, height: 1080 },
  { width: 1600, height: 1200 },
  { width: 1920, height: 1080 },
  { width: 1920, height: 1200 },
  { width: 2048, height: 1536 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
  { width: 4096, height: 2160 },
]
function validResolution(
  size: Partial<FrameDimensions>
): size is FrameDimensions {
  return [size.width, size.height].every(
    (value) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value > 0 &&
      value <= 16384
  )
}
export function trackResolution(
  track?: MediaStreamTrack | null
): FrameDimensions | undefined {
  const settings = track?.getSettings?.()
  return settings && validResolution(settings)
    ? { width: settings.width, height: settings.height }
    : undefined
}
export function cameraResolutionPresets(
  track: MediaStreamTrack
): FrameDimensions[] {
  const caps = track.getCapabilities?.()
  const current = trackResolution(track)
  const resolutions = new Map<string, FrameDimensions>()
  for (const size of [
    ...CAMERA_RESOLUTIONS.flatMap((size) => [
      size,
      { width: size.height, height: size.width },
    ]),
    { width: caps?.width?.max, height: caps?.height?.max },
  ]) {
    if (!validResolution(size)) {
      continue
    }
    const within = (value: number, range?: MediaSettingsRange) =>
      (!range?.min || value >= range.min) && (!range?.max || value <= range.max)
    if (
      within(size.width, caps?.width) &&
      within(size.height, caps?.height) &&
      within(size.width / size.height, caps?.aspectRatio)
    ) {
      resolutions.set(`${size.width}x${size.height}`, size)
    }
  }
  if (current) {
    resolutions.set(`${current.width}x${current.height}`, current)
  }
  return [...resolutions.values()].sort(
    (a, b) => a.width * a.height - b.width * b.height
  )
}
const trackAccounts = new WeakMap<MediaStreamTrack, string>()
function resolutionStorageKey(track: MediaStreamTrack): string | null {
  const device =
    track.getSettings?.().deviceId ||
    (trackAccounts.has(track) && track.label
      ? "camera-label:" + track.label
      : "")
  return device
    ? accountKey(
        `gazecore.camera-resolution.${device}`,
        trackAccounts.get(track)
      )
    : null
}
export async function applyCameraFrameRate(
  track: MediaStreamTrack,
  fps: number
): Promise<void> {
  if (!Number.isFinite(fps) || fps <= 0 || fps > 1000) {
    throw new Error("Enter a valid frame rate.")
  }
  const size = trackResolution(track)
  const previous = track.getConstraints?.() ?? {}
  try {
    await track.applyConstraints({
      ...previous,
      ...(size
        ? { width: { exact: size.width }, height: { exact: size.height } }
        : {}),
      frameRate: { exact: fps },
    })
  } catch (cause) {
    throw new Error(
      `This camera could not use ${fps} fps at the current resolution.`,
      { cause }
    )
  }
  try {
    const key = resolutionStorageKey(track)
    if (key) {
      globalThis.localStorage?.setItem(key + ".fps", String(fps))
    }
  } catch {
    // Camera settings remain active if browser storage is unavailable.
  }
}
export async function applyCameraResolution(
  track: MediaStreamTrack,
  size: FrameDimensions
): Promise<boolean> {
  if (!validResolution(size)) {
    throw new Error("Enter a valid width and height in pixels.")
  }
  const current = trackResolution(track)
  if (current?.width === size.width && current.height === size.height) {
    return false
  }
  const previous = track.getConstraints?.() ?? {}
  const capabilities: CameraTrackCapabilities | undefined =
    track.getCapabilities?.()
  const noScaling = capabilities?.resizeMode?.includes("none")
  const constraints: MediaTrackConstraints = {
    ...previous,
    width: { exact: size.width },
    height: { exact: size.height },
    ...(noScaling ? { resizeMode: { exact: "none" } } : {}),
  }
  // A previous aspect ratio can conflict with the newly chosen dimensions.
  delete constraints.aspectRatio
  const message = `This camera could not switch to ${size.width} × ${size.height}. Try another size or frame rate.`
  try {
    await track.applyConstraints(constraints)
  } catch (cause) {
    // Native modes are preferred. Some cameras expose only portrait modes;
    // a browser-provided crop may still deliver the requested landscape size.
    if (
      noScaling &&
      capabilities?.resizeMode?.includes("crop-and-scale") &&
      cause instanceof Error &&
      cause.name === "OverconstrainedError"
    ) {
      try {
        const scaledConstraints = {
          ...constraints,
          resizeMode: { exact: "crop-and-scale" },
        }
        await track.applyConstraints(scaledConstraints)
      } catch (fallbackCause) {
        throw new Error(message, { cause: fallbackCause })
      }
    } else {
      throw new Error(message, { cause })
    }
  }
  const actual = trackResolution(track)
  if (!actual || actual.width !== size.width || actual.height !== size.height) {
    try {
      await track.applyConstraints(previous)
    } catch (cause) {
      throw new Error(
        "The camera returned a different size and could not restore its previous settings.",
        { cause }
      )
    }
    throw new Error(message)
  }
  try {
    const key = resolutionStorageKey(track)
    if (key) {
      globalThis.localStorage?.setItem(key, JSON.stringify(size))
    }
  } catch {
    // The active setting still works when browser storage is unavailable.
  }
  return true
}
export async function restoreCameraResolution(
  track?: MediaStreamTrack,
  accountId?: string
): Promise<void> {
  if (track && accountId) {
    trackAccounts.set(track, accountId)
  }
  if (!track?.applyConstraints) {
    return
  }
  try {
    const key = resolutionStorageKey(track)
    const stored = key && globalThis.localStorage?.getItem(key)
    if (!key) {
      return
    }
    const size = stored
      ? (JSON.parse(stored) as Partial<FrameDimensions> | null)
      : null
    if (size && validResolution(size)) {
      try {
        await applyCameraResolution(track, size)
      } catch {
        // The last setting may be unavailable with today's camera or frame rate.
        globalThis.localStorage?.removeItem(key)
      }
    }
    const fps = Number(globalThis.localStorage?.getItem(key + ".fps"))
    if (fps > 0) {
      try {
        await applyCameraFrameRate(track, fps)
      } catch {
        globalThis.localStorage?.removeItem(key + ".fps")
      }
    }
  } catch {
    // Continue with the browser's default camera settings.
  }
}
export function waitForVideoDimensions(
  video: HTMLVideoElement,
  { timeoutMs = 15000 }: VideoReadyOptions = {}
): Promise<void> {
  if (video.videoWidth && video.videoHeight) {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      video.removeEventListener("loadeddata", onLoadedData)
      video.removeEventListener("error", onError)
    }
    const onLoadedData = () => {
      cleanup()
      if (video.videoWidth) {
        resolve()
        return
      }
      reject(new Error("Video has no image data."))
    }
    const onError = () => {
      cleanup()
      reject(new Error("Unable to read this video source."))
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(
        new Error("Video did not become ready. Try reconnecting the camera.")
      )
    }, timeoutMs)
    video.addEventListener("loadeddata", onLoadedData, { once: true })
    video.addEventListener("error", onError, { once: true })
  })
}
export function getCameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return "Camera permission was denied. Allow camera access in your browser, then retry."
    }
    if (error.name === "NotFoundError") {
      return "No camera found. Connect a camera or open a recorded eye video."
    }
    if (error.name === "NotReadableError") {
      return "Camera is in use. Close the other camera app and retry."
    }
  }
  if (error instanceof Error) {
    return error.message
  }
  return "Unable to start the camera."
}
export function getVideoErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return "This video could not be decoded. Try an MP4 or WebM file."
}
export function isExcludedCameraDevice(
  deviceId: string,
  excluded?: ExcludedDeviceIds
): boolean {
  return (
    !!deviceId &&
    (typeof excluded === "string"
      ? excluded === deviceId
      : !!excluded?.includes(deviceId))
  )
}
