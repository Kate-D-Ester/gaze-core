import { MAX_FRAME_AGE_MS } from "./calibration"
import type { HandObservation } from "./scene.types"

export class WearerPinch {
  private open = false
  private closedAt: number | null = null
  private previous: HandObservation["scene"] | null = null

  confirm(hand: HandObservation, now: number) {
    const { scene, landmarks } = hand
    const last = this.previous
    if (last && scene.generation === last.generation && scene.id <= last.id) {
      return false
    }
    this.previous = scene
    const joints = landmarks[0]
    const fresh =
      now >= scene.timestamp && now - scene.timestamp <= MAX_FRAME_AGE_MS
    if (!fresh || landmarks.length !== 1 || joints.length !== 21) {
      this.open = false
      this.closedAt = null
      return false
    }
    if (
      !last ||
      last.generation !== scene.generation ||
      scene.timestamp <= last.timestamp ||
      scene.timestamp - last.timestamp > MAX_FRAME_AGE_MS
    ) {
      this.open = false
      this.closedAt = null
    }
    const distance = (first: number, second: number) =>
      Math.hypot(
        (joints[first].x - joints[second].x) * scene.width,
        (joints[first].y - joints[second].y) * scene.height
      )
    const palm = Math.max(distance(0, 9), distance(5, 17))
    const pinch = distance(4, 8) / palm
    if (
      palm < 0.06 * Math.min(scene.width, scene.height) ||
      !Number.isFinite(pinch)
    ) {
      this.open = false
      this.closedAt = null
    } else if (pinch >= 0.55) {
      this.open = true
      this.closedAt = null
    } else if (this.open && pinch <= 0.25) {
      this.closedAt ??= scene.timestamp
      if (scene.timestamp - this.closedAt >= 60) {
        this.open = false
        return true
      }
    } else {
      this.closedAt = null
    }
    return false
  }
}
