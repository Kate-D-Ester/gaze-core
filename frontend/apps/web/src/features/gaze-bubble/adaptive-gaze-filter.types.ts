import type { Point } from "../eye-tracking/eye-tracking.types"

export type GazeMotion = {
  head: number[]
  iris: Point
  binocular?: { difference: Point; rotation: number }
}
export type AdaptiveGazeSample = {
  point: Point
  timestamp: number
  motion?: GazeMotion
}
