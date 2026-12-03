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
  RemoteCalibration,
  RemoteMode,
  RemoteObservation,
} from "./remote-eye-tracking.types"
export type HeadFitRequest = {
  type: "fit-head"
  state: AdaptiveCalibrationState
  samples: CalibrationSample[]
  viewport: CaptureViewport
  attempts: CalibrationSample[]
}
export type HeadFitResponse =
  | {
      type: "head-fit-result"
      result: Omit<
        AdaptiveCalibrationResult,
        "samples" | "headSamples" | "model"
      > & { model: RemoteCalibration | null }
    }
  | { type: "head-fit-error" }
export type HeadFitOverlayProps = {
  request: HeadFitRequest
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
