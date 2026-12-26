import type { RigidTransform3D } from "../eye-tracking/geometry.types"
import type { RigLens, RigRole } from "./rig-vision"

export type RigCameraModes = Record<
  RigRole,
  {
    captureWidth: number
    captureHeight: number
    width: number
    height: number
    rotation: number
    mirrorX: boolean
    mirrorY: boolean
  }
>

export type MeasuredRigProfile = {
  version: 1
  id: string
  name: string
  mounts: { left: string; right: string }
  cameraKey: string
  cameraModes?: RigCameraModes
  lenses: Record<RigRole, RigLens>
  poses: { left: RigidTransform3D; right: RigidTransform3D }
  /** Withheld lens reprojection errors and common alignment reprojection error in pixels. */
  quality: Record<RigRole | "alignment", number>
}
