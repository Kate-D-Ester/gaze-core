import type { Ellipse, Vector3 } from "../eye-tracking/eye-tracking.types"
import { dot, normalize } from "../eye-tracking/geometry"
import { cross } from "./rig-vision-geometry"
import type { PixelBearing, PupilCone } from "./rig-wearer.types"

const rim = Array.from({ length: 12 }, (_, i) => {
  const t = (i * Math.PI) / 6
  return [Math.cos(t), Math.sin(t)]
})

// Undo the lens and preview transform on the whole boundary. Its centroid
// and first harmonics give the centre and two conjugate radii in the z=1 plane.
function undistort(e: Ellipse, bearing: PixelBearing) {
  const c = Math.cos(e.angle)
  const s = Math.sin(e.angle)
  const u: Vector3 = [0, 0, 0]
  const v: Vector3 = [0, 0, 0]
  const points: Vector3[] = []
  for (const [cos, sin] of rim) {
    const a = cos * e.major
    const b = sin * e.minor
    const ray = bearing(
      e.center[0] + a * c - b * s,
      e.center[1] + a * s + b * c
    )
    if (!ray || !(ray[2] > 0)) {
      return null
    }
    const p: Vector3 = [ray[0] / ray[2], ray[1] / ray[2], 1]
    points.push(p)
    for (let j = 0; j < 2; j++) {
      u[j] += (2 * cos * p[j]) / rim.length
      v[j] += (2 * sin * p[j]) / rim.length
    }
  }
  let area = 0
  let x = 0
  let y = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const weight = a[0] * b[1] - a[1] * b[0]
    area += weight
    x += weight * (a[0] + b[0])
    y += weight * (a[1] + b[1])
  }
  if (Math.abs(area) < 1e-12) {
    return null
  }
  const p: Vector3 = [x / (3 * area), y / (3 * area), 1]
  return { p, u, v }
}

function combine(a: Vector3, x: number, b: Vector3, y: number): Vector3 {
  return [a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y]
}

/** A circular pupil projects to an ellipse whose centre is displaced from
 * the pupil centre. Intersect its viewing cone with a circular section.
 * The eye axis resolves the two possible orientations of that section. */
export function pupilCone(
  e: Ellipse,
  axis: Vector3,
  bearing: PixelBearing
): PupilCone | null {
  if (
    !e ||
    !Array.isArray(e.center) ||
    e.center.length !== 2 ||
    ![...e.center, e.major, e.minor, e.angle].every(Number.isFinite) ||
    !(e.major >= e.minor && e.minor > 0)
  ) {
    return null
  }
  const ellipse = undistort(e, bearing)
  if (!ellipse) {
    return null
  }
  const { p, u, v } = ellipse
  // Dual conic Q = uuᵀ + vvᵀ − ppᵀ. The forward eigenvector has the
  // negative eigenvalue, dominant for a pupil smaller than the field.
  function apply(r: Vector3) {
    const tangent = combine(u, dot(u, r), v, dot(v, r))
    return combine(tangent, 1, p, -dot(p, r))
  }
  let forward = p
  for (let i = 0; i < 6; i++) {
    const next = normalize(apply(forward))
    if (!next) {
      return null
    }
    forward = next
  }
  if (forward[2] <= 0) {
    return null
  }
  const a = normalize([forward[2], 0, -forward[0]])!
  const b = cross(forward, a)
  const aa = dot(a, apply(a))
  const bb = dot(b, apply(b))
  const ab = 2 * dot(a, apply(b))
  const gap = Math.hypot(aa - bb, ab)
  const angle = Math.atan2(ab, aa - bb) / 2
  const major = combine(a, Math.cos(angle), b, Math.sin(angle))
  const minor = cross(forward, major)
  const axial = dot(forward, apply(forward))
  const low = (aa + bb - gap) / 2
  const high = (aa + bb + gap) / 2
  if (!(axial < 0 && low > 0 && high < -axial)) {
    return null
  }
  const sine = Math.sqrt((1 - low / high) / (1 - low / axial))
  const orientation = dot(minor, axis) > 0 ? -1 : 1
  const normal = combine(
    minor,
    orientation * sine,
    forward,
    -Math.sqrt(1 - sine ** 2)
  )
  // The pole of the line at infinity in the pupil plane is its true centre.
  const center = normalize(apply(normal))
  if (!center || center[2] <= 0) {
    return null
  }
  return {
    center,
    normal,
    major,
    sinTilt: Math.hypot(...cross(normal, center)),
  }
}
