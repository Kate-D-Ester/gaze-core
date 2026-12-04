import type { Point, RemoteCalibration } from "./remote-eye-tracking.types"

export type RemoteFeatureReading = {
  feature: number[]
  target: Point
  group: string
  quality: number
}

export type RemoteFeatureMapping = Pick<
  RemoteCalibration,
  "featureMean" | "featureScale" | "coefficients"
>

export type RemoteFeatureNormalization = Pick<
  RemoteFeatureMapping,
  "featureMean" | "featureScale"
>

export type RemoteFeatureFitOptions = {
  minimumFeatureScale?: readonly number[]
}
