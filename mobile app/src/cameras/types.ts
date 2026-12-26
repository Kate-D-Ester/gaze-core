import type { MjpegTransform } from "./mjpeg-transform"

export type CameraRole = "eye" | "eye2" | "scene"
export type CameraSourceKind = "builtin" | "uvc" | "stream"
export type CameraFacing = "front" | "back" | "external"

export type CameraMode = {
  width: number
  height: number
  fps: number
  interval100ns?: number
  intervalRange100ns?: { min: number; max: number; step: number; default: number }
  fpsRange?: { min: number; max: number }
  format?: "mjpeg" | "yuyv" | "camera" | "camera-yuv" | "camera-jpeg"
}

export type CameraSource = {
  id: string
  kind: CameraSourceKind
  label: string
  facing?: CameraFacing
  url?: string
  modes?: CameraMode[]
  selectedMode?: CameraMode
}

export type MjpegStreamInfo = {
  url: string
  port: number
}

export type MjpegStreamSelection = {
  source: CameraSource
  mode: CameraMode
}

export type MjpegStreamStatus = {
  sourceId: string
  label: string
  requestedMode: CameraMode
  actualMode?: CameraMode
  status: CameraSourceStatus
  url: string | null
  error?: string
  transform?: MjpegTransform
  availableModes?: CameraMode[]
}

export type MjpegRecording = {
  sourceId: string
  uri: string
  mimeType: string
  sizeBytes: number
}

export type MjpegRecordingState = {
  activeSourceIds: string[]
  videos: MjpegRecording[]
}

export type CaptureJobState =
  | { mode: "idle" }
  | { mode: "eye-tracking"; recording: boolean; sessionId: string | null }
  | { mode: "mjpeg"; streams: MjpegStreamStatus[] }

export type CameraSourceStatus =
  | "available"
  | "permission-required"
  | "connecting"
  | "live"
  | "reconnecting"
  | "stalled"
  | "disconnected"
  | "unsupported"

export type EyePupil = {
  x: number
  y: number
  major: number
  minor: number
  angle: number
  confidence: number
}

export type EyeObservation = {
  frameId: number
  timestampNs: number
  processingMs?: number
  width: number
  height: number
  pupil: EyePupil | null
  previewPupil?: EyePupil
  candidate?: EyePupil | null
  gazeFeature: { x: number; y: number } | null
  gazeRay?: {
    origin: [number, number, number]
    direction: [number, number, number]
    resolutionDegrees?: number
  } | null
  roi?: { x: number; y: number; width: number; height: number }
  model?: {
    x: number
    y: number
    radius: number
    samples: number
    coverage: number
    ready: boolean
    progress: number
  } | null
  status: "acquiring" | "tracking" | "reacquiring" | "lost"
  lossReason?: string
}

export type SceneObservation = {
  frameId: number
  timestampNs: number
  width: number
  height: number
  hands: {
    handedness: string
    landmarks: { x: number; y: number; z: number }[]
    confidence: number
  }[]
  marker: {
    center: { x: number; y: number }
    corners: { x: number; y: number }[]
    confidence: number
  } | null
}

export type CameraRuntimeEvent =
  | { type: "capture-job"; state: CaptureJobState }
  | {
      type: "source-state"
      role: CameraRole
      sourceId: string
      status: CameraSourceStatus
      message?: string
      width?: number
      height?: number
      fps?: number
    }
  | { type: "eye-observation"; observation: EyeObservation }
  | {
      type: "eye-frame"
      role?: "eye" | "eye2"
      frameId: number
      timestampNs: number
      width: number
      height: number
      jpegBase64: string
    }
  | { type: "scene-observation"; observation: SceneObservation }
  | { type: "mjpeg-clients"; count: number }
  | { type: "mjpeg-recording-error"; sourceId: string; message: string }
  | {
      type: "capture-gap"
      phase: "paused" | "resumed"
      mode: "eye-tracking" | "mjpeg"
      durationMs?: number
      timestamp: number
    }
  | {
      type: "recording-stopped"
      sessionId: string | null
      reason: string
      message?: string
      videos: VideoArtifact[]
    }
  | {
      type: "error"
      role?: CameraRole
      sourceId?: string
      code: string
      message: string
      recoverable: boolean
    }

export type CameraRuntime = {
  discoverSources(): Promise<CameraSource[]>
  acknowledgeEyeFrame?(role: "eye" | "eye2", frameId: number): Promise<void>
  getCameraModes(sourceId: string): Promise<CameraMode[]>
  getCaptureJob(): Promise<CaptureJobState>
  startMjpegBatch(selections: MjpegStreamSelection[]): Promise<MjpegStreamStatus[]>
  stopMjpegBatch(): Promise<void>
  setMjpegTransform(sourceId: string, rotation: number, flipX: boolean, flipY: boolean): Promise<void>
  startMjpegRecording(sourceId: string): Promise<void>
  stopMjpegRecording(sourceId: string): Promise<MjpegRecording>
  listMjpegRecordings(): Promise<MjpegRecordingState>
  appendRecordingBatch(sessionId: string, batchJson: string): Promise<void>
  loadRecordingSession(sessionId: string): Promise<string | null>
  requestBackgroundPermission(): Promise<boolean>
  requestPermission(sourceId: string): Promise<boolean>
  openSource(role: CameraRole, source: CameraSource): Promise<void>
  startMjpegServer(): Promise<MjpegStreamInfo>
  stopMjpegServer(): Promise<void>
  copyToClipboard(value: string): Promise<void>
  canOpenPair(
    eye: CameraSource,
    scene: CameraSource,
  ): Promise<{ supported: boolean; reason?: string }>
  openPair(input: { eye: CameraSource; eye2?: CameraSource; scene: CameraSource }): Promise<void>
  close(reason?: string): Promise<void>
  captureSceneCard(): Promise<{ time: number; jpeg: string }>
  captureSceneSnapshot(sessionId: string): Promise<string>
  startRecording(sessionId: string, metadataJson: string): Promise<{ sessionId: string; mimeType: string; startedAtMs?: number; startedAtNs?: number; startedAtWallMs?: number }>
  stopRecording(reason?: string): Promise<VideoArtifact[]>
  subscribe(listener: (event: CameraRuntimeEvent) => void): () => void
}

export type VideoArtifact = {
  role: CameraRole
  uri: string
  mimeType: string
  sizeBytes: number
  reason: string
  firstFrameTimestampNs?: number
  firstFrameSourceTimestampNs?: number
  timebase?: "android-elapsed-realtime-ns" | "ios-system-uptime-ns"
}
