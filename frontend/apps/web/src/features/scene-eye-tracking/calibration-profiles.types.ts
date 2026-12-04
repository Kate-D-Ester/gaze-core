import type { CameraTransform } from "../eye-tracking/camera-transform"
import type {
  EyeModel,
  FrameDimensions,
  Point,
  TrackerFormat,
} from "../eye-tracking/eye-tracking.types"
import type { SavedTrackerPreferences } from "../eye-tracking/tracker-preferences.types"
import type {
  CalibrationMethod,
  CameraOrientation,
  SceneCalibration,
} from "./scene.types"

export type SceneProfileSetup = {
  binocular?: boolean
  fingerprint?: string
  trackerFormat: TrackerFormat
  orientation: CameraOrientation
  rig?: SceneProfileRig
}

export type SceneProfileCamera = {
  sourceKey: string
  captureSize: FrameDimensions
  transform: CameraTransform
}

export type SceneProfileEye = SceneProfileCamera &
  SavedTrackerPreferences & {
    model: EyeModel
  }

export type SceneProfileRig = {
  eye: SceneProfileEye
  secondEye?: SceneProfileEye
  scene: SceneProfileCamera
  horizontalFov?: number
}

export type SceneProfileSource = {
  kind: string
  deviceId?: string
  url?: string
  captureSize?: FrameDimensions
}

export type SceneProfileCalibration = {
  calibration: SceneCalibration
  method: CalibrationMethod
  offset: Point
  delayMs: number
  setup?: SceneProfileSetup
  /** Save unfinished accuracy checks without promoting them to reusable estimates. */
  unverified?: boolean
}

export type SceneCalibrationProfile = SceneProfileCalibration & {
  id: string
  name: string
  updatedAt: string
  setup: SceneProfileSetup
}

export type SceneProfileLibrary = {
  version: 1
  selectedId: string | null
  profiles: SceneCalibrationProfile[]
}
