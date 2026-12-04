import { SCREEN_FRAME_MAX_AGE_MS } from "../tracking-calibration/screen-calibration-protocol"
import { fixationMedian, fixationNoise } from "./ir-fixation-statistics"
import type { IrFixationChange } from "./ir-fixation-stability.types"
import type { Point } from "./remote-eye-tracking.types"
import type { CaptureAcceptance } from "./sample-collector.types"

/** Separate isolated pupil-fit noise from a sustained change in fixation. */
export class IrFixationStability {
  private changes: IrFixationChange[] = []
  private changeSince: number | null = null

  reset(): void {
    this.changes = []
    this.changeSince = null
  }

  inspect(
    point: Point,
    timestamp: number,
    samples: Point[],
    jitterLimit: number
  ): CaptureAcceptance {
    if (samples.length < 4) {
      this.reset()
      return true
    }
    const recent = samples.slice(-12)
    const reference = fixationMedian(recent)
    const noise = fixationNoise(recent, reference)
    // A moving startup must not teach the detector an unlimited noise budget.
    if (Math.hypot(...noise) > 2 * jitterLimit) {
      this.reset()
      return false
    }
    const distance = Math.hypot(
      (point[0] - reference[0]) /
        Math.max(
          Math.SQRT2 * jitterLimit,
          Math.min(2 * jitterLimit, 2.5 * noise[0])
        ),
      (point[1] - reference[1]) /
        Math.max(
          Math.SQRT2 * jitterLimit,
          Math.min(2 * jitterLimit, 2.5 * noise[1])
        )
    )
    if (distance <= 1) {
      this.reset()
      return true
    }
    const previous = this.changes.at(-1)
    if (previous && timestamp - previous.timestamp > SCREEN_FRAME_MAX_AGE_MS) {
      this.reset()
    }
    this.changeSince ??= timestamp
    this.changes.push({ point: [...point], timestamp })
    this.changes = this.changes.slice(-3)
    if (this.changes.length < 3 || timestamp - this.changeSince < 200) {
      return "pause"
    }
    const center = fixationMedian(this.changes.map((change) => change.point))
    const scatter = Math.sqrt(
      this.changes.reduce(
        (sum, change) =>
          sum +
          (change.point[0] - center[0]) ** 2 +
          (change.point[1] - center[1]) ** 2,
        0
      ) / this.changes.length
    )
    if (scatter > jitterLimit) {
      this.changeSince = timestamp
      return "pause"
    }
    this.reset()
    return false
  }
}
