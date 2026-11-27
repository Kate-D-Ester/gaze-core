import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import { identifiableHeadMotionBasis } from "./head-motion-basis"
import {
  poseVector,
  predictRemoteGazeWithoutHeadCorrection,
} from "./calibration"
import type {
  HeadCorrectionFitScore,
  HeadResidualSample,
  MotionTargetSample,
  RemoteHeadCorrection,
  RemoteMotionHold,
} from "./head-motion-calibration.types"
import type {
  CalibrationSample,
  HeadPose,
  Point,
  RemoteCalibration,
} from "./remote-eye-tracking.types"

export const MIN_HEAD_CORRECTION_SAMPLES = 48
// Motion observations are labels at the same visible fixation target,
// not an uninterrupted fixation. A longer outage still starts a new hold.
export const IR_HEAD_FRAME_MAX_GAP_MS = 2000
const MIN_DURATION_MS = 2000
// An axis must move enough to identify its slope. Other axes can remain still.
const MIN_POSE_SPANS = [0.03, 0.03, 0.03, 0.01, 0.01, 0.03]
const TEMPORAL_BLOCKS = 4
// Bound synchronous fitting cost as well as persisted pose support.
const MAX_MOTION_SAMPLES = 600

export const REMOTE_HEAD_TARGETS: Point[] = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.25],
  [0.75, 0.75],
  [0.25, 0.75],
]

