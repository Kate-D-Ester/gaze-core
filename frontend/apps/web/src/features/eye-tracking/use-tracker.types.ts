import type { Dispatch, MutableRefObject, SetStateAction } from "react"
import type { CameraTransform } from "./camera-transform"
import type {
  FrameDimensions,
  FrameSettings,
  EyeModel,
  Point,
  TrackingFrame,
} from "./eye-tracking.types"
import type {
  NetworkCamera,
  NetworkCameraFrame,
  NetworkConnectionState,
} from "./network-camera"
import type { SavedTrackerPreferences } from "./tracker-preferences.types"

export type TrackerSource = {
  kind: "camera" | "network" | "video" | "sample"
  name: string
  deviceId?: string
  url?: string
  key?: string
  captureSize?: FrameDimensions
}
export type ExcludedDeviceIds = string | readonly string[]

export type SavedEyeSetup = SavedTrackerPreferences & {
  model: EyeModel
  transform: CameraTransform
  captureSize: FrameDimensions
}

export type TrackerRuntimeState = {
  settings: FrameSettings
  restoredModel?: EyeModel
  source: TrackerSource | null
  video: HTMLVideoElement | null
  network: NetworkCamera | null
  networkFrame: NetworkCameraFrame | null
  lastNetworkSequence: number
  networkInterruptedAt: number
  transform: CameraTransform
  inputDimensions: FrameDimensions
  stream: MediaStream | null
  url: string
  generation: number
  sourceEpoch: number
  sequence: number
  inflight: boolean
  inflightGeneration: number
  worker: Worker | null
  ready: boolean
  previewMasksEnabled: boolean
  sampleTarget: Point | null
  blink: boolean
  lastVideoTime: number
}

export type TrackerRuntime = {
  control: MutableRefObject<TrackerRuntimeState>
  latest: MutableRefObject<TrackingFrame | null>
}

export type TrackerController = {
  transform: CameraTransform
  setTransform: (value: CameraTransform) => void
  connection: NetworkConnectionState
  reconnectAttempt: number
  dimensions: FrameDimensions
  settings: FrameSettings
  configure: (next: Partial<FrameSettings>, invalidate?: boolean) => void
  restoreEyeSetup: (setup: SavedEyeSetup) => boolean
  getSource: () => TrackerSource | null
  frame: TrackingFrame | null
  latest: MutableRefObject<TrackingFrame | null>
  source: TrackerSource | null
  cameraTrack?: MediaStreamTrack | null
  sourceCanvas: MutableRefObject<HTMLCanvasElement | null>
  busy: boolean
  error: string
  setError: Dispatch<SetStateAction<string>>
  engineReady: boolean
  devices: MediaDeviceInfo[]
  startCamera: (
    deviceId: string,
    excludedDeviceId?: ExcludedDeviceIds,
    captureSize?: FrameDimensions
  ) => Promise<void>
  startNetworkStream: (input: string) => Promise<void>
  startVideo: (file: File) => Promise<void>
  startSample: () => void
  stop: () => void
  setSampleTarget: (point: Point | null) => void
  setPreviewMasksEnabled: (enabled: boolean) => void
  setBlink: (value: boolean) => void
}
