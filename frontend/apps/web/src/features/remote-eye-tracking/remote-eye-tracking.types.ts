import type {
  RemoteHeadCorrection,
  WebcamDrift,
} from "./head-motion-calibration.types"
import type {
  ValidationAccuracy,
  ValidationTargetMetrics,
} from "../tracking-calibration/validation-metrics.types"
import type { RemoteTrackingVectors } from "./tracking-vectors.types"
import type { RgbIrisRefinement } from "./rgb-iris-refinement.types"
import type {
  RemoteMapping,
  RemoteMotionFit,
} from "./joint-motion-calibration.types"
import type {
  IrSphereModel,
  IrSphereObservation,
} from "./ir-face-features.types"
import type { WEBCAM_DIRECTION_VERSION } from "./rgb-model-version"

export const WEBCAM_POSITIONS = {
  unspecified: "Unspecified",
  "top-center": "Above the display, centered",
  "bottom-center": "Below the display, centered",
  "off-center": "Off-center or on a separate stand",
} as const
export const PHONE_CAMERA_POSITIONS = {
  unspecified: "Unspecified",
  "top-center": "Top edge",
  "bottom-center": "Bottom edge",
  "left-center": "Left edge",
  "right-center": "Right edge",
  "off-center": "Off-center",
} as const
export const WEBCAM_TILTS = {
  unspecified: "Unspecified",
  aligned: "Aligned with the display",
  down: "Tilted down",
  up: "Tilted up",
} as const
export type WebcamPlacement = {
  position: keyof typeof WEBCAM_POSITIONS | keyof typeof PHONE_CAMERA_POSITIONS
  tilt: keyof typeof WEBCAM_TILTS
}

export type RemoteMode = "mobile" | "webcam" | "ir"
export function isRgbMode(mode: unknown): mode is "webcam" | "mobile" {
  return mode === "webcam" || mode === "mobile"
}
export type Point = [number, number]
export type DesktopFrame = {
  left: number
  top: number
  width: number
  height: number
  ratio: number
  screenWidth: number
  screenHeight: number
}
export type ViewportProjection = {
  scale: Point
  shift: Point
  changed: boolean
}
export type Rect = { x: number; y: number; width: number; height: number }

/** Position and apparent scale are normalized image values, not metric camera coordinates. */
export type HeadPose = {
  kind: "face" | "eye-reference"
  yaw: number | null
  pitch: number | null
  roll: number | null
  x: number
  y: number
  scale: number
}
export type WebcamHeadAngles = Record<"yaw" | "pitch" | "roll", number>
export type RemoteProcessingTiming = {
  inputFps?: number
  waitMs?: number
  captureMs?: number
  endToEndMs?: number
  landmarksMs?: number
  readbackMs?: number
  eyePatchMs?: number
  geometryMs?: number
  appearanceMs?: number
  irisRefinementMs?: number
  readbackPixels?: number
}
export type RemoteObservation = {
  /** Local metadata on a backend prediction. Excluded from camera measurements. */
  serviceStabilized?: boolean
  /** Backend support for quarter corrections at this pose. */
  serviceAreaWeight?: number
  /** Recorded frames are for inspection and have no synchronized screen labels. */
  source?: "camera" | "video"
  timestamp: number
  width: number
  height: number
  featureVersion?: string
  feature: number[] | null
  quality: number
  reason: string | null
  eyes: {
    center: Point
    radius: number
    reticleRadius?: number
    apertureRatio?: number
  }[]
  /** Measured IR eye crops and reflections for setup feedback. */
  eyeRegions?: Rect[]
  glints?: Point[]
  faceBox: Rect | null
  pose: HeadPose | null
  basePoint: Point | null
  baseModelVersion?: string
  /** Model-relative gaze slopes for screen fitting. These are not metric rays. */
  webcamDirection?: Point
  singleRgbEye?: "leftEye" | "rightEye"
  lidAdjustment?: {
    weight: number
    rawAppearanceX?: number
    rawDirectionX?: number
    rawAppearanceY: number
    rawDirectionY?: number
  }
  webcamDirectionError?: string
  appearanceEmbedding?: number[]
  appearanceVersion?: string
  irisRefinement?: RgbIrisRefinement
  /** Measured pupil/canthus displacement in image axes, normalized by eye width. */
  cameraOcularOffsets?: number[]
  binocularGeometry?: IrSphereObservation
  /** Native detector evidence before a current-image-supported IR correction. */
  irPupilRefinement?: {
    rawCenters: [Point | null, Point | null]
    corrected: [boolean, boolean]
    strongEvidence: [boolean, boolean]
    polarity: ["dark" | "bright" | null, "dark" | "bright" | null]
  }
  method: string
  processingMs: number
  timing?: RemoteProcessingTiming
  vectors?: RemoteTrackingVectors
}
export type RemoteSettings = {
  roi: Rect
  threshold: number
  irRollCompensation?: boolean
}
export interface RemoteProcessor {
  process(
    frame: ImageBitmap,
    timestamp: number,
    settings: RemoteSettings
  ): Promise<RemoteObservation>
  dispose(): void
}
export type RemoteRequest =
  | { type: "init"; mode: RemoteMode; preferCpu?: boolean }
  | {
      type: "frame"
      frame: ImageBitmap
      timestamp: number
      /** Recording time in milliseconds, independent of playback speed and wall time. */
      mediaTimestamp?: number
      settings: RemoteSettings
    }
