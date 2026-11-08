import type { RefObject } from "react"
import type {
  AdaptiveCalibrationResult,
  AdaptiveHeadCalibration,
} from "./adaptive-calibration.types"
import type { RemoteMode, RemoteObservation } from "./remote-eye-tracking.types"
import type { RemoteCalibrationOverlayProps } from "./calibration-overlay.types"
export type AdaptiveCalibrationOverlayProps = {
  mode: RemoteMode
  latest: RefObject<RemoteObservation | null>
  headMovement: boolean
  headCalibration?: AdaptiveHeadCalibration
  onTargetEvent?: RemoteCalibrationOverlayProps["onTargetEvent"]
  onComplete: (result: AdaptiveCalibrationResult) => void
  onCancel: () => void
}
