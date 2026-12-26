// Render in the outward camera frame, x right, y down and z forward (mm).
// Ground truth comes from the pinhole camera, independent of the gaze solver.
import { Vector3 as V } from "three"
import type { CV } from "../../src/features/eye-tracking/opencv.types"
import type {
  Point,
  Vector3,
} from "../../src/features/eye-tracking/eye-tracking.types"
import type { RigPose } from "../../src/features/scene-eye-tracking/rig-vision.types"

export type Mount = "outer" | "bottom" | "nose"
export type Light = {
  exposure?: number
  noise?: number
  blur?: number
  gradient?: number
  color?: boolean
  binary?: boolean
  blink?: boolean
  occlusion?: number
  glare?: number
  black?: boolean
}
export const optics = (width: number, focal = 415) => ({
  width,
  height: (width * 3) / 4,
  fx: (focal * width) / 640,
  fy: (focal * width) / 640,
  cx: (width - 1) / 2,
  cy: ((width * 3) / 4 - 1) / 2,
  distortion: [0, 0, 0, 0, 0],
})
export function camera(
  side: -1 | 1,
  mount: Mount,
  roll: number,
  width: number,
  sceneX: number
) {
  const eye = new V(30 * side - sceneX, 22, -40)
  const lens = new V(
    side * { outer: 53, nose: 7, bottom: 30 }[mount] - sceneX,
    mount === "bottom" ? 45 : 22,
    -17
  )
  const forward = eye.clone().sub(lens).normalize()
  const right = new V(0, 1, 0)
    .cross(forward)
    .normalize()
    .applyAxisAngle(forward, (-roll * Math.PI) / 180)
  const down = forward.clone().cross(right)
  const pose: RigPose = {
    translation: lens.toArray(),
    rotation: [
      right.x,
      down.x,
      forward.x,
      right.y,
      down.y,
      forward.y,
      right.z,
      down.z,
      forward.z,
    ],
  }
  return { eye, lens, pose, right, down, forward, optics: optics(width) }
}

function generator(seed: number) {
  let state = seed | 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}
export function renderEye(
  cv: CV,
  cam: ReturnType<typeof camera>,
  target: Vector3,
  light: Light,
  seed: number
) {
  const { eye, lens, right, down, forward } = cam
  const { width, height, fx, cx, cy } = cam.optics
  const axis = new V(...target).sub(eye).normalize()
  const pupil = eye.clone().addScaledVector(axis, 12).sub(lens)
  const normalX = axis.dot(right)
  const normalY = axis.dot(down)
  const normalZ = axis.dot(forward)
  const px = pupil.dot(right)
  const py = pupil.dot(down)
  const pz = pupil.dot(forward)
  const center: Point = [cx + (fx * px) / pz, cy + (fx * py) / pz]
  const distance = eye.distanceTo(lens)
  const plane = axis.dot(pupil)
  const worldUp = new V(0, -1, 0)
  const lidAngle = Math.atan2(right.dot(worldUp), -down.dot(worldUp))
  const c = Math.cos(lidAngle)
  const s = Math.sin(lidAngle)
  const gray = new cv.Mat(height, width, cv.CV_8UC1)
  const blurred = new cv.Mat()
  const data = new Uint8ClampedArray(width * height * 4)
  const rand = generator(seed)
  const {
    exposure = 1,
    noise = 0,
    gradient = 0,
    blur = 0,
    glare = 0.25,
    occlusion = 0,
  } = light
  try {
    const image = gray.data
    for (let y = 0; y < height; y++) {
      const dy = (y - cy) / fx
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / fx
        // Ray/sphere intersection for the sclera, clipped by the moving iris plane.
        const k = 1 + dx * dx + dy * dy
        const disc = distance ** 2 - k * (distance ** 2 - 13.25 ** 2)
        const lidY = dy * c - dx * s
        const lidX = dx * c + dy * s
        const lid = Math.abs(lidY) + 0.46 * lidX * lidX
        let l = 136 + dy * 32
        if (disc > 0 && lid < 0.41 && !light.blink) {
          const t = (distance - Math.sqrt(disc)) / k
          const depth = plane / (normalX * dx + normalY * dy + normalZ)
          const u = dx * depth - px
          const v = dy * depth - py
          const r2 = u * u + v * v + (depth - pz) ** 2
          l = 169 + (42 * Math.sqrt(disc)) / 13.25 - 30 * dy
          if (depth >= t && depth < distance && r2 <= 5.6 ** 2) {
            const phase = Math.atan2(v, u)
            l =
              86 +
              12 * Math.sin(phase * 31) +
              8 * Math.cos(phase * 13) +
              6 * Math.sin(r2)
            if (r2 > 5.1 ** 2) {
              l = 63
            }
            if (r2 < 2.35 ** 2) {
              l = 15 + 1.5 * v
            }
            if ((u - 0.3) ** 2 + (v + 0.4) ** 2 < glare ** 2) {
              l = 255
            }
          }
          if (
            occlusion > 0 &&
            y < center[1] + ((occlusion - 0.5) * 4.7 * fx) / pz
          ) {
            l = 127
          }
        } else if (
          light.blink &&
          Math.abs(lidY - 0.03 + lidX * lidX * 0.46) < 0.016
        ) {
          l = 66
        }
        image[y * width + x] = Math.round(
          Math.min(255, Math.max(0, l * exposure * (1 + gradient * dx)))
        )
      }
    }
    if (blur > 0) {
      cv.GaussianBlur(gray, blurred, new cv.Size(0, 0), blur)
    }
    const src = blur > 0 ? blurred.data : image
    for (let i = 0; i < src.length; i++) {
      let value = src[i] + (rand() + rand() + rand() - 1.5) * 2 * noise
      if (light.binary) {
        value = value > 45 ? 255 : 0
      }
      if (light.black) {
        value = 0
      }
      const shade = light.color ? value * 0.1 : 0
      data[4 * i] = value + shade
      data[4 * i + 1] = value
      data[4 * i + 2] = value - shade
      data[4 * i + 3] = 255
    }
    return { data, center }
  } finally {
    gray.delete()
    blurred.delete()
  }
}
