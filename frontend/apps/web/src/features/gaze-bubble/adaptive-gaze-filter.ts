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
const MIN_RELATIVE_STEP = 0.012
const MAX_STEP_MISMATCH = 0.33
const MAX_JUMP_RADIUS = 0.18
const MAX_HISTORY_GAP_MS = 1000
const FIXATION_TIME_MS = 480
const PURSUIT_TIME_MS = 60
const PURSUIT_HOLD_MS = 180

/** Causal remote display smoothing; raw gaze and calibration remain untouched. */
export class StableGazeFilter {
  private lastFrame: AdaptiveGazeSample | null = null
  private headSpeed = 0
  private glanceUntil = -Infinity
  private confidence = 0
  private displayGain = 1
  private relativeStep: Point | null = null
  private center: Point | null = null
  private timestamp = -Infinity
  private noise = 0
  private pending: Point | null = null
  private previous: Point | null = null
  private startedAt = -Infinity
  private followingUntil = -Infinity

  reset() {
    this.lastFrame = null
    this.headSpeed = 0
    this.glanceUntil = -Infinity
    this.confidence = 0
    this.displayGain = 1
    this.relativeStep = null
    this.center = null
    this.timestamp = -Infinity
    this.noise = 0
    this.pending = null
    this.previous = null
    this.startedAt = -Infinity
    this.followingUntil = -Infinity
  }

  blendTurn(previous: Point | null, filtered: Point): Point {
    const step = this.relativeStep
    this.relativeStep = null
    if (!previous || this.displayGain === 1) {
      return filtered
    }
    const startX = previous[0] + (step?.[0] ?? 0)
    const startY = previous[1] + (step?.[1] ?? 0)
    return [
      startX + (filtered[0] - startX) * this.displayGain,
      startY + (filtered[1] - startY) * this.displayGain,
    ]
  }

  private movementGain(
    frame: AdaptiveGazeSample,
    elapsed: number,
    shorterEdge: number
  ) {
    const previous = this.lastFrame
    this.lastFrame = frame
    const current = frame.motion
    const prior = previous?.motion
    this.displayGain = 1
    if (
      !current ||
      !prior ||
      elapsed > 250 ||
      current.head.length !== prior.head.length
    ) {
      this.headSpeed = 0
      this.glanceUntil = -Infinity
      this.confidence = 0
      return null
    }
    const travel = Math.hypot(
      ...current.head.map((value, index) => value - prior.head[index]!)
    )
    this.headSpeed = Math.max(
      (travel * 40) / Math.max(20, elapsed),
      this.headSpeed * Math.exp(-elapsed / 150)
    )
    const irisX = prior.iris[0] - current.iris[0]
    const irisY = current.iris[1] - prior.iris[1]
    const irisChange = Math.hypot(irisX, irisY)
    const deltaX = frame.point[0] - previous.point[0]
    const deltaY = frame.point[1] - previous.point[1]
    const step = Math.hypot(deltaX, deltaY) / shorterEdge
    const threshold = 0.08 + 0.25 * travel
    let glance = travel > 0.06 && irisChange > threshold && step > threshold
    if (current.binocular && prior.binocular) {
      const risk = Math.min(
        1,
        Math.max(0, (current.binocular.rotation - 0.14) / 0.3)
      )
      const decay = Math.exp(-elapsed / 800)
      const weight = Math.exp(-4 * risk) * (1 - decay)
      this.confidence = this.confidence * decay + weight
      const disagreement = Math.hypot(
        current.binocular.difference[0] - prior.binocular.difference[0],
        current.binocular.difference[1] - prior.binocular.difference[1]
      )
      const onset = (travel < 0.04 ? 0.025 : 0.08) + 0.35 * travel
      const projection = irisX * deltaX + irisY * deltaY
      if (risk > 0) {
        glance =
          step > onset &&
          irisChange > onset &&
          disagreement < irisChange * 0.65 &&
          projection > 0.55 * irisChange * step * shorterEdge
        this.displayGain = Math.min(1, weight / (this.confidence * risk))
        if (
          !glance &&
          risk === 1 &&
          step > MIN_RELATIVE_STEP &&
          step < MIN_JUMP_RADIUS
        ) {
          const mismatch = Math.hypot(
            deltaX / shorterEdge - irisX,
            deltaY / shorterEdge - irisY,
            disagreement
          )
          if (mismatch < step * MAX_STEP_MISMATCH) {
            this.relativeStep = [deltaX, deltaY]
          }
        }
      }
    }
    if (glance) {
      this.glanceUntil =
        frame.timestamp + Math.min(230, Math.max(100, elapsed * 2))
    }
    if (frame.timestamp < this.glanceUntil) {
      this.displayGain = 1
      return 0.85
    }
    const moving = Math.min(1, (this.headSpeed - 0.06) / 0.28)
    if (moving <= 0) {
      return null
    }
    if (
      this.center &&
      step < MIN_RELATIVE_STEP &&
      Math.hypot(
        frame.point[0] / shorterEdge - this.center[0],
        frame.point[1] / shorterEdge - this.center[1]
      ) < 0.1
    ) {
      return -Math.expm1(-elapsed / PURSUIT_TIME_MS)
    }
    return -Math.expm1(-elapsed / (STABLE_POSITION_TIME_MS + moving * 460))
  }

