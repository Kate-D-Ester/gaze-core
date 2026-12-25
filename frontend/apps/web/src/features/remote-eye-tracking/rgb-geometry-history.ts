import type { RgbFaceGeometry, RgbPhysicalModel } from "./rgb-features.types"
import type { Point } from "./remote-eye-tracking.types"
import type {
  RgbGeometryFrame,
  RgbGeometryHistory,
  RgbLidReference,
} from "./rgb-geometry-history.types"

const MAX_GEOMETRY_GAP_MS = 1000
const LID_THRESHOLDS = {
  webcam: { refresh: 0.002, start: 0.002, span: 0.01 },
  mobile: { refresh: 0.01, start: 0.02, span: 0.05 },
}
const IRIS_NOISE_FRACTION = 0.005
const IRIS_RELEASE_FRACTION = 0.016

/** Compare eye opening only while both measured irises and head remain still. */
export class RgbLidReadoutGuard {
  private reference: RgbLidReference | null = null
  private lastTimestamp = -Infinity

  private readonly thresholds

  constructor(mode: "mobile" | "webcam" = "webcam") {
    this.thresholds = LID_THRESHOLDS[mode]
  }

  reset() {
    this.reference = null
    this.lastTimestamp = -Infinity
  }

  read(
    geometry: RgbFaceGeometry,
    point: Point,
    direction: Point | null,
    timestamp: number,
    width: number,
    height: number
  ) {
    const fresh = { point, direction, weight: 0 }
    const { eyes, pose, irisOffsets } = geometry
    const right = eyes[0]?.apertureRatio
    const left = eyes[1]?.apertureRatio
    if (
      right === undefined ||
      left === undefined ||
      !Number.isFinite(right + left)
    ) {
      this.reset()
      return fresh
    }
    const ref = this.reference
    const gap = timestamp - this.lastTimestamp
    this.lastTimestamp = timestamp
    const interocularPixels = pose.scale * width
    const stationaryHead =
      ref &&
      Math.max(
        Math.abs(pose.pitch - ref.pose.pitch),
        Math.abs(pose.roll - ref.pose.roll),
        Math.abs(pose.yaw - ref.pose.yaw)
      ) < 0.012 &&
      Math.hypot(
        (pose.x - ref.pose.x) * width,
        (pose.y - ref.pose.y) * height
      ) < Math.max(1, 0.018 * interocularPixels) &&
      Math.abs(Math.log(pose.scale / ref.pose.scale)) < 0.012
    const sharedMotion = (axis: 0 | 1) => {
      if (!ref) {
        return Infinity
      }
      const first = irisOffsets[axis] - ref.offsets[axis]
      const other = axis === 0 ? 2 : 3
      const second = irisOffsets[other] - ref.offsets[other]
      return first * second > 0
        ? Math.min(Math.abs(first), Math.abs(second))
        : 0
    }
    const horizontal = sharedMotion(0)
    const eyeMotion = ref
      ? Math.max(
          Math.hypot(horizontal, sharedMotion(1)),
          ...irisOffsets.map(
            (value, index) => Math.abs(value - ref.offsets[index]!) * 0.5
          )
        )
      : Infinity
    if (
      !ref ||
      !(gap > 0 && gap <= 250) ||
      width !== ref.width ||
      height !== ref.height ||
      !stationaryHead ||
      !(eyeMotion < IRIS_RELEASE_FRACTION)
    ) {
      this.reference = {
        pose,
        offsets: irisOffsets,
        aperture: [right, left],
        point,
        direction,
        width,
        height,
      }
      return fresh
    }
    const rightChange = right - ref.aperture[0]
    const leftChange = left - ref.aperture[1]
    // Compare against the original opening. Following a slow lid movement
    // here would bake its appearance error into the fixation.
    if (
      Math.max(Math.abs(rightChange), Math.abs(leftChange)) <
      this.thresholds.refresh
    ) {
      ref.point = point
      ref.direction = direction
    }
    if (rightChange * leftChange <= 0) {
      return fresh
    }
    const commonChange = Math.min(Math.abs(rightChange), Math.abs(leftChange))
    const stillness = Math.min(
      1,
      (IRIS_RELEASE_FRACTION - eyeMotion) /
        (IRIS_RELEASE_FRACTION - IRIS_NOISE_FRACTION)
    )
    const weight =
      Math.min(
        1,
        Math.max(
          0,
          (commonChange - this.thresholds.start) / this.thresholds.span
        )
      ) * stillness
    if (!weight) {
      return fresh
    }
    const horizontalWeight =
      weight * Math.max(0, 1 - horizontal / IRIS_NOISE_FRACTION)
    const blendLidMotion = (current: Point, reference: Point): Point => [
      current[0] + horizontalWeight * (reference[0] - current[0]),
      current[1] + weight * (reference[1] - current[1]),
    ]
    return {
      point: blendLidMotion(point, ref.point),
      direction:
        direction && ref.direction
          ? blendLidMotion(direction, ref.direction)
          : direction,
      weight,
    }
  }
}

/** Preserve person-scale inputs through a brief blink; never supply cached eye observations. */
export function reusableRgbGeometry(
  history: RgbGeometryHistory | null,
  frame: RgbGeometryFrame
): RgbPhysicalModel | undefined {
  if (
    !history ||
    (frame.reason !== null && frame.reason !== "blink") ||
    frame.width !== history.width ||
    frame.height !== history.height ||
    !Number.isFinite(frame.timestamp) ||
    frame.timestamp < history.timestamp ||
    frame.timestamp - history.timestamp > MAX_GEOMETRY_GAP_MS
  ) {
    return undefined
  }
  return history.model
}
