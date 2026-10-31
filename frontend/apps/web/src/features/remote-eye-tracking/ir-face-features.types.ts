import type { Point } from "./remote-eye-tracking.types"

import type { RgbFaceGeometry } from "./rgb-features"
import type { Intrinsics, Vector3 } from "../eye-tracking/eye-tracking.types"

/** MediaPipe camera axes: X right, Y up, camera looks along negative Z.
 * Lengths use its canonical face units, not measured personal centimetres. */
export type IrRigidFrame = {
  rotation: number[][]
  translation: Vector3
  intrinsics: Intrinsics
}

export type IrPupilMeasurement = { center: Point; confidence: number }

export type IrSphereModel = {
  version: "ir-rigid-spheres-v2"
  /** One fixed head-local midpoint and baseline define BOTH eye centers. */
  center: Vector3
  separation: number
  radii: Point
  /** Per-eye visual-to-optical [yaw, pitch] rotations in head coordinates. */
  visualOffsets: [Point, Point]
  screenCenter: Vector3
  screenRotation: Vector3
  screenWidth: number
  screenAspect: number
}

export type IrSpherePrediction = {
  point: Point
  /** Model projections; never substituted for measured pupil evidence. */
  predictedPupils: [Point, Point]
  eyesUsed: number
  /** Equivalent pixels at a 720p / 63-degree virtual camera, independent of input size. */
  reprojectionError: number
}

export type IrSphereProjection = {
  center: Point
  outline: Point[]
}

export type IrSphereSample = {
  frame: IrRigidFrame
  pupils: [IrPupilMeasurement, IrPupilMeasurement]
  target: Point
}

/** Calibration diagnostics are session evidence, never a persisted gaze model. */
export type IrSphereCalibrationDiagnostic = {
  status:
    | "accepted"
    | "invalid-input"
    | "insufficient-motion"
    | "insufficient-targets"
    | "unobservable-geometry"
    | "parameter-limit"
    | "pupil-mismatch"
    | "spatial-validation"
    | "motion-validation"
    | "no-motion-improvement"
    | "capture-unusable"
    | "head-reference-unavailable"
  stage?: "spatial-fold" | "motion-fold" | "final-fit"
  pitchSpan?: number
  yawSpan?: number
  rank?: number
  parameterCount?: number
  boundParameters?: string[]
  /** Equivalent 720p virtual-camera pixels, matching the runtime error gate. */
  spatialPupilRms?: number
  motionPupilRms?: number
  /** Screen errors use normalized viewport coordinates. */
  spatialScreenRms?: number
  motionScreenRms?: number
}

export type IrSphereObservation = {
  version: "ir-rigid-head-v2"
  headConfidence: number
  frame: IrRigidFrame
  /** Anatomical order: wearer's right eye, then left; missing stays null. */
  pupils: [IrPupilMeasurement | null, IrPupilMeasurement | null]
}

export type IrEyeSearchBounds = {
  center: Point
  centerRadius: number
  maxRadius: number
}

export type IrFaceFeatureResult = {
  feature: number[]
  featureVersion?: string
  pose: RgbFaceGeometry["pose"]
  basePoint: Point
  cameraOcularOffsets: number[]
}

export type IrFeatureStrategy = "legacy" | "camera-axes-v2"
