import type { RgbFaceGeometry, RgbPhysicalModel } from "./rgb-features.types"
import type { Point } from "./remote-eye-tracking.types"

export type RgbLidReference = {
  pose: RgbFaceGeometry["pose"]
  offsets: RgbFaceGeometry["irisOffsets"]
  aperture: Point
  point: Point
  direction: Point | null
  width: number
  height: number
}

export type RgbGeometryHistory = {
  model: RgbPhysicalModel
  width: number
  height: number
  timestamp: number
}

export type RgbGeometryFrame = {
  width: number
  height: number
  timestamp: number
  reason: string | null
}
