export type CameraRole = "eye" | "scene"
export type CameraSourceKind = "builtin" | "uvc" | "stream"
export type CameraFacing = "front" | "back" | "external"

export type CameraMode = {
  width: number
  height: number
  fps: number
  format?: "mjpeg" | "yuyv" | "camera"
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

export type CameraSourceStatus =
  | "available"
  | "permission-required"
  | "connecting"
  | "live"
  | "reconnecting"
  | "stalled"
  | "disconnected"
  | "unsupported"

export type EyeObservation = {
  frameId: number
  timestampNs: number
  processingMs?: number
  width: number
  height: number
  pupil: {
    x: number
    y: number
    major: number
    minor: number
    angle: number
    confidence: number
  } | null
  candidate?: {
    x: number
    y: number
    major: number
    minor: number
    angle: number
    confidence: number
  } | null
  gazeFeature: { x: number; y: number } | null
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
      frameId: number
      timestampNs: number
      width: number
      height: number
      jpegBase64: string
    }
  | { type: "scene-observation"; observation: SceneObservation }
  | { type: "mjpeg-clients"; count: number }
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
  getCameraModes(sourceId: string): Promise<CameraMode[]>
  requestPermission(sourceId: string): Promise<boolean>
  openSource(role: CameraRole, source: CameraSource): Promise<void>
  startMjpegServer(): Promise<MjpegStreamInfo>
  stopMjpegServer(): Promise<void>
  copyToClipboard(value: string): Promise<void>
  canOpenPair(
    eye: CameraSource,
    scene: CameraSource,
  ): Promise<{ supported: boolean; reason?: string }>
  openPair(input: { eye: CameraSource; scene: CameraSource }): Promise<void>
  close(): Promise<void>
  captureSceneSnapshot(sessionId: string): Promise<string>
  startRecording(sessionId: string): Promise<{ sessionId: string; mimeType: string; startedAtMs?: number; startedAtNs?: number }>
  stopRecording(reason?: string): Promise<VideoArtifact[]>
  subscribe(listener: (event: CameraRuntimeEvent) => void): () => void
}

export type VideoArtifact = {
  role: CameraRole
  uri: string
  mimeType: string
  sizeBytes: number
  reason: string
}
