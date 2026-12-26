import type { Point, Vector3 } from "../eye-tracking/eye-tracking.types"
import type { BinocularRays, Ray3D } from "../eye-tracking/geometry.types"
import type { MeasuredRigProfile } from "./rig-profile"
import type { SceneProfileRig } from "./calibration-profiles.types"
import type { SceneSession } from "./scene-session"
import type { SceneCamera } from "./scene-camera"
import type { RigLens } from "./rig-vision.types"
import type { ValidationResult } from "./scene.types"
import type { fitEyeSweep } from "./rig-eye-distance"

export type WearerRig = Pick<MeasuredRigProfile, "id" | "poses" | "lenses">
export type PixelBearing = (x: number, y: number) => Vector3 | null
export type MeasuredEyeRay = Ray3D & { resolutionDegrees?: number }
export type SweepCache = {
  key?: string
  fit?: ReturnType<typeof fitEyeSweep>
}
export type PupilCone = {
  center: Vector3
  normal: Vector3
  major: Vector3
  sinTilt: number
}
export type MeasuredGazeModel = {
  rigId: string
  directionOnly?: true
  poses: WearerRig["poses"]
  sceneLens: RigLens
  /** Additive visual-minus-optical azimuth and elevation in the rig's scene axes. */
  offsetDegrees: { left: Point; right: Point }
}

export type WearerFrameStamp = {
  sceneId: number
  eyeIds: [number, number]
  sceneTimestamp: number
  eyeTimestamps: [number, number]
}

export type RigWearerSnapshot = WearerFrameStamp & {
  image: ImageData
  rays: BinocularRays
}
export type RigWearerSample = WearerFrameStamp & {
  directionOnly?: true
  target: Vector3
  sampledAt: number
  rays: BinocularRays
}

export type WearerFit = {
  model: MeasuredGazeModel
  firstTarget: Vector3
  lastFrame: WearerFrameStamp
}
export type RigWearerValidation = ValidationResult & {
  leftAngularRmsDegrees: number
  rightAngularRmsDegrees: number
  targetSeparationDegrees: number
  depthRelativeRms: number | null
}
export type HoldResult<T> =
  { ok: true; value: T } | { ok: false; reason: string }
export type RigWearerProps = {
  camera?: SceneCamera
  profile: MeasuredRigProfile
  readSample: () => RigWearerSnapshot | null
  onVerified: (
    model: MeasuredGazeModel,
    validation: RigWearerValidation
  ) => void
  onReset: () => void
  disabled?: boolean
}

export type ScreenCardProps = RigWearerProps & {
  camera: SceneCamera
  onClose: () => void
}

export type WearerDot = "wearer-first" | "wearer-second"
export type PreparedCardProps = { role: WearerDot }
export type CardEdit = { initialSize: number; squareMm: number }

export type SavedWearer = {
  name: string
  rig: MeasuredRigProfile
  setup: SceneProfileRig
  model: MeasuredGazeModel
}
export type WearerMemoryOptions = {
  cameraKey: string
  rig: MeasuredRigProfile | null
  session: SceneSession
  ready: boolean
  disabled: boolean
  onSelect: (profile: MeasuredRigProfile) => void
  onLive: () => void
  capture: () => Promise<SceneProfileRig | undefined>
  restore: (setup: SceneProfileRig) => Promise<void>
}
