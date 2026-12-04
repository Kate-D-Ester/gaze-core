import type { Point } from "../eye-tracking/eye-tracking.types"
import type { AdaptiveGazeSample } from "./adaptive-gaze-filter.types"

// Experimental display settings, evaluated on synthetic traces only. Coordinates
// use CSS pixels / viewport shorter edge, so beta is independent of pixel density.
// One Euro: https://gery.casiez.net/1euro/ (source dt in seconds, cutoff in Hz).
const MIN_CUTOFF_HZ = 0.65
const SPEED_COEFFICIENT = 6
const DERIVATIVE_CUTOFF_HZ = 1

function alpha(cutoff: number, elapsed: number) {
  return 1 / (1 + 1 / (2 * Math.PI * cutoff * elapsed))
}

/**
 * Smooths display precision; cannot correct systematic gaze/calibration error.
 * Feit et al. (2017):
 * https://www.microsoft.com/en-us/research/wp-content/uploads/2017/01/everyday_eyetracking.pdf
 */
export class AdaptiveGazeFilter {
  private previous: AdaptiveGazeSample | null = null
  private center: Point | null = null
  private derivative: Point = [0, 0]

  reset() {
    this.previous = null
    this.center = null
    this.derivative = [0, 0]
  }

  advance(sample: AdaptiveGazeSample, shorterEdge: number): Point {
    const point: Point = [
      sample.point[0] / shorterEdge,
      sample.point[1] / shorterEdge,
    ]
    if (!this.previous || !this.center) {
      this.previous = { point, timestamp: sample.timestamp }
      this.center = point
      return [...sample.point]
    }
    const elapsed = (sample.timestamp - this.previous.timestamp) / 1000
    // The processor only advances fresh timestamps. Keep this guard so a replay
    // can never integrate a fabricated derivative or refresh filter time.
    if (elapsed <= 0) {
      return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
    }
    const derivativeAlpha = alpha(DERIVATIVE_CUTOFF_HZ, elapsed)
    this.derivative = [
      this.derivative[0] +
        derivativeAlpha *
          ((point[0] - this.previous.point[0]) / elapsed - this.derivative[0]),
      this.derivative[1] +
        derivativeAlpha *
          ((point[1] - this.previous.point[1]) / elapsed - this.derivative[1]),
    ]
    const speed = Math.hypot(...this.derivative)
    const positionAlpha = alpha(
      MIN_CUTOFF_HZ + SPEED_COEFFICIENT * speed,
      elapsed
    )
    this.center = [
      this.center[0] + positionAlpha * (point[0] - this.center[0]),
      this.center[1] + positionAlpha * (point[1] - this.center[1]),
    ]
    this.previous = { point, timestamp: sample.timestamp }
    return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
  }
}

const STABLE_POSITION_TIME_MS = 280
const STABLE_NOISE_TIME_MS = 800
const MIN_JUMP_RADIUS = 0.07
const MAX_JUMP_RADIUS = 0.18
const MAX_HISTORY_GAP_MS = 1000

/** Causal remote display smoothing; raw gaze and calibration remain untouched. */
export class StableGazeFilter {
  private center: Point | null = null
  private timestamp = -Infinity
  private noise = 0
  private pending: Point | null = null

  reset() {
    this.center = null
    this.timestamp = -Infinity
    this.noise = 0
    this.pending = null
  }

  advance(
    sample: AdaptiveGazeSample,
    shorterEdge: number,
    positionTimeMs = STABLE_POSITION_TIME_MS
  ): Point {
    const point: Point = [
      sample.point[0] / shorterEdge,
      sample.point[1] / shorterEdge,
    ]
    const elapsed = sample.timestamp - this.timestamp
    if (!this.center || elapsed < 0 || elapsed > MAX_HISTORY_GAP_MS) {
      this.reset()
      this.center = point
      this.timestamp = sample.timestamp
      return [...sample.point]
    }
    if (elapsed === 0) {
      return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
    }
    this.timestamp = sample.timestamp
    const dx = point[0] - this.center[0]
    const dy = point[1] - this.center[1]
    const innovation = Math.hypot(dx, dy)
    const gate = Math.min(
      MAX_JUMP_RADIUS,
      Math.max(MIN_JUMP_RADIUS, 2.5 * this.noise)
    )
    const positionAlpha = -Math.expm1(-elapsed / positionTimeMs)
    if (innovation > gate) {
      const previous = this.pending
      if (
        previous &&
        Math.hypot(point[0] - previous[0], point[1] - previous[1]) <=
          Math.max(gate * 0.75, innovation * 0.35)
      ) {
        // Two fresh, coherent observations confirm a relocation. Their mean
        // reduces residual noise without waiting for a long smoothing window.
        this.center = [
          (point[0] + previous[0]) / 2,
          (point[1] + previous[1]) / 2,
        ]
        this.pending = null
      } else {
        // Reject only the first isolated excursion. If fresh observations
        // continue disagreeing, follow them gradually instead of indefinitely
        // displaying an obsolete fixation (especially at low camera FPS).
        if (previous) {
          this.center = [
            this.center[0] + positionAlpha * dx,
            this.center[1] + positionAlpha * dy,
          ]
        }
        this.pending = point
      }
    } else {
      this.pending = null
      this.center = [
        this.center[0] + positionAlpha * dx,
        this.center[1] + positionAlpha * dy,
      ]
    }
    // Bound each observation's influence so a spike does not permanently
    // increase the jump gate. Time-based updates tolerate uneven camera FPS.
    this.noise +=
      -Math.expm1(-elapsed / STABLE_NOISE_TIME_MS) *
      (Math.min(innovation, gate * 0.65) - this.noise)
    return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
  }
}
