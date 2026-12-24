import { clamp } from "./motion"
// Scanning near the middle leaves perspective entirely under head control.
export function edge(value: number) {
  const offset = value - 0.5
  if (Math.abs(offset) <= 0.27) {
    return 0
  }
  return Math.sign(offset) * clamp((Math.abs(offset) - 0.27) / 0.23, 1)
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
