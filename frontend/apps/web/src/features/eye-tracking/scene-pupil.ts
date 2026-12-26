import type { Ellipse } from "./eye-tracking.types"
import { solveSystem } from "./head-tracking/nonlinear-fit"

function median(values: number[]) {
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length / 2)]
}

// Signed distance to a nearby ellipse edge to first order, in pixels.
// The narrow band excludes the rest of the iris and most central glints.
function boundaryPixels(
  gray: Uint8Array,
  width: number,
  height: number,
  e: Ellipse
) {
  const [cx, cy] = e.center
  const c = Math.cos(e.angle)
  const s = Math.sin(e.angle)
  const radius = e.major + 6
  const inside: number[] = []
  const outside: number[] = []
  const pixels: number[] = []
  const left = Math.max(0, Math.floor(cx - radius))
  const top = Math.max(0, Math.floor(cy - radius))
  const bottom = Math.min(height, Math.ceil(cy + radius))
  const right = Math.min(width, Math.ceil(cx + radius))
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const u = (c * (x - cx) + s * (y - cy)) / e.major
      const v = (c * (y - cy) - s * (x - cx)) / e.minor
      const r2 = u * u + v * v
      const value = gray[y * width + x]
      if (r2 < 0.49) {
        inside.push(value)
      }
      if (r2 < 0.1 || r2 > 4) {
        continue
      }
      const gradient = Math.sqrt((u / e.major) ** 2 + (v / e.minor) ** 2)
      const d = (r2 - 1) / (2 * gradient)
      if (d > 1.3 && d < 3.5) {
        outside.push(value)
      }
      if (Math.abs(d) < 3) {
        pixels.push(x, y, value)
      }
    }
  }
  const low = median(inside)
  const high = median(outside)
  if (!(high - low > 15)) {
    return null
  }
  return { pixels, cutoff: (high + low) / 2 }
}

/** Refine a detected scene pupil against both the dark and light pixels.
 * Contour pixels alone bias the centre towards the inside of a narrow pupil.
 * Fit a soft intensity boundary, narrowing it as the outline converges.
 * Never use this fit to acquire an eye or raise its confidence. */
export function refineScenePupil(
  gray: Uint8Array,
  width: number,
  height: number,
  e: Ellipse
): Ellipse {
  if (e.minor < 2 || e.major > Math.min(width, height) / 2) {
    return e
  }
  const band = boundaryPixels(gray, width, height, e)
  if (!band) {
    return e
  }
  const { pixels, cutoff } = band
  let [cx, cy] = e.center
  let a = e.major
  let b = e.minor
  let angle = e.angle
  let softness = 0.3
  const gradient = Array<number>(5)
  for (let step = 0; step < 9; step++) {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const matrix = Array.from({ length: 5 }, () => Array<number>(5).fill(0))
    const right = Array<number>(5).fill(0)
    let support = 0
    for (let index = 0; index < pixels.length; index += 3) {
      const x = pixels[index] - cx
      const y = pixels[index + 1] - cy
      const light = pixels[index + 2] >= cutoff
      const u = (c * x + s * y) / a
      const v = (c * y - s * x) / b
      const dx = u / a
      const dy = v / b
      const norm = Math.sqrt(dx * dx + dy * dy)
      if (norm < 1e-10) {
        continue
      }
      const distance = (u * u + v * v - 1) / (2 * norm)
      if (
        Math.abs(distance) > 9 * softness ||
        (Math.abs(distance) > 1.1 && distance >= 0 !== light)
      ) {
        continue
      }
      const prediction = 1 / (1 + Math.exp(-distance / softness))
      const weight = prediction * (1 - prediction)
      const error = (Number(light) - prediction) * softness
      if (weight > 0.02) {
        support++
      }
      gradient[0] = (-dx * c + dy * s) / norm
      gradient[1] = (-dx * s - dy * c) / norm
      gradient[2] = (-u * dx) / norm
      gradient[3] = (-v * dy) / norm
      gradient[4] = (v * b * dx - u * a * dy) / norm
      for (let i = 0; i < 5; i++) {
        right[i] += error * gradient[i]
        for (let j = 0; j < 5; j++) {
          matrix[i][j] += weight * gradient[i] * gradient[j]
        }
      }
    }
    if (support < 8) {
      break
    }
    for (let i = 0; i < 5; i++) {
      matrix[i][i] += 0.03
    }
    const change = solveSystem(matrix, right)
    if (!change) {
      return e
    }
    const [x, y, da, db, rotation] = change
    cx += x
    cy += y
    a += da
    b += db
    angle += rotation
    // Keep the update local even if the visible rim is incomplete.
    if (
      b <= 0 ||
      a < b ||
      Math.hypot(cx - e.center[0], cy - e.center[1]) > 1.5 ||
      Math.abs(a - e.major) > 1.5 ||
      Math.abs(b - e.minor) > 1.5 ||
      Math.abs(Math.sin(angle - e.angle)) * (a - b) > 1.5
    ) {
      return e
    }
    if (softness === 0.035 && Math.hypot(x, y, da, db, rotation * a) < 0.0005) {
      break
    }
    softness = Math.max(0.035, softness * 0.56)
  }
  return { ...e, center: [cx, cy], major: a, minor: b, angle }
}
