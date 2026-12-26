import type { Ellipse, Vector3 } from "../eye-tracking/eye-tracking.types"
import { dot } from "../eye-tracking/geometry"
import { cross, sub } from "./rig-vision-geometry"

/** Approximate a circular pupil in its local angular image plane. The perpendicular
 * distance from the eye center to the pupil bearing is both D sin(beta) and
 * R sin(tilt), where beta separates the center and pupil bearings. */
export function sweepEyeDistance(
  samples: Ellipse[] | undefined,
  axis: Vector3,
  radiusMm: number,
  bearing: (x: number, y: number) => Vector3 | null
): number | null {
  if (!Array.isArray(samples) || samples.length > 12) {
    return null
  }
  const estimates: number[] = []
  for (const e of samples) {
    if (
      !e ||
      !Array.isArray(e.center) ||
      e.center.length !== 2 ||
      ![...e.center, e.major, e.minor, e.angle, e.confidence].every(
        Number.isFinite
      ) ||
      e.major <= 0 ||
      e.minor <= 0 ||
      e.confidence < 0.85
    ) {
      continue
    }
    const [x, y] = e.center
    const center = bearing(x, y)
    if (!center) {
      continue
    }
    const sinBeta = Math.hypot(...cross(axis, center))
    if (sinBeta < 0.035) {
      continue
    }
    const c = Math.cos(e.angle)
    const s = Math.sin(e.angle)
    const chord = (dx: number, dy: number) => {
      const a = bearing(x + dx, y + dy)
      const b = bearing(x - dx, y - dy)
      return a && b ? sub(a, b) : null
    }
    const u = chord(c * e.major, s * e.major)
    const v = chord(-s * e.minor, c * e.minor)
    if (!u || !v) {
      continue
    }
    // Singular values of the two undistorted angular axes correct pixel aspect
    // and off-axis foreshortening before inferring the pupil tilt.
    const uu = dot(u, u)
    const vv = dot(v, v)
    const gap = Math.hypot(uu - vv, 2 * dot(u, v))
    const sinTilt = Math.sqrt((2 * gap) / (uu + vv + gap))
    const distance = (radiusMm * sinTilt) / sinBeta
    if (
      sinTilt > 0.25 &&
      sinTilt < 0.95 &&
      distance > radiusMm &&
      Number.isFinite(distance)
    ) {
      estimates.push(distance)
    }
  }
  if (estimates.length < 5) {
    return null
  }
  estimates.sort((a, b) => a - b)
  const middle = estimates[Math.floor(estimates.length / 2)]
  const consistent = estimates.filter(
    (d) => Math.abs(d - middle) <= 0.12 * middle
  )
  return consistent.length >= Math.max(5, Math.ceil(0.7 * estimates.length))
    ? consistent.reduce((sum, d) => sum + d, 0) / consistent.length
    : null
}
