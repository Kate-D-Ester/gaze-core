import type {
  AffineCoefficients,
  BinocularMapping,
} from "./calibration-mapping.types"
import type { QuadraticMapping } from "./calibration-polynomial.types"
import type { Point } from "./eye-tracking.types"
import type { BinocularRays } from "./geometry.types"
import type { HeadCompensation } from "./head-tracking/head-calibration.types"
import type { HeadPose } from "./head-tracking/head-pose.types"

export type GazeOrientation = { horizontal: 1 | -1; vertical: 1 | -1 }
export type CalibrationHeadMeasurement = { feature: Point; pose: HeadPose }
export type CalibrationEyeMeasurement = {
  feature: Point
  secondEye?: Point
  timestamp: number
  headPose?: HeadPose
}
export type BinocularReading = {
  id: number
  timestamp: number
  feature: Point
  secondEye: Point
  confidence: number
  rays?: BinocularRays
}
export type CalibrationSample = {
  feature: Point
  secondEye?: Point
  target: Point
  headPose?: HeadPose
  /** Paired observations let projection happen before averaging, even while the head moves. */
  headMeasurements?: CalibrationHeadMeasurement[]
  /** Individual readings are retained for honest post-fit validation, never profile storage. */
  measurements?: CalibrationEyeMeasurement[]
}
export type Calibration = {
  coefficients: AffineCoefficients
  binocular?: BinocularMapping
  validationError: number
  /** Selected only when withheld target holds support a nonlinear eye-only map. */
  quadraticMapping?: QuadraticMapping
  headCompensation?: HeadCompensation
}
