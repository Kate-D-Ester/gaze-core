import type { RigRole } from "../scene-eye-tracking/rig-vision.types"
import type { SceneClient } from "./scene-client"
import type { SceneMode, SceneRig } from "./scene.types"

export type CardSnapshot = { time: number; jpeg: string }
export type RigCaptureProps = {
  client: SceneClient
  mode: SceneMode
  capture: (roles: RigRole[]) => Partial<Record<RigRole, CardSnapshot>>
  onCreated: (rig: SceneRig) => void
  onCancel: () => void
}
