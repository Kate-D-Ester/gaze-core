import type { Point } from "../remote-eye-tracking/remote-eye-tracking.types"
import type { CameraMode } from "../camera-mode.types"
import type { Pose } from "../bulb/motion.types"

export type DiveInput = {
  mode: CameraMode
  angles: Pose
  head: Pose
  gaze: Point | null
  timestamp: number
  playing: boolean
  round: number
}
export type FishTarget = { id: number; x: number; y: number; radius: number }
export type DiveStatus = { seconds: number; score: number; lost: boolean }
