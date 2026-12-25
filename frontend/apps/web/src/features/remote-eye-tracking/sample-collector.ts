import type { TargetCollectorOptions } from "./sample-collector.types"
import type {
  CalibrationSample,
  Point,
  RemoteObservation,
} from "./remote-eye-tracking.types"
import {
  SCREEN_CAPTURE_SETTLE_MS,
  SCREEN_FRAME_MAX_AGE_MS,
  SCREEN_ACCEPTED_FRAME_MAX_AGE_MS,
  SCREEN_FIXATION_HOLD,
} from "../tracking-calibration/screen-calibration-protocol"
export const REQUIRED_TARGET_SAMPLES = SCREEN_FIXATION_HOLD.minimumSamples
export const IR_PARTIAL_EYE_GRACE_MS = 250
/** Records synchronized eye + head observations; head motion is never averaged away. */
export class TargetCollector {
  readonly samples: CalibrationSample[] = []
  private lastTimestamp = -Infinity
  private pausedSince: number | null = null
  private excludedDurationMs = 0
  private target: Point
  private targetId: number
  private started: number
  private options: TargetCollectorOptions
  constructor(
    target: Point,
    targetId: number,
    started: number,
    options: TargetCollectorOptions = {
      minimumSamples: REQUIRED_TARGET_SAMPLES,
      minimumDurationMs: 0,
    }
  ) {
    this.options = options
    this.target = target
    this.targetId = targetId
    this.started = started
  }
  private clearSamples(): void {
    this.samples.length = 0
    this.pausedSince = null
    this.excludedDurationMs = 0
  }
  private get heldDurationMs(): number {
    const first = this.samples[0]?.observation.timestamp ?? 0
    const last = this.samples.at(-1)?.observation.timestamp ?? first
    return Math.max(0, last - first - this.excludedDurationMs)
  }
  private canPausePartialEye(
    observation: RemoteObservation | null,
    now: number
  ): boolean {
    const previous = this.samples.at(-1)?.observation
    const grace = Math.min(
      IR_PARTIAL_EYE_GRACE_MS,
      this.options.partialEyeGraceMs ?? 0
    )
    if (
      !observation ||
      !previous ||
      !Number.isFinite(grace) ||
      grace <= 0 ||
      observation.source === "video" ||
      observation.width !== previous.width ||
      observation.height !== previous.height ||
      !observation.reason ||
      observation.reason === "blink" ||
      observation.pose?.kind !== "face" ||
      observation.eyes.length !== 1 ||
      observation.eyeRegions?.length !== 2 ||
      !observation.eyes[0]!.center.every(Number.isFinite) ||
      !Number.isFinite(observation.eyes[0]!.radius) ||
      !(observation.eyes[0]!.radius > 0) ||
      !Number.isFinite(observation.timestamp) ||
      observation.timestamp < previous.timestamp ||
      observation.timestamp > now ||
      now - previous.timestamp > grace
    ) {
      return false
    }
    const vectors = observation.vectors
    return (
      vectors?.leftEye?.source === "ir-pupil" ||
      vectors?.rightEye?.source === "ir-pupil"
    )
  }
  add(observation: RemoteObservation | null, now: number): boolean {
    if (this.complete) {
      return false
    }
    if (
      !observation ||
      observation.source === "video" ||
      observation.timestamp < this.started + SCREEN_CAPTURE_SETTLE_MS ||
      now - observation.timestamp > SCREEN_ACCEPTED_FRAME_MAX_AGE_MS ||
      observation.timestamp > now ||
      observation.reason ||
      observation.quality < 0.45 ||
      !observation.feature?.length ||
      !observation.feature.every(Number.isFinite) ||
      !observation.pose
    ) {
      if (
        this.options.resetOnInvalid &&
        !this.canPausePartialEye(observation, now)
      ) {
        this.clearSamples()
      }
      return false
    }
    // Polling the same valid camera frame is not a break in fixation.
    if (observation.timestamp <= this.lastTimestamp) {
      return false
    }
    // New readings must be fresh. An accepted frame can remain visible while
    // slower inference processes its replacement, without advancing the hold.
    if (
      now - observation.timestamp >
      (this.options.maximumAgeMs ?? SCREEN_FRAME_MAX_AGE_MS)
    ) {
      if (this.options.resetOnInvalid) {
        this.clearSamples()
      }
      return false
    }
    this.lastTimestamp = observation.timestamp
    const acceptance = this.options.accepts?.(observation, this.samples) ?? true
    if (acceptance !== true) {
      if (acceptance === "pause") {
        this.pausedSince ??= this.samples.at(-1)?.observation.timestamp ?? null
      }
      if (acceptance !== "pause" && this.options.resetOnInvalid) {
        this.clearSamples()
      }
      return false
    }
    if (
      this.options.minimumDurationMs > 0 &&
      observation.timestamp -
        (this.samples.at(-1)?.observation.timestamp ?? observation.timestamp) >
        (this.options.maximumGapMs ?? SCREEN_FRAME_MAX_AGE_MS)
    ) {
      this.clearSamples()
    }
    if (this.pausedSince !== null) {
      this.excludedDurationMs += observation.timestamp - this.pausedSince
      this.pausedSince = null
    }
    this.samples.push({
      target: [...this.target],
      targetId: this.targetId,
      observation,
    })
    return true
  }
  get progress(): number {
    let elapsedProgress = 1
    if (this.options.minimumDurationMs > 0) {
      elapsedProgress = this.heldDurationMs / this.options.minimumDurationMs
    }
    let progress = Math.min(
      1,
      this.samples.length / this.options.minimumSamples,
      elapsedProgress
    )
    if (
      progress >= 1 &&
      this.options.canComplete &&
      !this.options.canComplete(this.samples)
    ) {
      progress = 0.95
    }
    return progress
  }
  get complete(): boolean {
    const first = this.samples[0]?.observation.timestamp
    const last = this.samples.at(-1)?.observation.timestamp
    return (
      first !== undefined &&
      last !== undefined &&
      this.samples.length >= this.options.minimumSamples &&
      this.heldDurationMs >= this.options.minimumDurationMs &&
      (!this.options.canComplete || this.options.canComplete(this.samples))
    )
  }
}
