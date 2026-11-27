import type { Point } from "./eye-tracking.types"

export type MappingCoefficients = [number[], number[]]
export type AffineCoefficients = MappingCoefficients
export type MappingSample = { feature: Point; target: Point }
export type BinocularSample = MappingSample & { secondEye?: Point }
export type BinocularFitOptions = {
  fixedDistance?: boolean
  requireDepthVariation?: boolean
  extraSamples?: BinocularSample[]
  centerGroup?: string
}
export type BinocularReference = { first: Point; second: Point }
export type BinocularMapping = {
  secondEyeAlignment: AffineCoefficients
  coefficients: MappingCoefficients
  mean: number[]
  scale: number[]
  denominator?: Point
  reference?: BinocularReference
}
export type MappingPrediction = (feature: Point) => Point | null
export type MappingFitter = (
  samples: MappingSample[]
) => MappingPrediction | null
