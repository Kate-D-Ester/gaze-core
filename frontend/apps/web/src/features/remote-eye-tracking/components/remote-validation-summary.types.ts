import type {
  AreaCheckComparison,
  AreaCorrections,
  AreaRefinementAttempt,
  RefinementScope,
} from "../../tracking-calibration/session-alignment.types"
import type { ValidationAssessment } from "../../tracking-calibration/validation-assessment.types"
import type { ValidationResult } from "../remote-eye-tracking.types"
export type AccuracyMapProps = {
  validation: ValidationResult
  width: number
  height: number
  previous: boolean
}
export type RemoteValidationSummaryProps = {
  validation: ValidationResult | null
  adjustedSinceValidation: boolean
  previousTrackingSession?: boolean
  outsideCheckedPose?: boolean
  webcam?: boolean
  assessment: ValidationAssessment
}

export type AreaAccuracyProps = {
  areas?: AreaCorrections
  lastAttempt?: AreaRefinementAttempt
  repeatedCenterIssue?: boolean
  comparison?: AreaCheckComparison | null
  validation: ValidationResult | null
  expectedDots: number
  stale: boolean
  disabled: boolean
  restoreFiveDots?: () => void
  refine: (area: RefinementScope) => void
}
