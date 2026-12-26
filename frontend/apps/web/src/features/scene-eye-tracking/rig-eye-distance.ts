import type { Ellipse, Vector3 } from "../eye-tracking/eye-tracking.types"
import { dot, normalize } from "../eye-tracking/geometry"
import { solveSystem } from "../eye-tracking/head-tracking/nonlinear-fit"
import { pupilCone } from "./rig-pupil-cone"
import type { PixelBearing, PupilCone } from "./rig-wearer.types"
import { cross, sub } from "./rig-vision-geometry"

const angularTolerance = Math.sin(Math.PI / 180)
const minimumPairSeparation = Math.sin((8 * Math.PI) / 180)

// The major angular axis is perpendicular to the camera-to-eye direction.
// Find the common direction from independent pupil orientations. The bounded
// sweep uses up to twelve seeds. Every sample votes on each proposal.
function calibratedAxis(normals: Vector3[], original: Vector3) {
  let best: Vector3[] = []
  let bestCost = Infinity
  const step = Math.max(1, Math.ceil(normals.length / 12))
  for (let i = 0; i < normals.length; i += step) {
    for (let j = i + 1; j < normals.length; j += step) {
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

// For each sweep pose, E + R*n must lie on the measured pupil bearing d.
// Project perpendicular to d and solve the resulting linear equations for
// the same eye centre E. Downweight inconsistent rims during refinement.
function refineOrigin(shapes: PupilCone[], start: Vector3, radius: number) {
  let origin = start
  for (let pass = 0; pass < 8; pass++) {
    const matrix = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]
    const right = [0, 0, 0]
    function constrain(row: Vector3, value: number, confidence: number) {
      const error = dot(origin, row) - value
      const weight = confidence / (1 + (error / (radius / 600)) ** 2)
      for (let i = 0; i < 3; i++) {
        right[i] += weight * row[i] * value
        for (let j = 0; j < 3; j++) {
          matrix[i][j] += weight * row[i] * row[j]
        }
      }
    }
    for (const { center, major, normal, sinTilt } of shapes) {
      // The angle of a nearly round ellipse is poorly determined. Weight
      // the major-axis and radial constraints separately so a rotated rim
      // can still provide an accurate distance to the pupil bearing.
      const radial = normalize(cross(major, center))!
      constrain(major, 0, 0.5 * sinTilt ** 2)
      constrain(radial, -radius * dot(normal, radial), sinTilt)
    }
    const next = solveSystem(matrix, right) as Vector3 | null
    if (!next || next[2] <= radius) {
      return start
    }
    const change = Math.hypot(...sub(next, origin))
    origin = next
    if (change < 1e-6) {
      break
    }
  }
  // Noisy rotations of the fitted ellipse may be less reliable than its
  // aspect ratio. Keep the longer-history estimate if it fits that better.
  function radialError(point: Vector3) {
    let sum = 0
    for (const { center, sinTilt } of shapes) {
      const error = Math.hypot(...cross(point, center)) / radius - sinTilt
      sum += Math.log1p((120 * error) ** 2)
    }
    return sum
  }
  return radialError(origin) < 1.5 * radialError(start) ? origin : start
}

export function fitEyeSweep(
  samples: Ellipse[],
  initialAxis: Vector3,
  radiusMm: number,
  bearing: PixelBearing
) {
  if (!Array.isArray(samples) || samples.length > 48) {
    return null
  }
  const shapes: PupilCone[] = []
  for (const sample of samples) {
    if (
      !sample ||
      !Number.isFinite(sample.confidence) ||
      sample.confidence < 0.85
    ) {
      continue
    }
    const shape = pupilCone(sample, initialAxis, bearing)
    if (shape && shape.sinTilt > 0.25 && shape.sinTilt < 0.99) {
      shapes.push(shape)
    }
  }
  const axis = calibratedAxis(
    shapes.map((s) => s.major),
    initialAxis
  )
  if (!axis) {
    return null
  }
  const estimates = []
  for (const shape of shapes) {
    if (Math.abs(dot(shape.major, axis)) > angularTolerance) {
      continue
    }
    const sinBeta = Math.hypot(...cross(axis, shape.center))
    if (sinBeta < 0.035) {
      continue
    }
    const distance = (radiusMm * shape.sinTilt) / sinBeta
    if (distance > radiusMm && Number.isFinite(distance)) {
      estimates.push({ shape, distance })
    }
  }
  if (estimates.length < 5) {
    return null
  }
  estimates.sort((a, b) => a.distance - b.distance)
  const middle = estimates[Math.floor(estimates.length / 2)].distance
  const consistent = estimates.filter(
    ({ distance }) => Math.abs(distance - middle) <= 0.12 * middle
  )
  if (consistent.length < Math.max(5, Math.ceil(0.7 * estimates.length))) {
    return null
  }
  const mean =
    consistent.reduce((sum, e) => sum + e.distance, 0) / consistent.length
  const start = axis.map((v) => v * mean) as Vector3
  const origin = refineOrigin(
    consistent.map((e) => e.shape),
    start,
    radiusMm
  )
  const direction = normalize(origin)
  if (!direction || Math.hypot(...sub(start, origin)) > 0.12 * mean) {
    return null
  }
  const errors = consistent
    .map(({ shape }) =>
      Math.abs(
        Math.hypot(...cross(origin, shape.center)) / radiusMm - shape.sinTilt
      )
    )
    .sort((a, b) => a - b)
  // Three median absolute residuals approximate two standard deviations
  // under Gaussian noise. A short or inconsistent sweep carries less weight.
  const relativeError =
    (3 * errors[Math.floor(errors.length / 2)]) / Math.sqrt(errors.length)
  return { axis: direction, distance: Math.hypot(...origin), relativeError }
}