function motionGroups<T extends MotionTargetSample>(samples: T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const sample of samples) {
    const key = sample.target.join(",")
    const group = groups.get(key) ?? []
    group.push(sample)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Every location has its own contiguous validation blocks, regardless of FPS. */
export function remoteMotionBlocks<T extends MotionTargetSample>(
  samples: T[]
): T[][] {
  return motionGroups(samples).flatMap((group) =>
    Array.from({ length: TEMPORAL_BLOCKS }, (_, block) =>
      group.slice(
        Math.floor((block * group.length) / TEMPORAL_BLOCKS),
        Math.floor(((block + 1) * group.length) / TEMPORAL_BLOCKS)
      )
    )
  )
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2
}

function bounds(poses: number[][]): RemoteHeadCorrection["poseBounds"] {
  return {
    min: MIN_POSE_SPANS.map((_, axis) =>
      Math.min(...poses.map((pose) => pose[axis]!))
    ),
    max: MIN_POSE_SPANS.map((_, axis) =>
      Math.max(...poses.map((pose) => pose[axis]!))
    ),
  }
}

/** Require movement in the axes this camera can measure, within one fixation. */
export function hasRemoteHeadMotionCoverage(
  samples: CalibrationSample[]
): boolean {
  if (
    samples.length < 2 ||
    samples.some(
      (sample) =>
        !sample.observation.pose ||
        sample.observation.pose.kind !== samples[0]!.observation.pose?.kind
    )
  ) {
    return false
  }
  const observed = bounds(
    samples.map((sample) => poseVector(sample.observation.pose!))
  )
  const firstAxis =
    samples[0]!.observation.pose!.kind === "eye-reference" ? 3 : 0
  return MIN_POSE_SPANS.every(
    (minimum, axis) =>
      axis < firstAxis || observed.max[axis]! - observed.min[axis]! >= minimum
  )
}

/** The live protocol requires all five complete holds; legacy replay is separate. */
export function isCompleteRemoteHeadCapture(
  calibration: RemoteCalibration,
  input: CalibrationSample[],
  minimumDurationMs: number
): boolean {
  const hold = collectRemoteHeadHold(calibration, input)
  if (!hold) {
    return false
  }
  const groups = motionGroups(hold.samples)
  return (
    groups.length === REMOTE_HEAD_TARGETS.length &&
    groups.every(
      (group) =>
        group.at(-1)!.observation.timestamp - group[0]!.observation.timestamp >=
          minimumDurationMs && hasRemoteHeadMotionCoverage(group)
    )
  )
}

/** Bound extrapolation without changing the direction of coupled head motion. */
function correctionAtPose(model: RemoteHeadCorrection, pose: number[]): Point {
  const delta = pose.map((value, axis) => value - model.reference[axis]!)
  let supportScale = 1
  for (const axis of model.observedAxes) {
    const margin =
      0.15 * (model.poseBounds.max[axis]! - model.poseBounds.min[axis]!)
    const low =
      Math.min(0, model.poseBounds.min[axis]! - model.reference[axis]!) - margin
    const high =
      Math.max(0, model.poseBounds.max[axis]! - model.reference[axis]!) + margin
    const value = delta[axis]!
    if (value < low) {
      supportScale = Math.min(supportScale, low / value)
    } else if (value > high) {
      supportScale = Math.min(supportScale, high / value)
    }
  }
  const normalized = delta.map(
    (value, axis) => (supportScale * value) / model.scale[axis]!
  )
  const correction = model.coefficients.map((row) =>
    row.reduce((sum, value, axis) => sum + value * normalized[axis]!, 0)
  ) as Point
  const magnitude = Math.hypot(...correction)
  if (magnitude > model.maxCorrection) {
    const factor = model.maxCorrection / magnitude
    return [correction[0] * factor, correction[1] * factor]
  }
  return correction
}

export function applyRemoteHeadCorrection(
  model: RemoteHeadCorrection,
  pose: HeadPose,
  point: Point
): Point | null {
  const correction = correctionAtPose(model, poseVector(pose))
  const corrected: Point = [point[0] + correction[0], point[1] + correction[1]]
  return corrected.every(Number.isFinite) ? corrected : null
}

function train(
  samples: HeadResidualSample[],
  reference: number[],
  observedAxes: number[],
  regularization: number
): RemoteHeadCorrection | null {
  const poseBounds = bounds(samples.map((sample) => sample.pose))
  const groups = motionGroups(samples)
  // A fixation can have its own static bias and resting pose. Only changes
  // within that fixation identify a motion slope; between-target offsets do not.
  const centered = groups.flatMap((group) => {
    const mean = MIN_POSE_SPANS.map(
      (_, axis) =>
        group.reduce((sum, sample) => sum + sample.pose[axis]!, 0) /
        group.length
    )
    const residualMean = [0, 1].map(
      (axis) =>
        group.reduce((sum, sample) => sum + sample.residual[axis]!, 0) /
        group.length
    )
    return group.map((sample) => ({
      pose: sample.pose.map((value, axis) => value - mean[axis]!),
      residual: sample.residual.map(
        (value, axis) => value - residualMean[axis]!
      ) as Point,
      weight: 1 / group.length,
    }))
  })
  const scale = MIN_POSE_SPANS.map((minimumSpan, axis) => {
    const variance =
      centered.reduce(
        (sum, sample) => sum + sample.weight * sample.pose[axis]! ** 2,
        0
      ) / groups.length
    return Math.max(Math.sqrt(variance), minimumSpan / 4)
  })
  if (
    observedAxes.some(
      (axis) =>
        poseBounds.max[axis]! - poseBounds.min[axis]! < MIN_POSE_SPANS[axis]!
    )
  ) {
    return null
  }
  // Only slopes are applied, anchored at the frozen spatial pose.
  const standardized = centered.map((sample) =>
    observedAxes.map(
      (axis) => (Math.sqrt(sample.weight) * sample.pose[axis]!) / scale[axis]!
    )
  )
  const basis = identifiableHeadMotionBasis(standardized)
  if (!basis.length) {
    return null
  }
  const rows = standardized.map((row) =>
    basis.map((direction) =>
      direction.reduce((sum, value, column) => sum + value * row[column]!, 0)
    )
  )
  const targets: Point[] = centered.map((sample) => [
    Math.sqrt(sample.weight) * sample.residual[0],
    Math.sqrt(sample.weight) * sample.residual[1],
  ])
  const penalty = Math.sqrt(regularization * groups.length)
  for (let column = 0; column < basis.length; column++) {
    rows.push(basis.map((_, index) => (index === column ? penalty : 0)))
    targets.push([0, 0])
  }
  const fitted = fitScreenCoordinates(rows, targets)
  if (!fitted) {
    return null
  }
  const coefficients = fitted.map((row) =>
    MIN_POSE_SPANS.map((_, axis) => {
      const column = observedAxes.indexOf(axis)
      if (column < 0) {
        return 0
      }
      return basis.reduce(
        (sum, direction, component) =>
          sum + row[component]! * direction[column]!,
        0
      )
    })
  ) as [number[], number[]]
  const model: RemoteHeadCorrection = {
    reference: [...reference],
    scale,
    coefficients,
    observedAxes: [...observedAxes],
    poseSamples: samples.map((sample) => sample.pose),
    poseBounds,
    regularization,
    baselineRms: 0,
    correctedRms: 0,
    sampleCount: samples.length,
    durationMs: groups.reduce(
      (sum, group) => sum + group.at(-1)!.timestamp - group[0]!.timestamp,
      0
    ),
    maxCorrection: 0.25,
  }
  const magnitudes = samples
    .map((sample) => Math.hypot(...correctionAtPose(model, sample.pose)))
    .sort((left, right) => left - right)
  model.maxCorrection = Math.min(
    0.25,
    Math.max(
      0.01,
      magnitudes[Math.floor(0.95 * (magnitudes.length - 1))]! * 1.25
    )
  )
  return model
}

function squaredError(sample: HeadResidualSample, correction?: Point): number {
  return (
    (sample.residual[0] - (correction?.[0] ?? 0)) ** 2 +
    (sample.residual[1] - (correction?.[1] ?? 0)) ** 2
  )
}

function residualRms(
  samples: HeadResidualSample[],
  model?: RemoteHeadCorrection
): number {
  const groups = motionGroups(samples)
  return Math.sqrt(
    groups.reduce(
      (total, group) =>
        total +
        group.reduce(
          (sum, sample) =>
            sum +
            squaredError(
              sample,
              model ? correctionAtPose(model, sample.pose) : undefined
            ),
          0
        ) /
          group.length,
      0
    ) / groups.length
  )
}

/**
 * Keep each instructed fixation separate. Legacy center-only captures remain
 * replayable; a multi-target capture must contain every instructed location.
 */
export function collectRemoteHeadHold(
  calibration: RemoteCalibration,
  input: CalibrationSample[]
): RemoteMotionHold | null {
  const maximumGapMs =
    calibration.mode === "ir" ? IR_HEAD_FRAME_MAX_GAP_MS : 500
  if (
    input.length < MIN_HEAD_CORRECTION_SAMPLES ||
    input.some(
      (sample) =>
        !REMOTE_HEAD_TARGETS.some(
          (target) =>
            sample.target.length === 2 &&
            target.every((value, axis) => value === sample.target[axis])
        )
    ) ||
    !calibration.poseSamples.length
  ) {
    return null
  }
  const samples: CalibrationSample[] = []
  const timestamps = new Set<number>()
  for (const sample of input) {
    const timestamp = sample.observation.timestamp
    if (!Number.isFinite(timestamp) || timestamps.has(timestamp)) {
      continue
    }
    timestamps.add(timestamp)
    const point = predictRemoteGazeWithoutHeadCorrection(
      calibration,
      sample.observation
    )
    if (!point || sample.observation.source === "video") {
      continue
    }
    samples.push(sample)
  }
  let groups = motionGroups(samples)
  const inputGroups = new Map(
    motionGroups(input).map((group) => [group[0]!.target.join(","), group])
  )
  const legacyCenter = inputGroups.size === 1 && inputGroups.has("0.5,0.5")
  if (
    samples.length < MIN_HEAD_CORRECTION_SAMPLES ||
    (!legacyCenter && groups.length !== REMOTE_HEAD_TARGETS.length) ||
    groups.some(
      (group, index) =>
        index > 0 &&
        group[0]!.observation.timestamp <=
          groups[index - 1]!.at(-1)!.observation.timestamp
    ) ||
    // IR pupil loss is intermittent even with a visible face. Count and time
    // continuity below qualify the usable hold; invalid frames never train it.
    groups.some(
      (group) =>
        group.length < MIN_HEAD_CORRECTION_SAMPLES ||
        group.at(-1)!.observation.timestamp - group[0]!.observation.timestamp <
          MIN_DURATION_MS ||
        (calibration.mode !== "ir" &&
          group.length / inputGroups.get(group[0]!.target.join(","))!.length <
            0.8) ||
        group.some(
          (sample, index) =>
            index > 0 &&
            sample.observation.timestamp -
              group[index - 1]!.observation.timestamp >
              maximumGapMs
        )
    ) ||
    samples.some(
      (sample, index) =>
        index > 0 &&
        sample.observation.timestamp <=
          samples[index - 1]!.observation.timestamp
    )
  ) {
    return null
  }
  // Qualify continuity and availability before reducing high-FPS captures.
  // Keep each hold's endpoints and evenly spaced frames, within profile limits.
  const maximumPerTarget = Math.floor(MAX_MOTION_SAMPLES / groups.length)
  groups = groups.map((group) =>
    group.length <= maximumPerTarget
      ? group
      : Array.from(
          { length: maximumPerTarget },
          (_, index) =>
            group[
              Math.floor((index * (group.length - 1)) / (maximumPerTarget - 1))
            ]!
        )
  )
  const holdBounds = groups.map((group) =>
    bounds(group.map((sample) => poseVector(sample.observation.pose!)))
  )
  const observedAxes = MIN_POSE_SPANS.flatMap((minimumSpan, axis) =>
    holdBounds.every(
      (poseBounds) =>
        poseBounds.max[axis]! - poseBounds.min[axis]! >= minimumSpan
    )
      ? [axis]
      : []
  )
  if (!observedAxes.length) {
    return null
  }
  const previousAxes =
    calibration.motionFit?.observedAxes ??
    calibration.headCorrection?.observedAxes ??
    []
  if (previousAxes.some((axis) => !observedAxes.includes(axis))) {
    return null
  }
  return {
    samples: groups.flat(),
    observedAxes,
    durationMs: groups.reduce(
      (sum, group) =>
        sum +
        group.at(-1)!.observation.timestamp -
        group[0]!.observation.timestamp,
      0
    ),
  }
}

export function fitRemoteHeadCorrection(
  calibration: RemoteCalibration,
  input: CalibrationSample[]
): RemoteCalibration | null {
  const hold = collectRemoteHeadHold(calibration, input)
  if (!hold) {
    return null
  }
  const { observedAxes } = hold
  const previous = calibration.headCorrection
  const samples: HeadResidualSample[] = hold.samples.map((sample) => {
    const point = predictRemoteGazeWithoutHeadCorrection(
      calibration,
      sample.observation
    )!
    return {
      target: sample.target,
      timestamp: sample.observation.timestamp,
      pose: poseVector(sample.observation.pose!),
      residual: [sample.target[0] - point[0], sample.target[1] - point[1]],
    }
  })
  const reference = MIN_POSE_SPANS.map((_, axis) =>
    median(calibration.poseSamples.map((pose) => pose[axis]!))
  )
  if (!reference.every(Number.isFinite)) {
    return null
  }
  const baselineRms = residualRms(samples)
  const activeBaselineRms = residualRms(samples, previous)
  if (
    !Number.isFinite(activeBaselineRms) ||
    activeBaselineRms < 0.01 ||
    baselineRms < 0.01
  ) {
    return null
  }
  const groupSizes = new Map(
    motionGroups(samples).map((group) => [
      group[0]!.target.join(","),
      group.length,
    ])
  )
  let best: HeadCorrectionFitScore | null = null
  for (const regularization of [0.01, 0.1, 1, 10]) {
    let totalError = 0
    let supported = true
    const blocks = remoteMotionBlocks(samples)
    for (const heldOut of blocks) {
      const excluded = new Set(heldOut)
      const model = train(
        samples.filter((sample) => !excluded.has(sample)),
        reference,
        observedAxes,
        regularization
      )
      if (!model) {
        supported = false
        break
      }
      const baseline = heldOut.reduce(
        (sum, sample) =>
          sum +
          squaredError(
            sample,
            previous ? correctionAtPose(previous, sample.pose) : undefined
          ),
        0
      )
      const corrected = heldOut.reduce(
        (sum, sample) =>
          sum + squaredError(sample, correctionAtPose(model, sample.pose)),
        0
      )
      // A good aggregate cannot hide a harmful time block.
      if (
        Math.sqrt(corrected / heldOut.length) >
        Math.sqrt(baseline / heldOut.length) * 1.05 + 0.002
      ) {
        supported = false
        break
      }
      totalError += corrected / groupSizes.get(heldOut[0]!.target.join(","))!
    }
    const correctedRms = Math.sqrt(totalError / groupSizes.size)
    if (
      supported &&
      Number.isFinite(correctedRms) &&
      (!best || correctedRms < best.correctedRms)
    ) {
      best = { regularization, correctedRms }
    }
  }
  if (
    !best ||
    best.correctedRms > baselineRms * 0.75 ||
    best.correctedRms > activeBaselineRms * 0.75 ||
    activeBaselineRms - best.correctedRms < 0.003
  ) {
    return null
  }
  const headCorrection = train(
    samples,
    reference,
    observedAxes,
    best.regularization
  )
  if (!headCorrection) {
    return null
  }
  headCorrection.baselineRms = baselineRms
  headCorrection.correctedRms = best.correctedRms
  return { ...calibration, headCorrection }
}
