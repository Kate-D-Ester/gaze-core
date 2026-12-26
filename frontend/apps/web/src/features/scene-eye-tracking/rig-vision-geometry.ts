import type { Point, Vector3 } from "../eye-tracking/eye-tracking.types"
import { dot, normalize } from "../eye-tracking/geometry"

import type {
  RigBoard,
  RigLens,
  RigPose,
  RigFace,
  Rotation,
} from "./rig-vision.types"

export const sub = (a: Vector3, b: Vector3): Vector3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
export const angle = (first: Vector3, second: Vector3) =>
  (Math.acos(
    Math.max(
      -1,
      Math.min(
        1,
        dot(first, second) / (Math.hypot(...first) * Math.hypot(...second))
      )
    )
  ) *
    180) /
  Math.PI
export const cross = (a: Vector3, b: Vector3): Vector3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const axes = (x: Vector3, y: Vector3, z: Vector3): Rotation => [
  x[0],
  y[0],
  z[0],
  x[1],
  y[1],
  z[1],
  x[2],
  y[2],
  z[2],
]

export function validateBoard(board: RigBoard) {
  if (
    ![board.columns, board.rows].every(
      (n) => Number.isInteger(n) && n >= 4 && n <= 16
    ) ||
    !Number.isFinite(board.squareMm) ||
    board.squareMm <= 0
  ) {
    throw new Error(
      "Use 4–16 squares per side and a positive measured square size in millimetres."
    )
  }
}
export const validLens = (l: RigLens) =>
  [l.width, l.height].every((n) => Number.isInteger(n) && n > 0) &&
  [l.fx, l.fy].every((n) => Number.isFinite(n) && n > 0) &&
  [l.cx, l.cy].every(Number.isFinite) &&
  [4, 5].includes(l.distortion.length) &&
  l.distortion.every(Number.isFinite)

export function boardCorner(id: number, b: RigBoard): Vector3 {
  return [
    ((id % (b.columns - 1)) + 1) * b.squareMm,
    (Math.floor(id / (b.columns - 1)) + 1) * b.squareMm,
    0,
  ]
}

export function rotate(r: Rotation, [x, y, z]: Vector3): Vector3 {
  return [
    r[0] * x + r[1] * y + r[2] * z,
    r[3] * x + r[4] * y + r[5] * z,
    r[6] * x + r[7] * y + r[8] * z,
  ]
}
export function transform(pose: RigPose, point: Vector3): Vector3 {
  const [x, y, z] = rotate(pose.rotation, point)
  return [
    x + pose.translation[0],
    y + pose.translation[1],
    z + pose.translation[2],
  ]
}
export function inverse(p: RigPose): RigPose {
  const r = p.rotation
  const rotation: Rotation = [
    r[0],
    r[3],
    r[6],
    r[1],
    r[4],
    r[7],
    r[2],
    r[5],
    r[8],
  ]
  return {
    rotation,
    translation: rotate(rotation, sub([0, 0, 0], p.translation)),
  }
}
export function compose(a: RigPose, b: RigPose): RigPose {
  const r = b.rotation
  return {
    rotation: axes(
      rotate(a.rotation, [r[0], r[3], r[6]]),
      rotate(a.rotation, [r[1], r[4], r[7]]),
      rotate(a.rotation, [r[2], r[5], r[8]])
    ),
    translation: transform(a, b.translation),
  }
}
// Scattered edge measurements need an orthonormal basis to form a rigid pose.
export function fixtureFromBoard(face: RigFace, board: RigBoard): RigPose {
  validateBoard(board)
  const dx = sub(face.xCorner, face.origin)
  const dy = sub(face.yCorner, face.origin)
  const x = normalize(dx)
  const y = normalize(dy)
  const width = board.columns * board.squareMm
  const height = board.rows * board.squareMm
  if (
    !x ||
    !y ||
    Math.abs(dot(x, y)) > 0.035 ||
    Math.abs(Math.hypot(...dx) - width) > Math.max(0.5, 0.03 * width) ||
    Math.abs(Math.hypot(...dy) - height) > Math.max(0.5, 0.03 * height)
  ) {
    throw new Error(
      "Measure the top-left, top-right and bottom-left grid corners in one fixture frame. Check edge lengths and perpendicularity."
    )
  }
  const z = normalize(cross(x, y))!
  return { rotation: axes(x, cross(z, x), z), translation: face.origin }
}

