import type { CalibrationModel, Point } from "./calibration"
import type { CameraSource, SceneObservation, VideoArtifact } from "../../cameras/types"

export const MAX_SESSION_DURATION_MS = 10 * 60 * 1000
export const MAX_SESSION_BYTES = 128 * 1024 * 1024
export const MAX_GAZE_ROWS = 18_000
export const MAX_HAND_OBSERVATIONS = 18_000

export type SessionCameraSource = Pick<CameraSource, "id" | "kind" | "label" | "facing" | "url">

export type GazeRecord = {
  elapsedMs: number
  eyeFrameId: number | null
  eyeTimestampNs: number | null
  sceneFrameId: number | null
  sceneTimestampNs: number | null
  confidence: number
  pupil: { x: number; y: number; major: number; minor: number; angle: number } | null
  feature: Point | null
  gaze: Point | null
  scenePixels: Point | null
  cameraDelayMs: number
  valid: boolean
  reason: string
  extrapolated: boolean
}

export type CaptureGap = {
  id: string
  mode: "eye-tracking"
  startedAt: number
  resumedAt: number | null
  durationMs: number | null
}

export type LocalSession = {
  id: string
  startedAt: number
  stoppedAt: number | null
  eyeSource: string
  sceneSource: string
  cameraSources: { eye: SessionCameraSource; scene: SessionCameraSource } | null
  gazeOffset: Point
  recordingStartedAtNs: number | null
  recordingStartedAtWallMs?: number | null
  sceneSnapshotUri: string | null
  sceneDimensions?: { width: number; height: number }
  sceneOrientation?: { rotation: number; mirrorX: boolean; mirrorY: boolean }
  calibration: CalibrationModel | null
  records: GazeRecord[]
  captureGaps: CaptureGap[]
  handObservations: { elapsedMs: number; frameId: number; timestampNs: number; confidence: number; handedness: string; landmarks: SceneObservation["hands"][number]["landmarks"] }[]
  calibrationSamples: CalibrationSample[]
  validationSamples: CalibrationSample[]
  videos: VideoArtifact[]
  truncated: boolean
}

export type CalibrationSample = {
  feature: Point
  scene: Point
  timestampMs: number
  frameId: number
  eyeTimestampNs: number
  sceneFrameId: number
  sceneTimestampNs: number
  cameraDelayMs: number
  referenceKind: "fingertip" | "marker" | "one-point"
}

export function createSession(
  eyeSource: string,
  sceneSource: string,
  calibration: CalibrationModel | null,
  metadata?: {
    cameraSources: { eye: SessionCameraSource; scene: SessionCameraSource }
    gazeOffset: Point
  },
): LocalSession {
  return {
    id: `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: Date.now(),
    stoppedAt: null,
    eyeSource,
    sceneSource,
    cameraSources: metadata?.cameraSources ?? null,
    gazeOffset: metadata?.gazeOffset ?? [0, 0],
    recordingStartedAtNs: null,
    sceneSnapshotUri: null,
    calibration,
    records: [],
    captureGaps: [],
    handObservations: [],
    calibrationSamples: [],
    validationSamples: [],
    videos: [],
    truncated: false,
  }
}

export function appendGazeRecord(session: LocalSession, record: GazeRecord): LocalSession {
  const now = Date.now()
  const durationReached = now - session.startedAt >= MAX_SESSION_DURATION_MS
  const rowLimitReached = session.records.length >= MAX_GAZE_ROWS
  const byteLimitReached = estimateBytes(session) >= MAX_SESSION_BYTES
  if (durationReached || rowLimitReached || byteLimitReached) {
    return { ...session, stoppedAt: session.stoppedAt ?? now, truncated: true }
  }
  return { ...session, records: [...session.records, record] }
}

export function estimateBytes(session: LocalSession): number {
  let bytes = 0
  for (const character of JSON.stringify(session)) {
    const codePoint = character.codePointAt(0) ?? 0
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
  }
  return bytes
}

export function sessionCsv(session: LocalSession): string {
  const headers = [
    "elapsed_ms", "eye_frame_id", "eye_timestamp_ns", "scene_frame_id", "scene_timestamp_ns",
    "confidence", "pupil_x", "pupil_y", "pupil_major", "pupil_minor", "pupil_angle",
    "feature_x", "feature_y", "gaze_x", "gaze_y", "scene_pixel_x", "scene_pixel_y",
    "camera_delay_ms", "valid", "reason", "extrapolated", "capture_gap_ms",
  ]
  const rows = session.records.map((record) => [
    record.elapsedMs,
    record.eyeFrameId,
    record.eyeTimestampNs,
    record.sceneFrameId,
    record.sceneTimestampNs,
    record.confidence,
    record.pupil?.x,
    record.pupil?.y,
    record.pupil?.major,
    record.pupil?.minor,
    record.pupil?.angle,
    record.feature?.[0],
    record.feature?.[1],
    record.gaze?.[0],
    record.gaze?.[1],
    record.scenePixels?.[0],
    record.scenePixels?.[1],
    record.cameraDelayMs,
    record.valid,
    record.reason,
    record.extrapolated,
    null,
  ].map(csvValue).join(","))
  const gapRows = session.captureGaps.map((gap) => [
    gap.startedAt - session.startedAt,
    ...Array.from({ length: 17 }, () => null),
    false,
    gap.durationMs === null ? "Background capture pause" : `Background capture pause (${gap.durationMs} ms)`,
    false,
    gap.durationMs,
  ].map(csvValue).join(","))
  return `${headers.join(",")}\n${[...rows, ...gapRows].join("\n")}`
}

function csvValue(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return ""
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
