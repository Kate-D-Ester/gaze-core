import type { NativeEyeImage, NativeGazeInput } from "./native-gaze-model.types"
import type { Vector3 } from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type {
  HeadPose,
  Point,
  Rect,
} from "../../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import type {
  EyeMovementVector,
  RemoteTrackingVectors,
} from "../../../apps/web/src/features/remote-eye-tracking/tracking-vectors.types"

export const NATIVE_EYE_SIZE = 60
export const NATIVE_EYE_PIXELS = NATIVE_EYE_SIZE * NATIVE_EYE_SIZE
export const NATIVE_EYE_VALUES = NATIVE_EYE_PIXELS * 3
const NATIVE_CROP_RATIO = 1.8

function nativeEyeSquare(
  eye: EyeMovementVector,
  width: number,
  height: number
): Rect | null {
  const side = NATIVE_CROP_RATIO * eye.eyeWidth
  const x = eye.origin[0] - side / 2
  const y = eye.origin[1] - side / 2
  const sampleInset = side / (2 * NATIVE_EYE_SIZE)
  if (!(
    side > 0 &&
    x + sampleInset >= 0.5 &&
    y + sampleInset >= 0.5 &&
    x + side - sampleInset < width - 0.5 &&
    y + side - sampleInset < height - 0.5
  )) {
    return null
  }
  return { x, y, width: side, height: side }
}

/** Expand the existing RGB readback so the two models share one fresh image read. */
export function planNativeGazeReadback(
  vectors: RemoteTrackingVectors,
  appearance: Rect,
  width: number,
  height: number
): { readback: Rect; left: Rect; right: Rect } | null {
  const left =
    vectors.rightEye && nativeEyeSquare(vectors.rightEye, width, height)
  const right =
    vectors.leftEye && nativeEyeSquare(vectors.leftEye, width, height)
  if (!left || !right) {
    return null
  }
  const x = Math.max(
    0,
    Math.min(appearance.x, Math.floor(Math.min(left.x, right.x)) - 1)
  )
  const y = Math.max(
    0,
    Math.min(appearance.y, Math.floor(Math.min(left.y, right.y)) - 1)
  )
  const endX = Math.min(
    width,
    Math.max(
      appearance.x + appearance.width,
      Math.ceil(Math.max(left.x + left.width, right.x + right.width)) + 1
    )
  )
  const endY = Math.min(
    height,
    Math.max(
      appearance.y + appearance.height,
      Math.ceil(Math.max(left.y + left.height, right.y + right.height)) + 1
    )
  )
  return { left, right, readback: { x, y, width: endX - x, height: endY - y } }
}

/** Match the replay's pixel-center convention and BGR inputs from a camera crop. */
export function sampleNativeEye(
  frame: NativeEyeImage,
  origin: Point,
  square: Rect
): Float32Array | null {
  const size = NATIVE_EYE_SIZE
  const width = frame.width
  const cropX = square.x - origin[0]
  const cropY = square.y - origin[1]
  if (
    ![cropX, cropY, square.width].every(Number.isFinite) ||
    square.width <= 0 ||
    square.width !== square.height ||
    frame.data.length !== width * frame.height * 4
  ) {
    return null
  }
  const pixels = new Uint8ClampedArray(NATIVE_EYE_PIXELS * 4)
  for (let y = 0; y < size; y++) {
    const sy = cropY + ((y + 0.5) * square.height) / size - 0.5
    const iy = Math.floor(sy)
    if (iy < 0 || iy + 1 >= frame.height) {
      return null
    }
    const dy = sy - iy
    for (let x = 0; x < size; x++) {
      const sx = cropX + ((x + 0.5) * square.width) / size - 0.5
      const ix = Math.floor(sx)
      if (ix < 0 || ix + 1 >= width) {
        return null
      }
      const dx = sx - ix
      const from = (iy * width + ix) * 4
      const to = (y * size + x) * 4
      for (let channel = 0; channel < 3; channel++) {
        const start = from + channel
        const top = (1 - dx) * frame.data[start]! + dx * frame.data[start + 4]!
        const bottom =
          (1 - dx) * frame.data[start + width * 4]! +
          dx * frame.data[start + width * 4 + 4]!
        pixels[to + channel] = (1 - dy) * top + dy * bottom
      }
    }
  }
  return nativeEyeTensor({ width: size, height: size, data: pixels })
}

/** Re-express the Rz Ry Rx MediaPipe orientation in the model's Euler convention. */
export function nativeHeadAngles(pose: HeadPose): Vector3 | null {
  const { yaw, pitch, roll } = pose
  if (
    pose.kind !== "face" ||
    yaw === null ||
    pitch === null ||
    roll === null ||
    ![yaw, pitch, roll].every(Number.isFinite)
  ) {
    return null
  }
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const cr = Math.cos(roll)
  const sr = Math.sin(roll)
  const frontX = cr * sy * cp + sr * sp
  const frontY = sr * sy * cp - cr * sp
  const degrees = 180 / Math.PI
  return [
    Math.atan2(frontX, cy * cp) * degrees,
    Math.asin(Math.max(-1, Math.min(1, -frontY))) * degrees,
    Math.atan2(-sr * cy, sr * sy * sp + cr * cp) * degrees,
  ]
}

/** Use the measured forward sign only to compute slopes for a calibrated screen mapping. */
export function nativeGazeSlopes([x, y, z]: Vector3): Point | null {
  return z < -0.25 * Math.hypot(x, y, z) ? [x / -z, y / z] : null
}

/** The caller supplies an already resized crop matching the original model's preprocessing. */
export function nativeEyeTensor(image: NativeEyeImage): Float32Array {
  if (
    image.width !== NATIVE_EYE_SIZE ||
    image.height !== NATIVE_EYE_SIZE ||
    image.data.length !== NATIVE_EYE_PIXELS * 4
  ) {
    throw new Error("The 3D gaze prototype requires a 60 by 60 RGBA eye crop")
  }
  const tensor = new Float32Array(NATIVE_EYE_VALUES)
  for (let pixel = 0; pixel < NATIVE_EYE_PIXELS; pixel++) {
    tensor[pixel] = image.data[pixel * 4 + 2]
    tensor[NATIVE_EYE_PIXELS + pixel] = image.data[pixel * 4 + 1]
    tensor[NATIVE_EYE_PIXELS * 2 + pixel] = image.data[pixel * 4]
  }
  return tensor
}

export function validateNativeGazeInput(input: NativeGazeInput): boolean {
  for (const eye of [input.leftEye, input.rightEye]) {
    if (
      !(eye instanceof Float32Array) ||
      eye.length !== NATIVE_EYE_VALUES ||
      !eye.every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 255
      )
    ) {
      return false
    }
  }
  return (
    Array.isArray(input.headAnglesDegrees) &&
    input.headAnglesDegrees.length === 3 &&
    input.headAnglesDegrees.every(Number.isFinite)
  )
}
