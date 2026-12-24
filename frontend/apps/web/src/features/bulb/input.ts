import type { Pose } from "./motion.types"
import type {
  RemoteObservation,
  Point,
} from "../remote-eye-tracking/remote-eye-tracking.types"
import { webcamFocalLength } from "../remote-eye-tracking/face-perspective"
import { Motion, baseline, zero } from "./motion"

// RGB pose is the eye-reference midpoint and inter-eye distance / frame width.
// Express translation in eye spacings, mirroring the camera's horizontal axis.
export function viewpoint(
  frame: Pick<RemoteObservation, "pose" | "width" | "height">
): Pose | null {
  const { pose, width, height } = frame
  if (
    !pose ||
    pose.kind !== "face" ||
    pose.yaw === null ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  const spacing = (pose.scale * width) / Math.cos(pose.yaw)
  if (!(spacing > 0)) {
    return null
  }
  const result: Pose = [
    ((0.5 - pose.x) * width) / spacing,
    ((0.5 - pose.y) * height) / spacing,
    webcamFocalLength(frame, "webcam") / spacing,
  ]
  return result.every(Number.isFinite) ? result : null
}

// Read the tracker's already projected screen point. No fitting or camera access.
export class BulbInput {
  private motion: Motion | null = null
  private frames: Pose[] = []
  private last = -Infinity
  head = zero()
  gaze: Point | null = null
  update(
    frame: Pick<
      RemoteObservation,
      "timestamp" | "pose" | "width" | "height"
    > | null,
    point: Point | null,
    now: number,
    maxAge: number
  ) {
    const fresh =
      frame &&
      frame.timestamp >= this.last &&
      frame.timestamp <= now &&
      now - frame.timestamp <= maxAge
    this.gaze =
      fresh && point?.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)
        ? point
        : null
    if (fresh && frame.timestamp === this.last) {
      return
    }
    const pose = fresh ? viewpoint(frame) : null
    if (fresh) {
      this.last = frame.timestamp
    }
    if (pose && this.frames.length < 16) {
      this.frames.push(pose)
      // Start immediately. Estimate noise passively without moving the origin.
      if (!this.motion) {
        this.motion = new Motion({ center: pose, noise: [0.012, 0.012, 0.035] })
      }
      if (this.frames.length === 16) {
        const stats = baseline(this.frames)
        if (stats) {
          this.motion.setNoise(stats.noise)
        }
      }
    }
    this.head = this.motion?.update(pose, now) ?? zero()
  }
}
