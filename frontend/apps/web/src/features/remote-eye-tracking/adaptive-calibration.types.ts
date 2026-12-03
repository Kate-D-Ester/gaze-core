import type { BasePointFitIssue } from "./base-point-calibration.types"
import type { CaptureViewport } from "./calibration-overlay.types"
import type { IrSphereCalibrationDiagnostic } from "./ir-face-features.types"
import type { CalibrationComparisonScore } from "./calibration-comparison.types"
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  RemoteMode,
} from "./remote-eye-tracking.types"

export type HeadCaptureInterval = { first: number; last: number }

export type AdaptiveCalibrationFailure = {
  fitIssue: BasePointFitIssue
  targets: Point[]
  faceClipped?: boolean
}
export type AdaptiveCalibrationResult = {
  model: RemoteCalibration
  samples: CalibrationSample[]
  headSamples: CalibrationSample[]
  // A training result is never evidence of independent accuracy.
  validation: null
  accuracyVerified: false
  viewport: CaptureViewport
  headMovementLearned: boolean
  headCorrectionUpdated: boolean
  sphereDiagnostic: IrSphereCalibrationDiagnostic | null
  /** Calibration selection evidence; never an independent accuracy check. */
  refinement?: {
    samples: CalibrationSample[]
    accepted: boolean
    baselineScore: CalibrationComparisonScore | null
    candidateScore: CalibrationComparisonScore | null
  }
}
export type AdaptiveHeadCalibration = {
  model: RemoteCalibration
  samples: CalibrationSample[]
  viewport: CaptureViewport
}
export type AdaptiveCalibrationState = {
  mode: RemoteMode
  headMovement: boolean
  quickWebcam?: boolean
  phase: "personal" | "head" | "refinement" | "complete" | "failed"
  refineAfterHead?: boolean
  refinementSamples?: CalibrationSample[]
  refinementHeadCapture?: {
    samples: CalibrationSample[]
    sphereDiagnostic: IrSphereCalibrationDiagnostic | null
  }
  training: CalibrationSample[]
  setupTargets: Point[]
  candidate: RemoteCalibration | null
  failure: AdaptiveCalibrationFailure | null
  result: AdaptiveCalibrationResult | null
}
