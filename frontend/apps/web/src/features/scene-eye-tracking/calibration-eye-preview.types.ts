import type { TrackerController } from "../eye-tracking/use-tracker.types"

import type { sceneEyeEvidence } from "./eye-evidence"

export type CalibrationEyePreviewProps = {
  compact?: boolean
  label?: string
  tracker: TrackerController
  evidence: ReturnType<typeof sceneEyeEvidence>
}
