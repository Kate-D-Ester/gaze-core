import type { TrackingFrame } from "../eye-tracking.types"

export type SpherePreviewProps = {
  eye?: string
  frame: TrackingFrame | null
}
