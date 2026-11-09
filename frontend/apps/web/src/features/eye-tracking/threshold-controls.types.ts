import type { FrameSettings } from "./eye-tracking.types"
import type { TrackerController } from "./use-tracker.types"

export type ThresholdControlsProps = {
  compact?: boolean
  tracker: TrackerController
  update: (next: Partial<FrameSettings>) => void
}
