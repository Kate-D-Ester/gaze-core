import type { Point } from "../remote-eye-tracking/remote-eye-tracking.types"
import type { FishTarget } from "./reef.types"

// Only distinct tracker samples earn dwell time. Use a wider release radius
// so that small tracking errors don't switch fish when their paths cross.
export class CatchTracker {
  target: FishTarget | null = null
  progress = 0
  private last = -Infinity
  private startX = 0
  private startGaze = 0
  private started = 0

  update(gaze: Point | null, timestamp: number, fish: FishTarget[]) {
    if (!gaze || timestamp - this.last > 250) {
      this.target = null
      this.progress = 0
    }
    if (!gaze || timestamp <= this.last) {
      return null
    }
    const distance = (f: FishTarget) =>
      Math.hypot(gaze[0] - f.x, gaze[1] - f.y) / f.radius
    let next = fish.find((f) => f.id === this.target?.id && distance(f) < 1.3)
    if (!next) {
      let best = 1
      for (const candidate of fish) {
        const d = distance(candidate)
        if (d < best) {
          next = candidate
          best = d
        }
      }
    }
    if (!next || next.id !== this.target?.id) {
      this.started = timestamp
      this.startX = next?.x ?? 0
      this.startGaze = gaze[0]
    }
    this.last = timestamp
    this.target = next ?? null
    if (!next) {
      this.progress = 0
      return null
    }
    // The ring represents both dwell and pursuit. A stationary gaze cannot
    // fill it simply because a fish swims past.
    const travel = next.x - this.startX
    const pursuit = (gaze[0] - this.startGaze) * Math.sign(travel)
    const required = Math.max(3, Math.abs(travel) * 0.2)
    this.progress = Math.min(
      1,
      (timestamp - this.started) / 700,
      Math.max(0, pursuit / required)
    )
    if (this.progress < 1) {
      return null
    }
    this.target = null
    return next
  }
}
