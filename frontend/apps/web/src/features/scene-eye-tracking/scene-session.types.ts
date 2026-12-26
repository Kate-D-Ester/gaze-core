import type { MeasuredGazeModel, RigWearerValidation } from "./rig-wearer.types"
import type { Point } from "../eye-tracking/eye-tracking.types"
import type { CalibrationFitResult } from "./calibration"
import type {
  CalibrationHold,
  CalibrationMethod,
  CalibrationPair,
  CollectionResult,
  Collector,
  GazeMeasurement,
  SceneCalibration,
  ValidationResult,
} from "./scene.types"

export type FailedSceneCandidate = {
  calibration: SceneCalibration
  validation: ValidationResult | null
  offset: Point
  collection: CollectionResult
}

export type SceneSessionSnapshot = {
  measuredWearer?: MeasuredGazeModel | null
  depthSweep?: "ready" | "recording" | null
  depthSweepSamples?: number
  depthSweepReady?: boolean
  depthSweepFinishRequested?: boolean
  fixedDistance?: boolean
  binocular?: boolean
  distancePass?: "near" | "move-farther" | "far" | null
  failedCandidate?: FailedSceneCandidate | null
  method: CalibrationMethod
  calibration: SceneCalibration | null
  validation: ValidationResult | RigWearerValidation | null
  capture: Collector["mode"] | null
  collection: CollectionResult | null
  notice: string
  delayMs: number
  offset: Point
  measurement: GazeMeasurement | null
  trace: GazeMeasurement[]
  fitFailure:
    | (CalibrationFitResult & {
        holds: CalibrationHold[]
        sweep?: CalibrationPair[]
      })
    | null
  reusedCalibration?: boolean
}
export type SceneSessionOptions = {
  allowEarlyHandLock?: boolean
}

export type SceneCaptureOptions = {
  fixedDistance?: boolean
}
