import type { Point } from "../remote-eye-tracking/remote-eye-tracking.types"

// Off-window gaze still steers, but cannot select or inspect a part.
export function visibleGaze(point: Point | null) {
  return point?.every((value) => value >= 0 && value <= 1) ? point : null
}

// Scanning near the middle leaves perspective entirely under head control.
export function edge(value: number, deadZone = 0.27) {
  const offset = value - 0.5
  if (Math.abs(offset) <= deadZone) {
    return 0
  }
  // Keep the initial response and approach the turn limit beyond the edge.
  return (
    Math.sign(offset) *
    Math.tanh((Math.abs(offset) - deadZone) / (0.5 - deadZone))
  )
}

export class Fixation {
  private since = 0
  private candidate = -1
  focus = -1
  update(distances: number[], now: number) {
    const nearest = distances.indexOf(Math.min(...distances))
    let next = distances[nearest] < 1 ? nearest : -1
    if (distances[this.focus] < 1.25) {
      next = this.focus
    }
    if (next !== this.candidate) {
      this.since = now
      this.candidate = next
    }
    if (next === -1 || now - this.since >= 260) {
      this.focus = next
    }
    return this.focus
  }
}

// A forward lean commits the current fixation. Keep it while the visitor
// studies the detail, including during blinks and changes of gaze.
export function inspection(
  current: number,
  focus: number,
  depth: number,
  enabled: boolean
) {
  if (!enabled || depth > -0.18) {
    return -1
  }
  if (current >= 0) {
    return current
  }
  return depth < -0.48 ? focus : -1
}