  private fixationGain(point: Point, elapsed: number, innovation: number) {
    const threshold = Math.max(0.005, this.noise * 1.6)
    if (this.previous && this.center && innovation > threshold) {
      const previousDistance = Math.hypot(
        this.previous[0] - this.center[0],
        this.previous[1] - this.center[1]
      )
      const step = Math.hypot(
        point[0] - this.previous[0],
        point[1] - this.previous[1]
      )
      const consistent = step < Math.min(previousDistance, innovation) * 0.4
      if (previousDistance > threshold && consistent) {
        this.followingUntil = this.timestamp + PURSUIT_HOLD_MS
      }
    }
    this.previous = point
    if (this.timestamp <= this.followingUntil) {
      return -Math.expm1(-elapsed / PURSUIT_TIME_MS)
    }
    const age = this.timestamp - this.startedAt
    return Math.max(
      elapsed / (age + elapsed),
      -Math.expm1(-elapsed / FIXATION_TIME_MS)
    )
  }

  advance(
    sample: AdaptiveGazeSample,
    shorterEdge: number,
    webcam = false
  ): Point {
    const point: Point = [
      sample.point[0] / shorterEdge,
      sample.point[1] / shorterEdge,
    ]
    const elapsed = sample.timestamp - this.timestamp
    if (!this.center || elapsed < 0 || elapsed > MAX_HISTORY_GAP_MS) {
      this.reset()
      this.lastFrame = sample
      this.center = point
      this.timestamp = sample.timestamp
      this.startedAt = sample.timestamp
      return [...sample.point]
    }
    if (elapsed === 0) {
      return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
    }
    this.timestamp = sample.timestamp
    const dx = point[0] - this.center[0]
    const dy = point[1] - this.center[1]
    const innovation = Math.hypot(dx, dy)
    const gain = webcam ? this.movementGain(sample, elapsed, shorterEdge) : null
    if (gain !== null) {
      this.pending = null
      this.previous = null
      this.center = [this.center[0] + gain * dx, this.center[1] + gain * dy]
      return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
    }
    const gate = Math.min(
      MAX_JUMP_RADIUS,
      Math.max(MIN_JUMP_RADIUS, 2.5 * this.noise)
    )
    const stableGain = -Math.expm1(-elapsed / STABLE_POSITION_TIME_MS)
    if (innovation > gate) {
      const previous = this.pending
      this.previous = null
      if (webcam && !previous) {
        this.pending = point
        return [this.center[0] * shorterEdge, this.center[1] * shorterEdge]
      }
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
        this.startedAt = this.timestamp
        this.followingUntil = -Infinity
      } else {
        // Reject only the first isolated excursion. If fresh observations
        // continue disagreeing, follow them gradually instead of indefinitely
        // displaying an obsolete fixation (especially at low camera FPS).
        if (previous) {
          this.center = [
            this.center[0] + stableGain * dx,
            this.center[1] + stableGain * dy,
          ]
        }
        this.pending = point
      }
    } else {
      this.pending = null
      const positionAlpha = webcam
        ? this.fixationGain(point, elapsed, innovation)
        : stableGain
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
