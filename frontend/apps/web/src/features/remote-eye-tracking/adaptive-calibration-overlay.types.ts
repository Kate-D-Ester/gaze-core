import type { RefObject } from "react"
import type {
  AdaptiveCalibrationResult,
  AdaptiveCalibrationState,
  AdaptiveHeadCalibration,
} from "./adaptive-calibration.types"
import type {
  CaptureViewport,
  RemoteCalibrationOverlayProps,
} from "./calibration-overlay.types"
import type {
  CalibrationSample,
  RemoteMode,
  RemoteObservation,
} from "./remote-eye-tracking.types"
export type CalibrationRequest = {
  state: AdaptiveCalibrationState
  samples: CalibrationSample[]
  viewport: CaptureViewport
  attempts: CalibrationSample[]
}
export type CalibrationFitProps = {
  request: CalibrationRequest
  onFinish: (state: AdaptiveCalibrationState) => void
  onCancel: () => void
}
export type AdaptiveCalibrationOverlayProps = {
  mode: RemoteMode
  latest: RefObject<RemoteObservation | null>
  headMovement: boolean
  quickWebcam?: boolean
  faceClipped?: boolean | null
  headCalibration?: AdaptiveHeadCalibration
  onTargetEvent?: RemoteCalibrationOverlayProps["onTargetEvent"]
  onComplete: (result: AdaptiveCalibrationResult) => void
  onCancel: () => void
}
