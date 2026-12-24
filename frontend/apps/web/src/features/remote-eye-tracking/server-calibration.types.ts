import type {
  HeadCheckAxis,
  HeadCheckTarget,
  WebcamDrift,
} from "./head-motion-calibration.types"
import type { CaptureViewport } from "./calibration-overlay.types"
export type MovementResult<T> = T extends HeadCheckAxis
  ? {
      axis: T
      targets: HeadCheckTarget[]
      viewport: CaptureViewport
      candidate: WebcamDrift | null
    }
  : number | null
