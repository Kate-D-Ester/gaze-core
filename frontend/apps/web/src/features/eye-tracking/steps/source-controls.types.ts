import type { CameraSourceRole } from "../use-camera-source-preferences.types"
import type { ExcludedDeviceIds, TrackerController } from "../use-tracker.types"

export type SourceControlsProps = {
  excludedDeviceId?: ExcludedDeviceIds
  excludedUrls?: readonly string[]
  label?: string
  disabled?: boolean
  devices?: MediaDeviceInfo[]
  tracker: TrackerController
  role?: CameraSourceRole
  resetSource: () => void
}
