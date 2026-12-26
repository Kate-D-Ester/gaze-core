import type { Vector3 } from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"
import {
  dot,
  normalize,
} from "../../../frontend/apps/web/src/features/eye-tracking/geometry"
import type { Ray3D } from "../../../frontend/apps/web/src/features/eye-tracking/geometry.types"
import {
  cross,
  sub,
} from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision-geometry"

const DEG = 180 / Math.PI
export const MIN_DEPTH_MM = 80
export const MAX_DEPTH_MM = 10000
export const MAX_RELATIVE_DEPTH_ERROR = 0.2

// atan2 retains precision even at very small validation errors.
export function angle(a: Vector3, b: Vector3) {
  return DEG * Math.atan2(Math.hypot(...cross(a, b)), dot(a, b))
}

export function vergence(target: Vector3, left: Ray3D, right: Ray3D) {
  return angle(sub(target, left.origin), sub(target, right.origin))
}

function inPlane(ray: Ray3D, normal: Vector3) {
  const error = dot(ray.direction, normal)
  return normalize(
    ray.direction.map((v, i) => v - error * normal[i]) as Vector3
  )
}

// Minimize the larger angular correction by putting both rays in a common
// plane through the eye centers (Lee & Civera, ICCV 2019, L-infinity).
// A vertical discrepancy would otherwise shorten the distance at long range.
export function triangulate(left: Ray3D, right: Ray3D) {
  const baseline = sub(right.origin, left.origin)
  const sum = left.direction.map((v, i) => v + right.direction[i]) as Vector3
  const normal = normalize(cross(baseline, sum))
  if (!normal || dot(left.direction, right.direction) <= 0) return null
  const first = inPlane(left, normal)
  const second = inPlane(right, normal)
  if (!first || !second || dot(first, second) <= 0) return null
  // In this plane the two corrected rays meet exactly. Solve the signed
  // forward distances with cross products to avoid 1 - cos² cancellation
  // as they become parallel. A shallow crossing can still give a bearing.
  const axis = cross(first, second)
  const denominator = dot(axis, axis)
  if (denominator < 1e-12) return null
  const alongLeft = dot(cross(baseline, second), axis) / denominator
  const alongRight = dot(cross(baseline, first), axis) / denominator
  if (alongLeft <= 0 || alongRight <= 0) return null
  const point = left.origin.map((v, i) => v + alongLeft * first[i]) as Vector3
  const angleDegrees = angle(first, second)
  const z = point[2]
  // A far target may land just beyond the depth range due to sensor
  // resolution. Preserve the bearing. Never clamp a real overestimate to
  // the maximum, even while validating a target on the boundary.
  if (!Number.isFinite(z) || z < MIN_DEPTH_MM - 1e-6) return null
  if (z < MIN_DEPTH_MM) point[2] = MIN_DEPTH_MM
  if (z > MAX_DEPTH_MM && z - MAX_DEPTH_MM < 1e-6) point[2] = MAX_DEPTH_MM
  const a = sub(point, left.origin)
  const b = sub(point, right.origin)
  const miss =
    Math.hypot(...cross(a, left.direction)) +
    Math.hypot(...cross(b, right.direction))
  if (miss > Math.min(25, 0.025 * Math.hypot(...point))) return null
  return {
    point,
    angleDegrees,
    mismatchDegrees: angle(a, left.direction) + angle(b, right.direction),
  }
}

// First-order stereo sensitivity. The same angular error consumes a much
// larger fraction of the disparity at long range. This is an empirical
// warning from the independent check and the current pair, not a guarantee.
export function resolvesDepth(
  hit: NonNullable<ReturnType<typeof triangulate>>,
  checkErrorDegrees: number
) {
  if (hit.angleDegrees < 0.25 || hit.point[2] > MAX_DEPTH_MM) return false
  const error = Math.max(checkErrorDegrees, hit.mismatchDegrees)
  return (
    error / DEG <= MAX_RELATIVE_DEPTH_ERROR * Math.sin(hit.angleDegrees / DEG)
  )
}
