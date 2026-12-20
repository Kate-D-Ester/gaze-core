import type {
  RecordingController,
  RecordingResult,
} from "../scene-eye-tracking/recording.types"
import type { RemoteTargetEvent } from "./calibration-overlay.types"
import type { SessionAlignment } from "../tracking-calibration/session-alignment.types"
import type {
  Point,
  RemoteCalibration,
  RemoteObservation,
} from "./remote-eye-tracking.types"

export type RemoteLiveTraceEntry = {
  observation: RemoteObservation
  mappedPoint: Point | null
  screenPoint: Point | null
}

export type RemoteLiveTraceOptions = Omit<
  RemoteLiveTraceEntry,
  "observation"
> & {
  observation: RemoteObservation | null
  calibration: RemoteCalibration | null
  alignment: SessionAlignment | null
  offset: Point
  width: number
  height: number
  enabled: boolean
}

export type RemoteCaptureSnapshot = {
  status: "idle" | "recording" | "finalizing" | "ready"
  elapsedMs: number
  frameCount: number
  error: string
  byteSize: number
}

export type RemoteCaptureFrame = {
  id: number
  sourceMs: number
  timestampQuality: "capture" | "presentation" | "draw"
  captureMs: number | null
  presentationMs: number | null
  callbackMs: number
  drawMs: number
  mediaMs: number
  presentedFrames: number | null
}

export type RemoteCaptureRun = {
  session: boolean
  controller: RecordingController
  video: HTMLVideoElement
  sourceObject: HTMLVideoElement["srcObject"]
  sourceUrl: string
  width: number
  height: number
  startedAt: number
  endedAt: number | null
  timeOrigin: number
  metadataJson: string
  resultsJson: string
  frames: RemoteCaptureFrame[]
  targets: RemoteTargetEvent[]
  observations: string[]
  diagnosticBytes: number
  lastObservationMs: number
  lastProgressMs: number
  removeSourceListeners: (() => void) | null
  cancelFrame: (() => void) | null
  reason: string
  error: string
  result: RecordingResult | null
  completion: Promise<void>
  resolve: () => void
  pendingArchive: Promise<Blob> | null
}
