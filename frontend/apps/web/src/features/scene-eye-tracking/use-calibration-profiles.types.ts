import type {
  SceneCalibrationProfile,
  SceneProfileRig,
  SceneProfileSetup,
} from "./calibration-profiles.types"
import type { SceneSession, SceneSessionSnapshot } from "./scene-session"
import type { ProfileControlsController } from "../tracking-calibration/use-calibration-profiles.types"

export type UseCalibrationProfilesOptions = {
  session: SceneSession
  state: SceneSessionSnapshot
  setup: SceneProfileSetup
  ready: boolean
  disabled: boolean
  onLoaded: (needsAccuracyCheck: boolean, rig?: SceneProfileRig) => void
  restoreRig?: (rig: SceneProfileRig) => Promise<void>
  captureRig?: () => Promise<SceneProfileRig | undefined>
}

export type CalibrationProfilesController = {
  profiles: SceneCalibrationProfile[]
  selectedId: string | null
  error: string
  message: string
  disabled: boolean
  canLoad: boolean
  canSave: boolean
  load: (id: string) => void
  save: (name: string, profileId?: string) => boolean | Promise<boolean>
  clearError?: () => void
  remove: () => void
  startup: ProfileControlsController
}
