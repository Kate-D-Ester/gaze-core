import type { Ellipse, Vector3 } from "../eye-tracking/eye-tracking.types"
import { dot, normalize } from "../eye-tracking/geometry"
import { cross, sub } from "./rig-vision-geometry"

const angularTolerance = Math.sin(Math.PI / 180)
const minimumPairSeparation = Math.sin((8 * Math.PI) / 180)

// The major angular axis is perpendicular to the camera-to-eye direction.
// Find the common direction from independent pupil orientations. The bounded
// sweep has at most 12 samples, so every pair can seed a consensus.
function calibratedAxis(normals: Vector3[], original: Vector3) {
  let best: Vector3[] = []
  let bestCost = Infinity
  for (let i = 0; i < normals.length; i++) {
    for (let j = i + 1; j < normals.length; j++) {
      const pair = cross(normals[i], normals[j])
      if (Math.hypot(...pair) < minimumPairSeparation) {
        continue
      }
      const axis = normalize(pair)!
      const support = normals.filter(
        (n) => Math.abs(dot(n, axis)) <= angularTolerance
      )
      const cost = support.reduce((sum, n) => sum + dot(n, axis) ** 2, 0)
      if (
        support.length > best.length ||
        (support.length === best.length && cost < bestCost)
      ) {
        best = support
        bestCost = cost
      }
    }
  }
  if (best.length < Math.max(5, Math.ceil(0.7 * normals.length))) {
    return null
  }
  // Solve n · [x,y,1] = 0 in least squares, avoiding nearly parallel axes.
  let xx = 0
  let xy = 0
  let yy = 0
  let x = 0
  let y = 0
  for (const [a, b, c] of best) {
    xx += a * a
    xy += a * b
    yy += b * b
    x -= a * c
    y -= b * c
  }
  const det = xx * yy - xy * xy
  if (det < 0.01 * (xx + yy) ** 2) {
    return null
  }
  const axis = normalize([(x * yy - y * xy) / det, (y * xx - x * xy) / det, 1])
  if (!axis) {
    return null
  }
  // The original fit averages a longer history. Retain it if the shorter
  // calibrated sweep moves it by less than 10 mrad or reduces the squared
  // angular residual by less than 20%.
  const prior = best.reduce((sum, n) => sum + dot(n, original) ** 2, 0)
  const cost = best.reduce((sum, n) => sum + dot(n, axis) ** 2, 0)
  if (Math.hypot(...cross(axis, original)) < 0.01 || prior < 1.25 * cost) {
    return original
  }
  return axis
}

/** Approximate a circular pupil in its local angular image plane. The perpendicular
 * distance from the eye center to the pupil bearing is both D sin(beta) and
 * R sin(tilt), where beta separates the center and pupil bearings. */
export function fitEyeSweep(
  samples: Ellipse[],
  initialAxis: Vector3,
  radiusMm: number,
  bearing: (x: number, y: number) => Vector3 | null
) {
  if (!Array.isArray(samples) || samples.length > 12) {
    return null
  }
  const shapes = []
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
    const c = Math.cos(e.angle)
    const s = Math.sin(e.angle)
    const chord = (dx: number, dy: number) => {
      const a = bearing(x + dx, y + dy)
      const b = bearing(x - dx, y - dy)
      if (!a || !b) {
        return null
      }
      const delta = sub(a, b)
      const radial = dot(delta, center)
      return sub(delta, [
        radial * center[0],
        radial * center[1],
        radial * center[2],
      ])
    }
    const u = chord(c * e.major, s * e.major)
    const v = chord(-s * e.minor, c * e.minor)
    if (!u || !v) {
      continue
    }
    // Principal axes of the undistorted chords in the local tangent plane
    // account for pixel aspect and off-axis foreshortening.
    const uu = dot(u, u)
    const vv = dot(v, v)
    const uv = 2 * dot(u, v)
    const gap = Math.hypot(uu - vv, uv)
    const sinTilt = Math.sqrt((2 * gap) / (uu + vv + gap))
    if (!(sinTilt > 0.25 && sinTilt < 0.95)) {
      continue
    }
    const theta = 0.5 * Math.atan2(uv, uu - vv)
    const normal = normalize(
      u.map(
        (value, i) => value * Math.cos(theta) + v[i] * Math.sin(theta)
      ) as Vector3
    )
    if (normal) {
      shapes.push({ center, normal, sinTilt })
    }
  }
  const axis = calibratedAxis(
    shapes.map((shape) => shape.normal),
    initialAxis
  )
  if (!axis) {
    return null
  }
  const estimates: number[] = []
  for (const { center, sinTilt, normal } of shapes) {
    if (Math.abs(dot(normal, axis)) > angularTolerance) {
      continue
    }
    const sinBeta = Math.hypot(...cross(axis, center))
    if (sinBeta < 0.035) {
      continue
    }
    const distance = (radiusMm * sinTilt) / sinBeta
    if (distance > radiusMm && Number.isFinite(distance)) {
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
  if (consistent.length < Math.max(5, Math.ceil(0.7 * estimates.length))) {
    return null
  }
  return {
    axis,
    distance: consistent.reduce((sum, d) => sum + d, 0) / consistent.length,
  }
}