export type RemoteResponse =
  | { type: "ready"; method: string }
  | { type: "result"; observation: RemoteObservation }
  | { type: "error"; message: string; fatal: boolean }
export type CalibrationSample = {
  observation: RemoteObservation
  target: Point
  targetId: number
}
export type WebcamPredictionFrame = {
  observation: RemoteObservation
  point: Point
}
export type PersonalizedInputKind =
  | "appearance"
  | "appearance-refined"
  | "binocular"
  | "binocular-camera"
  | "binocular-perspective"
export type WebcamReadout = RemoteMapping & {
  /** A constrained fit used when the coupled horizontal/vertical fit fails. */
  axis?: "horizontal" | "vertical" | "both"
}
export type WebcamFixation = {
  target: Point
  /** Median of the calibrated iris horizontal and gaze-direction vertical coordinates. */
  cue: Point
  /** Median of the existing combined estimate on the same frames. */
  baseline: Point
  radius: number
  spread: number
}
export type RemoteCalibration = {
  webcamDrift?: WebcamDrift
  webcamTurnGain?: number
  sphereModel?: IrSphereModel
  inputKind?: "base-point" | PersonalizedInputKind
  representationVersion?: string
  spatialBasis?: "affine" | "quadratic"
  headCorrection?: RemoteHeadCorrection
  motionFit?: RemoteMotionFit
  webcamGeometry?: WebcamReadout & { version: "webcam-geometry-v1" }
  webcamPitch?: [intercept: number, slope: number]
  webcamSingleEye?: Partial<
    Record<
      "leftEye" | "rightEye",
      WebcamReadout & { version: "webcam-geometry-v1" }
    >
  >
  webcamFixations?: WebcamFixation[]
  webcamDirection?: WebcamReadout & { version: typeof WEBCAM_DIRECTION_VERSION }
  baseModelVersion?: string
  featureVersion?: string
  mode: RemoteMode
  featureMean: number[]
  featureScale: number[]
  coefficients: [number[], number[]]
  regularization: number
  crossValidationError: number
  poseKind: HeadPose["kind"]
  poseSamples: number[][]
  poseBounds: { min: number[]; max: number[] }
  targetCount: number
  sampleCount: number
}
export type RemotePoseSupport = Pick<
  RemoteCalibration,
  "poseSamples" | "poseBounds"
>
export type RemotePoseSupportScope = "calibration" | "validation"
export type ValidationResult = {
  displayed?: ValidationAccuracy | null
  meanPixels: number
  rmsPixels: number
  p95Pixels: number
  jitterPixels: number
  targetCount: number
  sampleCount: number
  attemptedTargetCount?: number
  targets?: ValidationTargetMetrics[]
  attemptedCount?: number
  validFraction?: number
  rejections?: Record<string, number>
}
