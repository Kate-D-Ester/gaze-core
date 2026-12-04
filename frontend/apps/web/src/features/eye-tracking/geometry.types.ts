import type { Ellipse, Point, Vector3 } from "./eye-tracking.types"

export type Ray3D = { origin: Vector3; direction: Vector3 }
/** Row-major rigid rotation and translation from an eye camera into the scene camera. */
export type RigidTransform3D = {
  rotation: [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  translation: Vector3
}
export type BinocularRays = { first: Ray3D; second: Ray3D }
export type BinocularIntersection = {
  point: Vector3
  separation: number
  angleDegrees: number
}

export type EyeRayLine = {
  point: Point
  direction: Point
}

export type EyeCenterFit = {
  center: Point
  inliers: Ellipse[]
  residual: number
}
