import type { Point } from "./remote-eye-tracking.types"
import type { MappingCoefficients } from "../eye-tracking/calibration-mapping.types"

export type IrFixationAlignment = {
  origin: Point
  scale: Point
  coefficients: MappingCoefficients
}

export type IrFixationAnchor = {
  target: Point
  points: Point[]
  feature: Point
  noise: Point
}
