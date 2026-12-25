import type { RemoteObservation } from "./remote-eye-tracking.types"

export type RemoteFrameTiming = {
  timestamp: number
  captureMs: number
  waitMs?: number
}

export type SessionState = {
  startup?: "access" | "playback" | "model" | "cpu"
  status: "idle" | "loading" | "ready" | "error"
  error: string
  observation: RemoteObservation | null
  /** Increments on a gap in webcam tracking, with a grace period for blinks. */
  webcamTrackingEpoch: number
  /** Increments after sustained webcam face loss or an ambiguous face detection. */
  webcamPresenceEpoch: number
  devices: MediaDeviceInfo[]
  cameraDenial?: number
  cameraAccess: "idle" | "requesting" | "granted" | "error"
  cameraError: string
  fps: number
  source: "camera" | "video" | null
  /** Actual selected hardware identity; local preferences only, never diagnostics. */
  cameraDeviceId?: string
  cameraTrack?: MediaStreamTrack
  resumePreview?: () => Promise<void>
  sourceName: string
}

export type SessionEnvironment = {
  getStream: (constraints: MediaStreamConstraints) => Promise<MediaStream>
  enumerate: () => Promise<MediaDeviceInfo[]>
  onDeviceChange?: (refresh: () => void) => () => void
  worker: () => Worker
  capture: (video: HTMLVideoElement) => Promise<ImageBitmap>
  requestFrame: (
    callback: (now: number, metadata?: VideoFrameCallbackMetadata) => void
  ) => number
  cancelFrame: (id: number) => void
  createObjectURL?: (file: File) => string
  revokeObjectURL?: (url: string) => void
}

export type FrameResult = { time: number; frame: number }