// Derivatives are used by the inverse mapping as well as its fold check.
function distortionAt(lens: RigLens, x: number, y: number) {
  const [k1, k2, p1, p2, k3 = 0] = lens.distortion
  const r = x * x + y * y
  const g = 1 + r * (k1 + r * (k2 + r * k3))
  const dg = k1 + r * (2 * k2 + 3 * r * k3)
  const off = 2 * x * y * dg + 2 * p1 * x + 2 * p2 * y
  return {
    x: x * g + 2 * p1 * x * y + p2 * (r + 2 * x * x),
    y: y * g + p1 * (r + 2 * y * y) + 2 * p2 * x * y,
    xx: g + 2 * x * x * dg + 2 * p1 * y + 6 * p2 * x,
    xy: off,
    yy: g + 2 * y * y * dg + 6 * p1 * y + 2 * p2 * x,
  }
}
/** Optical camera axes are +X right, +Y down, +Z forward. Returns sensor pixels. */
export function projectRigPoint(
  lens: RigLens,
  [x, y, z]: Vector3
): Point | null {
  if (z <= 0 || !validLens(lens)) {
    return null
  }
  const d = distortionAt(lens, x / z, y / z)
  const result: Point = [lens.cx + lens.fx * d.x, lens.cy + lens.fy * d.y]
  if (
    !result.every(Number.isFinite) ||
    d.xx <= 0 ||
    d.xx * d.yy - d.xy * d.xy <= 0
  ) {
    return null
  }
  if (
    result[0] >= 0 &&
    result[0] < lens.width &&
    result[1] >= 0 &&
    result[1] < lens.height
  ) {
    const ray = rigPixelRay(lens, result)
    if (
      !ray ||
      Math.hypot(ray[0] / ray[2] - x / z, ray[1] / ray[2] - y / z) > 1e-6
    ) {
      return null
    }
  }
  return result
}
/** Iteratively undo radial and tangential distortion before constructing the ray. */
export function rigPixelRay(lens: RigLens, pixel: Point): Vector3 | null {
  if (!validLens(lens)) {
    return null
  }
  const u = (pixel[0] - lens.cx) / lens.fx
  const v = (pixel[1] - lens.cy) / lens.fy
  let x = u
  let y = v
  for (let i = 0; i < 20; i++) {
    const d = distortionAt(lens, x, y)
    const det = d.xx * d.yy - d.xy * d.xy
    if (!Number.isFinite(det) || det < 1e-10 || d.xx <= 0) {
      return null
    }
    const dx = d.x - u
    const dy = d.y - v
    if (Math.hypot(dx, dy) < 1e-10) {
      return normalize([x, y, 1])
    }
    x -= (d.yy * dx - d.xy * dy) / det
    y -= (d.xx * dy - d.xy * dx) / det
  }
  return null
}

export function hasUsableLensField(lens: RigLens) {
  if (!validLens(lens)) {
    return false
  }
  for (let row = 0; row <= 8; row++) {
    for (let column = 0; column <= 8; column++) {
      const ray = rigPixelRay(lens, [
        (column * (lens.width - 1)) / 8,
        (row * (lens.height - 1)) / 8,
      ])
      if (!ray) {
        return false
      }
      if (row % 8 && column % 8) {
        continue
      }
      for (let step = 1; step < 32; step++) {
        const scale = step / (32 * ray[2])
        const { xx, yy, xy } = distortionAt(
          lens,
          ray[0] * scale,
          ray[1] * scale
        )
        if (!(xx > 0 && xx * yy - xy * xy > 1e-10)) {
          return false
        }
      }
    }
  }
  return true
}

export function lensCorrection(lens: RigLens, pixel: Point) {
  const ray = rigPixelRay(lens, pixel)
  if (!ray) {
    return null
  }
  const ideal: Vector3 = [
    (pixel[0] - lens.cx) / lens.fx,
    (pixel[1] - lens.cy) / lens.fy,
    1,
  ]
  return {
    horizontalPx: lens.fx * (ray[0] / ray[2] - ideal[0]),
    verticalPx: lens.fy * (ray[1] / ray[2] - ideal[1]),
    degrees: angle(ray, ideal),
  }
}
