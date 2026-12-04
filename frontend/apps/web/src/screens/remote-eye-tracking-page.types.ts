import type {
  HeadCheckTarget,
  HeadCheckAxis,
} from "../features/remote-eye-tracking/head-motion-calibration.types"
import type { SessionAlignment } from "../features/tracking-calibration/session-alignment.types"
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  WebcamHeadAngles,
} from "../features/remote-eye-tracking/remote-eye-tracking.types"

export type WebcamMovementCheck = {
  model: RemoteCalibration
  report: {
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
}

export type RemotePreviewDimensions = { width: number; height: number }

export type RemoteCaptureKind =
  | "calibrate"
  | "head"
  | "validate"
  | "check"
  | "repair"
  | "recenter"
  | "movement-check"
