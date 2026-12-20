import type { RemoteCalibration } from "../remote-eye-tracking.types"
import type {
  HeadCheckAxis,
  HeadCheckTarget,
} from "../head-motion-calibration.types"

export type HeadMovementCheckControlsProps = {
  applyCorrection?: () => void
  removeCorrection?: () => void
  axis: HeadCheckAxis
  changeAxis: (axis: HeadCheckAxis) => void
  start: () => void
  disabled: boolean
  result: { axis: HeadCheckAxis; targets: HeadCheckTarget[] } | null
}
export type CalibratedHeadRangeProps = { calibration: RemoteCalibration }
