import type { Point } from "../remote-eye-tracking.types"
import type { RemoteTrackingVectors } from "../tracking-vectors.types"
import type { IrSphereProjection } from "../ir-face-features.types"

export type RemoteSphereOverlayProps = {
  spheres: [IrSphereProjection, IrSphereProjection]
}

export type RemoteVectorOverlayProps = {
  vectors: RemoteTrackingVectors
  faceWidth: number
}

export type VectorArrowProps = {
  origin: Point
  delta: Point
  color: string
  label: string
}
