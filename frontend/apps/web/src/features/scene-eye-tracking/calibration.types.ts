import type { Point, Vector3 } from "../eye-tracking/eye-tracking.types"
import type { CalibrationPair, SceneCalibration, SceneCameraReflections } from "./scene.types"

export type SceneCalibrationFitOptions = {
  fixedDistance?: boolean
  reflections?: SceneCameraReflections
}

export type EvidenceIssue = { hint: string; canPause: boolean }

export type CalibrationFitResult = {
  previewCalibration?: SceneCalibration
  calibration: SceneCalibration | null
  reason: string
  retryIndex: number | null
  rms: number | null
  maximum: number | null
  pointErrors: number[]
}

export type PairInspectionResult = {
  pair: CalibrationPair | null
  issue: EvidenceIssue | null
}

export type ValidationResidual = { delta: Point; weight: number }

export type BinocularSceneProjection = {
  position: Point
  point: Vector3
  separation: number
  vergenceDegrees: number
  eyeDistance: number
}
