import type {
  HeadCheckTarget,
  HeadCheckAxis,
  WebcamDrift,
} from "../features/remote-eye-tracking/head-motion-calibration.types"
import type {
  CenterCheckIssue,
  SessionAlignment,
} from "../features/tracking-calibration/session-alignment.types"
import type { ValidationReading } from "../features/tracking-calibration/validation-metrics.types"
import type {
  scoreFreeMotion,
  scoreGazeShifts,
} from "../features/remote-eye-tracking/head-motion-calibration"
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  RemoteObservation,
  WebcamHeadAngles,
  ViewportProjection,
  ValidationResult,
} from "../features/remote-eye-tracking/remote-eye-tracking.types"

export type CheckBiasAdjustment = {
  check: ValidationResult
  applied: Point
}

export type FreeMotionBenchmark = ReturnType<typeof scoreFreeMotion> & {
  turnGain: number | null
  presenceEpoch: number
  alignment: SessionAlignment | null
  offset: Point
  projection: ViewportProjection | null
  calibration: RemoteCalibration
}

export type MovementSummaryProps = { benchmark: FreeMotionBenchmark }
export type ShiftReport = ReturnType<typeof scoreGazeShifts> &
  Pick<
    FreeMotionBenchmark,
    "calibration" | "alignment" | "offset" | "projection"
  >
export type ShiftSummaryProps = { report: ShiftReport }

export type WebcamAccuracyReference = {
  model: RemoteCalibration
  presenceEpoch: number
  viewport: RemotePreviewDimensions
  samples: CalibrationSample[]
}
export type WebcamMovementCheck = {
  model: RemoteCalibration
  presenceEpoch: number
  report: {
    candidate: WebcamDrift | null
    axis: HeadCheckAxis
    targets: HeadCheckTarget[]
    viewport: RemotePreviewDimensions
    attempts: CalibrationSample[]
    phaseOrder: string[]
    offset: Point
    alignment: SessionAlignment | null
  }
}
export type WebcamRecenterAdjustment = {
  model: RemoteCalibration
  neutral: WebcamHeadAngles | null
  previousNeutral: WebcamHeadAngles | null
  before: Point | null
  after: Point
  fixation?: { point: Point; timestamp: number }
}
export type WebcamCenterIssue = {
  model: RemoteCalibration
  reason: CenterCheckIssue
  attempts: number
}

export type RemotePreviewDimensions = { width: number; height: number }
export type AreaRefinementEvidence = {
  viewport: RemotePreviewDimensions
  readings: ValidationReading[]
  attemptedReadings: ValidationReading[]
  reference: ValidationReading[]
  centerHold: ValidationReading[]
}

export type RemoteCaptureKind =
  | "calibrate"
  | "head"
  | "validate"
  | "check"
  | "repair"
  | "recenter"
  | "area"
  | "detailed"
  | "movement-check"
  | "free-motion"
  | "gaze-shifts"

export type LiveExperienceProps = {
  sample: RemoteObservation | null
  point: Point | null
  maxAge: number
  onClose: () => void
}

export type LiveExperience = {
  label: string
  View: React.ComponentType<LiveExperienceProps>
}
export type RemoteEyeTrackingPageProps = {
  experiences?: readonly LiveExperience[]
  controls?: (settings: React.ReactNode) => React.ReactNode
  cameraHelp?: (retry: () => void) => React.ReactNode
  permission?: React.ReactNode
}
