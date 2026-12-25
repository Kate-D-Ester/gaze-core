import { edge } from "../bulb/gaze"
import { zero } from "../bulb/motion"
import type { DiveInput } from "./reef.types"

// Blend filtered head pose with a bounded look toward the screen edges.
// Steering never changes the calibrated screen coordinates used for catches.
export class Steering {
  pan = 0
  tilt = 0
  private eyeX = 0
  private eyeY = 0

  update(input: DiveInput, dt: number, lost: boolean) {
    const { mode, gaze } = input
    const head = mode === "eyes" ? zero() : input.head
    const [yaw, pitch] = mode === "eyes" ? zero() : input.angles
    if (mode === "head" || lost) {
      this.eyeX = this.eyeY = 0
    } else if (gaze) {
      this.eyeX = -edge(gaze[0], 0.18) * 0.31
      this.eyeY = -edge(gaze[1], 0.18) * 0.21
    }
    const ease = 1 - Math.exp(-dt / 0.14)
    this.pan +=
      (0.43 * Math.tanh((this.eyeX + yaw * 1.32 - head[0] * 0.085) / 0.43) -
        this.pan) *
      ease
    this.tilt +=
      (0.28 * Math.tanh((this.eyeY - pitch * 1.12 + head[1] * 0.065) / 0.28) -
        this.tilt) *
      ease
    return head
  }
}
