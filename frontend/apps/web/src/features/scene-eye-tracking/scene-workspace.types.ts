import type { EyeModel } from "../eye-tracking/eye-tracking.types"
import type { TrackerController } from "../eye-tracking/use-tracker.types"

export type SceneStatus = {
  connected: boolean
  calibrated: boolean
  deviceId?: string
  url?: string
  recording?: boolean
}

export type SceneWorkspaceProps = {
  tracker: TrackerController
  secondTracker?: TrackerController
  step: number
  onStepChange: (step: number) => void
  onStatus: (status: SceneStatus) => void
  eyeRevision: number
}

export type SceneSetupCache = {
  revision: number
  model: EyeModel | null
  key: string | null
  secondModel?: EyeModel | null
  secondKey?: string | null
}
