import type { Point } from "../eye-tracking/eye-tracking.types"
import type { AdaptiveGazeSample } from "./adaptive-gaze-filter.types"

// The same motion payload travels through the desktop bridge and web overlay.
export type GazeBubbleSample = Omit<AdaptiveGazeSample, "motion"> & {
  motion?: AdaptiveGazeSample["motion"] | { stabilized: true }
}
export type GazeBubbleProfile =
  "remote-adaptive" | "remote-stable" | "remote-webcam"
export type GazeBubbleOptions = {
  width: number
  height: number
  /** Existing validation metric in CSS pixels, not a probability bound. */
  errorRadiusPx: number | null
  verified: boolean
  /** False for scene-camera images: a fixed pixel is not a fixed world object. */
  stabilize: boolean
  /** Remote filters use source cadence and preserve raw measurements. */
  profile?: GazeBubbleProfile
  maxAgeMs?: number
}
export type GazeBubbleState = {
  serviceStabilized?: boolean
  center: Point
  rawPoint: Point
  radiusPx: number
  errorRadiusPx: number | null
  limited: boolean
  verified: boolean
  /** Raw or filtered estimate lies outside the view; coordinates remain unchanged. */
  outside: boolean
  motion: "stable" | "moving"
}
export type GazeEdgeIndicator = { left: number; top: number; angle: number }
export type GazeCursorPlacement = { point: Point; edge: boolean }
export type GazeImageSize = { width: number; height: number }
export type GazeView = GazeImageSize & {
  left: number
  top: number
  scale: number
}
export type PixelSample = AdaptiveGazeSample
