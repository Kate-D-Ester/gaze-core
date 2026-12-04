import type { IrEyeTrack } from "./ir-eye-tracker"
import type { Ellipse } from "../eye-tracking/eye-tracking.types"

import type { Point } from "./remote-eye-tracking.types"

export type IrEyeCoordinates = { origin: Point; scale: number; angle: number }

export type IrEyeBackgroundCandidate = {
  backgroundFraction: number
  track: IrEyeTrack
}

export type IrEyeAcquisitionCandidate = {
  pupil: Ellipse
  timestamp: number
  coordinateSpace: string
}

export type IrPupilSizeEvidence = {
  radius: number
  timestamp: number
  coordinateSpace: string
}

export type IrPupilRefinementEye = {
  center: Point
  radius: number
  strongEvidence: boolean
  polarity?: "dark" | "bright"
  origin: Point
  span: number
  angle: number
}

export type IrPupilRefinementPatch = {
  gray: Uint8Array
  width: number
  height: number
  x: number
  y: number
  scaleX: number
  scaleY: number
}

export type RefinementHistory = {
  local: Point
  normalizedRadius: number
  signature: number[]
}

export type RefinementFrame = {
  timestamp: number
  eyes: [RefinementHistory, RefinementHistory]
}
