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
