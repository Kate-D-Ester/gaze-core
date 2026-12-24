import type { RemoteCalibration } from "./remote-eye-tracking.types"

export function hasRemoteHeadCompensation(
  model: RemoteCalibration | null | undefined
): boolean {
  return Boolean(
    model?.sphereModel ||
    model?.motionFit ||
    model?.headCorrection ||
    model?.webcamGeometry ||
    model?.webcamDirection
  )
}
