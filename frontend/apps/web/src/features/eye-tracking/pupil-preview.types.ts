import type { Ellipse } from "./eye-tracking.types"

export type PupilPreviewSample = {
  measured: Ellipse
  displayed: Ellipse
  timestamp: number
}
