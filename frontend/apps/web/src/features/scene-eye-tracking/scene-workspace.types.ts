import type { EyeModel } from "../eye-tracking/eye-tracking.types"
import type { TrackerController } from "../eye-tracking/use-tracker.types"
import type { BinocularSceneGeometry } from "./scene.types"

export type SceneStatus = {
  connected: boolean
  calibrated: boolean
  measuredRig?: boolean
  measuredEyesReady?: boolean
  deviceId?: string
  url?: string
  recording?: boolean
  eyeGeometry?: BinocularSceneGeometry
}

export type SceneWorkspaceProps = {
  tracker: TrackerController
  secondTracker?: TrackerController
  step: number
  onStepChange: (step: number) => void
  onStatus: (status: SceneStatus) => void
  eyeRevision: number
  startupProfiles?: HTMLDivElement | null
  sceneActions?: HTMLDivElement | null
  onEnableRigCameras?: () => void
  onFitWearer?: () => void
  availableSecondTracker?: TrackerController
  onRestoreCameraCount?: (binocular: boolean) => void
}

export type SceneSetupCache = {
  revision: number
  model: EyeModel | null
  key: string | null
  secondModel?: EyeModel | null
  secondKey?: string | null
}
