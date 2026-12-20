import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import { GazeBubbleProcessor } from "../gaze-bubble/gaze-bubble"
import { fixationMedian } from "./ir-fixation-statistics"
import { SCREEN_ACCURACY_TARGETS } from "../tracking-calibration/screen-calibration"
import { SCREEN_FRAME_MAX_AGE_MS } from "../tracking-calibration/screen-calibration-protocol"
import { identifiableHeadMotionBasis } from "./head-motion-basis"
import {
  poseVector,
  webcamMotion,
  webcamTurn,
  turnAdjustment,
  applyWebcamDrift,
  predictRemoteGazeWithoutHeadCorrection,
} from "./calibration"
import type { CaptureViewport } from "./calibration-overlay.types"
import type {
  HeadCheckAxis,
  HeadCheckMovement,
  HeadCheckTarget,
  HeadCorrectionFitScore,
  HeadResidualSample,
  MotionTargetSample,
  RemoteHeadCorrection,
  RemoteMotionHold,
  WebcamDrift,
  DriftPair,
} from "./head-motion-calibration.types"
import type {
  CalibrationSample,
  HeadPose,
  Point,
  RemoteCalibration,
  RemoteObservation,
  WebcamHeadAngles,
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

export function motionGroups<T extends MotionTargetSample>(
  samples: T[]
): T[][] {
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

export const HEAD_CHECK_MOVEMENTS = {
  x: { label: "Sideways lean", cue: "Lean slowly to one side.", span: 0.025 },
  y: {
    label: "Vertical shift",
    cue: "Slowly sit taller or lower.",
    span: 0.025,
  },
  scale: {
    label: "Distance change",
    cue: "Lean slowly toward or away from the screen.",
    span: 0.06,
  },
  yaw: {
    label: "Head turn",
    cue: "Slowly turn your head to one side.",
    span: 0.06,
  },
  pitch: {
    label: "Nod",
    cue: "Slowly angle your chin up or down.",
    span: 0.06,
  },
  roll: {
    label: "Head tilt",
    cue: "Slowly tilt one ear toward your shoulder.",
    span: 0.06,
  },
} satisfies Record<HeadCheckAxis, HeadCheckMovement>

/** A stable center fixation supplies a neutral head orientation for this session. */
export function webcamHeadCenter(
  samples: CalibrationSample[]
): WebcamHeadAngles | null {
  const poses = samples.map((s) => s.observation.pose)
  if (
    !poses.length ||
    poses.some(
      (p) =>
        p?.kind !== "face" ||
        p.yaw === null ||
        p.pitch === null ||
        p.roll === null
    )
  ) {
    return null
  }
  const vectors = poses.map((p) => poseVector(p!))
  const axes = ["yaw", "pitch", "roll", "x", "y", "scale"] as const
  const center = axes.map((axis, index) => {
    const values = vectors.map((v) => v[index]!)
    if (
      !values.every(Number.isFinite) ||
      Math.max(...values) - Math.min(...values) >=
        HEAD_CHECK_MOVEMENTS[axis].span
    ) {
      return NaN
    }
    return median(values)
  })
  if (!center.every(Number.isFinite)) {
    return null
  }
  return { yaw: center[0]!, pitch: center[1]!, roll: center[2]! }
}

export const HEAD_CHECK_LOCATIONS: Point[] = [
  [0.5, 0.5],
  ...SCREEN_ACCURACY_TARGETS.filter(([x, y]) => x !== 0.5 || y !== 0.5),
]
export const HEAD_CHECK_PHASES = [
  { name: "neutral", durationMs: 2600, settleMs: 700 },
  { name: "move", durationMs: 2500, settleMs: 0 },
  { name: "hold", durationMs: 2200, settleMs: 350 },
] as const
export const HEAD_CHECK_TARGETS = HEAD_CHECK_LOCATIONS.flatMap((target) =>
  HEAD_CHECK_PHASES.map(() => target)
)

export const FREE_MOTION_PHASES = [
  HEAD_CHECK_PHASES[0],
  { name: "free", durationMs: 20000, settleMs: 0 },
  { name: "return", durationMs: 3000, settleMs: 1200 },
] as const

export const GAZE_SHIFT_PHASES = [
  { name: "shift", durationMs: 1500, settleMs: 0 },
] as const

export function gazeShiftTargets(width: number): Point[] {
  const step = Math.min(40 / width, 0.1)
  const targets: Point[] = []
  for (let block = 0; block < 2; block++) {
    targets.push([0.5, 0.5])
    const directions = [1, 1, -1, -1]
    const corners: Point[] = [
      [0.13, 0.32],
      [0.87, 0.32],
      [0.13, 0.68],
      [0.87, 0.68],
    ]
    while (corners.length) {
      const index = Math.floor(Math.random() * corners.length)
      const [horizontal, vertical] = corners.splice(index, 1)[0]!
      const direction = directions.splice(
        Math.floor(Math.random() * directions.length),
        1
      )[0]!
      const start = horizontal - (direction * step) / 2
      targets.push([start, vertical], [start + direction * step, vertical])
    }
  }
  return targets
}

function motionReadings(
  attempts: CalibrationSample[],
  viewport: CaptureViewport,
  project: (observation: RemoteObservation | null) => Point | null,
  useHeadMotion = true
) {
  const cursor = new GazeBubbleProcessor()
  const options = {
    ...viewport,
    profile: "remote-webcam" as const,
    stabilize: false,
    verified: false,
    errorRadiusPx: null,
  }
  return attempts.map(({ targetId, observation }) => {
    const pose = observation.pose
    const usable =
      !observation.reason &&
      observation.source !== "video" &&
      pose?.kind === "face"
    const projected = project(usable ? observation : null)
    const point = usable && projected?.every(Number.isFinite) ? projected : null
    const timestamp = observation.timestamp
    const sample = point && {
      point,
      timestamp,
      motion: useHeadMotion ? webcamMotion(observation) : undefined,
    }
    const cursorPoint =
      cursor.update(sample, options, timestamp)?.center ?? null
    return {
      cursorPoint,
      targetId,
      timing: observation.timing,
      timestamp: observation.timestamp,
      pose,
      point,
      reason: observation.reason,
      quality: observation.quality,
      singleEye: observation.singleRgbEye,
      aperture: observation.eyes.map((eye) => eye.apertureRatio),
      feature: observation.feature,
      basePoint: observation.basePoint,
      webcamDirection: observation.webcamDirection,
      lidAdjustment: observation.lidAdjustment,
    }
  })
}

function pixelDistance(viewport: CaptureViewport, point: Point, origin: Point) {
  return Math.hypot(
    (point[0] - origin[0]) * viewport.width,
    (point[1] - origin[1]) * viewport.height
  )
}

export function scoreGazeShifts(
  attempts: CalibrationSample[],
  viewport: CaptureViewport,
  project: (observation: RemoteObservation | null) => Point | null,
  useHeadMotion: boolean,
  locations: Point[],
  starts: number[]
) {
  const readings = motionReadings(attempts, viewport, project, useHeadMotion)
  const settleMs = 500
  const byTarget = locations.map(() => [] as typeof readings)
  for (const row of readings) {
    const start = starts[row.targetId]
    if (start !== undefined && row.timestamp >= start) {
      byTarget[row.targetId]?.push(row)
    }
  }
  const holds = byTarget.map((rows, index) =>
    rows.filter((row) => row.timestamp >= starts[index]! + settleMs)
  )
  const targets = locations.map((target, targetId) => {
    const startedAt = starts[targetId] ?? null
    const rows = byTarget[targetId]!
    const settled = holds[targetId]!
    const previous = locations[targetId - 1]
    const stepPx = previous ? pixelDistance(viewport, target, previous) : null
    function measure(key: "point" | "cursorPoint") {
      const points = settled.flatMap((row) => (row[key] ? [row[key]] : []))
      const errors = points.map((point) =>
        pixelDistance(viewport, point, target)
      )
      const prior =
        holds[targetId - 1]?.flatMap((row) => (row[key] ? [row[key]] : [])) ??
        []
      let responseErrorPx = null
      if (previous && points.length >= 3 && prior.length >= 3) {
        const before = fixationMedian(prior)
        const after = fixationMedian(points)
        responseErrorPx = pixelDistance(
          viewport,
          [after[0] - before[0], after[1] - before[1]],
          [target[0] - previous[0], target[1] - previous[1]]
        )
      }
      const arrival = stepPx
        ? rows.find(
            (row) =>
              row[key] &&
              pixelDistance(viewport, row[key], target) <= stepPx * 0.35
          )
        : null
      return {
        responseErrorPx,
        valid: errors.length,
        below100: errors.filter((error) => error < 100).length,
        maxErrorPx: errors.length ? Math.max(...errors) : null,
        firstHitMs:
          arrival && startedAt !== null ? arrival.timestamp - startedAt : null,
      }
    }
    return {
      targetId,
      target,
      startedAt,
      stepPx,
      attempted: settled.length,
      raw: measure("point"),
      cursor: measure("cursorPoint"),
    }
  })
  return { viewport, targets, readings, settleMs }
}

export function scoreFreeMotion(...inputs: Parameters<typeof motionReadings>) {
  const viewport = inputs[1]
  const distance = (point: Point, origin: Point) =>
    pixelDistance(viewport, point, origin)
  const axes = ["yaw", "pitch", "roll", "x", "y", "scale"] as const
  const readings = motionReadings(...inputs).map((row) => ({
    ...row,
    targetId: Math.floor(row.targetId / FREE_MOTION_PHASES.length),
    phase: FREE_MOTION_PHASES[row.targetId % FREE_MOTION_PHASES.length]!.name,
  }))
  const targets = HEAD_CHECK_LOCATIONS.map((target, targetId) => {
    const rows = readings.filter((row) => row.targetId === targetId)
    const center = (
      phase: "neutral" | "return",
      key: "point" | "cursorPoint" = "point"
    ) => {
      const points = rows.flatMap((row) =>
        row.phase === phase && row[key] ? [row[key]] : []
      )
      return points.length >= 5 ? fixationMedian(points) : null
    }
    const baseline = center("neutral")
    const returned = center("return")
    const motion = rows.filter((row) => row.phase === "free")
    const points = motion.flatMap((row) => (row.point ? [row.point] : []))
    const cursorPoints = motion.flatMap((row) =>
      row.cursorPoint ? [row.cursorPoint] : []
    )
    const p95 = (origin: Point | null, points: Point[]) => {
      if (!origin || points.length < 10) {
        return null
      }
      const ordered = points
        .map((point) => distance(point, origin))
        .sort((first, second) => first - second)
      return ordered[Math.ceil(ordered.length * 0.95) - 1]!
    }
    const coveredAxes = axes.filter((axis) => {
      const values = motion
        .flatMap((row) => {
          const value = row.pose?.[axis]
          if (!row.point || value == null) {
            return []
          }
          const coordinate = axis === "scale" ? Math.log(value) : value
          return Number.isFinite(coordinate) ? [coordinate] : []
        })
        .sort((first, second) => first - second)
      return (
        values.length >= 10 &&
        values[Math.floor(values.length * 0.95)]! -
          values[Math.floor(values.length * 0.05)]! >=
          HEAD_CHECK_MOVEMENTS[axis].span
      )
    })
    return {
      target,
      targetId,
      baseline,
      coveredAxes,
      attempted: motion.length,
      valid: points.length,
      driftP95Px: p95(baseline, points),
      errorP95Px: p95(target, points),
      cursorDriftP95Px: p95(center("neutral", "cursorPoint"), cursorPoints),
      cursorErrorP95Px: p95(target, cursorPoints),
      returnDriftPx: baseline && returned ? distance(returned, baseline) : null,
    }
  })
  return { viewport, phases: FREE_MOTION_PHASES, targets, readings }
}

export function fitWebcamTurn(
  report: ReturnType<typeof scoreFreeMotion>,
  bounds: RemoteCalibration["poseBounds"]
) {
  const { width, height } = report.viewport
  const groups = report.targets.map(({ targetId, target }) => {
    const rows = report.readings.filter(
      (row) => row.targetId === targetId && row.phase === "free"
    )
    const samples = rows.flatMap(({ point, pose, singleEye }) =>
      point && pose && !singleEye && pose.yaw !== null && pose.roll !== null
        ? [
            {
              turn: webcamTurn(pose, bounds),
              horizontal: (point[0] - target[0]) * width,
              vertical: point[1] - target[1],
            },
          ]
        : []
    )
    const mean =
      samples.reduce((sum, row) => sum + row.turn, 0) / samples.length
    const spread = samples.reduce((sum, row) => sum + (row.turn - mean) ** 2, 0)
    const gain =
      samples.length >= Math.max(40, rows.length * 0.75) &&
      spread >= samples.length * 0.08 ** 2
        ? -samples.reduce(
            (sum, row) => sum + (row.turn - mean) * row.vertical,
            0
          ) / spread
        : 0
    const error = (candidate: number) =>
      samples.reduce(
        (sum, row) =>
          sum +
          Math.hypot(
            row.horizontal,
            height * (row.vertical + turnAdjustment(candidate, row.turn))
          ),
        0
      ) / samples.length
    return { gain, error }
  })
  const gains = groups.map((group) => group.gain)
  const gain = Math.max(-1, Math.min(1, median(gains)))
  if (!gains.every((value) => value * Math.sign(gain) > 0.05)) {
    return null
  }
  let baseline = 0
  let heldOut = 0
  for (const [index, group] of groups.entries()) {
    const other = median(gains.filter((_, position) => position !== index))
    const before = group.error(0)
    const after = group.error(Math.max(-1, Math.min(1, other)))
    if (!(after < before && group.error(gain) < before)) {
      return null
    }
    baseline += before
    heldOut += after
  }
  return heldOut < baseline * 0.95 ? gain : null
}

function driftFromPairs(
  axis: HeadCheckAxis,
  pairs: DriftPair[]
): WebcamDrift | null {
  const reference = median(pairs.map((pair) => pair.reference))
  const travel = median(pairs.map((pair) => pair.travel))
  if (
    pairs.some(
      (pair) =>
        pair.travel * travel <= 0 ||
        Math.abs(pair.reference - reference) > Math.abs(travel) * 0.4
    )
  ) {
    return null
  }
  const component = (index: 0 | 1) =>
    travel *
    median(
      pairs.map((pair) => (pair.start[index] - pair.end[index]) / pair.travel)
    )
  const correction: Point = [component(0), component(1)]
  if (!(Math.hypot(...correction) <= 0.15)) {
    return null
  }
  return { axis, reference, travel, correction }
}

function validatedDrift(
  axis: HeadCheckAxis,
  pairs: DriftPair[],
  distance: (first: Point, second: Point) => number
) {
  if (pairs.length < 4) {
    return null
  }
  for (const pair of pairs) {
    const drift = driftFromPairs(
      axis,
      pairs.filter((other) => other !== pair)
    )
    if (!drift) {
      return null
    }
    const start = applyWebcamDrift(pair.start, pair.reference, drift)
    const end = applyWebcamDrift(pair.end, pair.reference + pair.travel, drift)
    const shift = distance(pair.start, pair.end)
    if (
      shift < 8 ||
      distance(start, end) > 0.8 * shift ||
      distance(end, pair.target) >= distance(pair.end, pair.target) ||
      distance(start, pair.target) > distance(pair.start, pair.target) + 5
    ) {
      return null
    }
    const gain = pair.moving.reduce(
      (sum, reading) =>
        sum +
        distance(reading.point, pair.target) -
        distance(
          applyWebcamDrift(reading.point, reading.value, drift),
          pair.target
        ),
      0
    )
    if (!(gain > 0)) {
      return null
    }
  }
  return driftFromPairs(axis, pairs)
}

export function scoreHeadMovementCheck(
  axis: HeadCheckAxis,
  attempts: CalibrationSample[],
  viewport: CaptureViewport,
  project: (observation: RemoteObservation) => Point | null
) {
  const { width, height } = viewport
  const distance = (a: Point, b: Point) =>
    Math.hypot((a[0] - b[0]) * width, (a[1] - b[1]) * height)
  const minimum = HEAD_CHECK_MOVEMENTS[axis].span
  const pairs: DriftPair[] = []
  const targets = HEAD_CHECK_LOCATIONS.map((target, index): HeadCheckTarget => {
    let attempted = 0
    let incompleteStage = false
    const stages = HEAD_CHECK_PHASES.map((_, phase) => {
      const samples = attempts.filter(
        (s) =>
          s.targetId === index * HEAD_CHECK_PHASES.length + phase &&
          s.target[0] === target[0] &&
          s.target[1] === target[1]
      )
      attempted += samples.length
      const readings = samples.flatMap(({ observation }) => {
        const { pose, timestamp } = observation
        if (
          !pose ||
          pose.kind !== "face" ||
          observation.singleRgbEye ||
          observation.reason ||
          observation.source === "video"
        ) {
          return []
        }
        const values = {
          x: pose.x,
          y: pose.y,
          yaw: pose.yaw,
          pitch: pose.pitch,
          roll: pose.roll,
          scale: Math.log(pose.scale),
        }
        if (
          !Object.values(values).every(Number.isFinite) ||
          !Number.isFinite(timestamp)
        ) {
          return []
        }
        const point = project(observation)
        return point?.every(Number.isFinite)
          ? [{ values, point, timestamp }]
          : []
      })
      if (!samples.length || readings.length / samples.length < 0.65) {
        incompleteStage = true
      }
      return readings
    })
    const valid = stages.reduce((n, s) => n + s.length, 0)
    const result: HeadCheckTarget = {
      target,
      status: "insufficient-data",
      validFraction: attempted ? valid / attempted : 0,
      driftPx: null,
      moveP95Px: null,
      heldErrorPx: null,
    }
    if (
      !(width > 0 && height > 0 && Number.isFinite(width + height)) ||
      incompleteStage ||
      stages.some(
        (s) =>
          s.length < 5 ||
          s.at(-1)!.timestamp - s[0]!.timestamp < 600 ||
          s.some(
            (r, i) =>
              i > 0 &&
              (r.timestamp <= s[i - 1]!.timestamp ||
                r.timestamp - s[i - 1]!.timestamp > SCREEN_FRAME_MAX_AGE_MS)
          )
      )
    ) {
      return result
    }
    const [neutral, move, held] = stages
    for (const hold of [neutral!, held!]) {
      for (const key of Object.keys(HEAD_CHECK_MOVEMENTS) as HeadCheckAxis[]) {
        const sorted = hold.map((r) => r.values[key]!).sort((a, b) => a - b)
        const span =
          sorted[Math.ceil(0.9 * (sorted.length - 1))]! -
          sorted[Math.floor(0.1 * (sorted.length - 1))]!
        if (span > HEAD_CHECK_MOVEMENTS[key].span) {
          return { ...result, status: "unsteady" }
        }
      }
    }
    const initial = median(neutral!.map((r) => r.values[axis]!))
    const change = median(held!.map((r) => r.values[axis]!)) - initial
    if (Math.abs(change) < minimum) {
      return { ...result, status: "movement-too-small" }
    }
    // A change occurring only after the move cue cannot qualify its error score.
    if (
      move!.filter((r) => (r.values[axis]! - initial) / change >= 0.5).length <
      2
    ) {
      return { ...result, status: "motion-missed" }
    }
    const startPoint = fixationMedian(neutral!.map((r) => r.point))
    const endPoint = fixationMedian(held!.map((r) => r.point))
    const isolated = (
      Object.keys(HEAD_CHECK_MOVEMENTS) as HeadCheckAxis[]
    ).every((key) => {
      if (key === axis) {
        return true
      }
      const delta =
        median(held!.map((reading) => reading.values[key]!)) -
        median(neutral!.map((reading) => reading.values[key]!))
      return (
        Math.abs(delta) / HEAD_CHECK_MOVEMENTS[key].span <
        Math.abs(change) / minimum
      )
    })
    if (isolated) {
      pairs.push({
        reference: initial,
        travel: change,
        start: startPoint,
        end: endPoint,
        target,
        moving: move!.map((reading) => ({
          point: reading.point,
          value: reading.values[axis]!,
        })),
      })
    }
    const errors = move!
      .map((r) => distance(r.point, target))
      .sort((a, b) => a - b)
    return {
      ...result,
      status: "measured",
      driftPx: distance(startPoint, endPoint),
      moveP95Px: errors[Math.ceil(errors.length * 0.95) - 1]!,
      heldErrorPx: distance(endPoint, target),
    }
  })
  return {
    axis,
    targets,
    viewport,
    candidate: validatedDrift(axis, pairs, distance),
  }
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
function correctionAtPose(
  model: RemoteHeadCorrection,
  pose: number[],
  point: Point
): Point {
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
  const atPose = (row: number[]) =>
    row.reduce((sum, value, axis) => sum + value * normalized[axis]!, 0)
  let correction = model.coefficients.map(atPose) as Point
  if (model.screenGradient) {
    // Training uses known fixations. Invert the forward distortion using only
    // the current camera estimate. Bound its norm so genuine eye motion stays observable.
    const gradient = model.screenGradient.map(atPose)
    const limit = Math.max(1, Math.hypot(...gradient) / 0.5)
    const [xx, xy, yx, yy] = gradient.map((value) => value / limit) as [
      number,
      number,
      number,
      number,
    ]
    const x = point[0] - 0.5
    const y = point[1] - 0.5
    const dx = correction[0] + xx * x + xy * y
    const dy = correction[1] + yx * x + yy * y
    const determinant = (1 - xx) * (1 - yy) - xy * yx
    correction = [
      ((1 - yy) * dx + xy * dy) / determinant,
      (yx * dx + (1 - xx) * dy) / determinant,
    ]
  }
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
  const correction = correctionAtPose(model, poseVector(pose), point)
  const corrected: Point = [point[0] + correction[0], point[1] + correction[1]]
  return corrected.every(Number.isFinite) ? corrected : null
}

function train(
  samples: HeadResidualSample[],
  reference: number[],
  observedAxes: number[],
  regularization: number,
  spatial: boolean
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
      target: sample.target,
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
  // The four peripheral holds are a quarter screen away from the center.
  const offsetScale = 4
  const rows = standardized.map((row, i) => {
    const projected = basis.map((direction) =>
      direction.reduce((sum, value, column) => sum + value * row[column]!, 0)
    )
    if (!spatial) {
      return projected
    }
    const [x, y] = centered[i]!.target
    return [
      ...projected,
      ...projected.map((v) => v * (x - 0.5) * offsetScale),
      ...projected.map((v) => v * (y - 0.5) * offsetScale),
    ]
  })
  const targets: Point[] = centered.map((sample) => [
    Math.sqrt(sample.weight) * sample.residual[0],
    Math.sqrt(sample.weight) * sample.residual[1],
  ])
  const penalty = Math.sqrt(regularization * groups.length)
  const featureCount = rows[0]!.length
  for (let column = 0; column < featureCount; column++) {
    rows.push(
      Array.from({ length: featureCount }, (_, index) =>
        index === column ? penalty : 0
      )
    )
    targets.push([0, 0])
  }
  const fitted = fitScreenCoordinates(rows, targets)
  if (!fitted) {
    return null
  }
  function expand(row: number[], block: number) {
    return MIN_POSE_SPANS.map((_, axis) => {
      const column = observedAxes.indexOf(axis)
      if (column < 0) {
        return 0
      }
      return basis.reduce(
        (sum, direction, component) =>
          sum + row[block * basis.length + component]! * direction[column]!,
        0
      )
    }).map((value) => (block === 0 ? value : value * offsetScale))
  }
  const coefficients = fitted.map((row) => expand(row, 0)) as [
    number[],
    number[],
  ]
  const model: RemoteHeadCorrection = {
    reference: [...reference],
    scale,
    coefficients,
    ...(spatial && {
      screenGradient: fitted.flatMap((row) => [expand(row, 1), expand(row, 2)]),
    }),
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
    .map((sample) =>
      Math.hypot(...correctionAtPose(model, sample.pose, sample.point))
    )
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
              model
                ? correctionAtPose(model, sample.pose, sample.point)
                : undefined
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
  const previousAxes = [
    ...(calibration.motionFit?.observedAxes ?? []),
    ...(calibration.headCorrection?.observedAxes ?? []),
  ]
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

/** A correction learned during head motion must also preserve the original eye-only grid. */
function preservesSpatialFixations(
  calibration: RemoteCalibration,
  candidate: RemoteHeadCorrection,
  grid: CalibrationSample[]
): boolean {
  for (const group of motionGroups(grid)) {
    let original = 0
    let corrected = 0
    let count = 0
    for (const { observation, target } of group) {
      const point = predictRemoteGazeWithoutHeadCorrection(
        calibration,
        observation
      )
      if (!point || !observation.pose) {
        continue
      }
      const before = calibration.headCorrection
        ? applyRemoteHeadCorrection(
            calibration.headCorrection,
            observation.pose,
            point
          )
        : point
      const after = applyRemoteHeadCorrection(
        candidate,
        observation.pose,
        point
      )
      if (!before || !after) {
        return false
      }
      original += (before[0] - target[0]) ** 2 + (before[1] - target[1]) ** 2
      corrected += (after[0] - target[0]) ** 2 + (after[1] - target[1]) ** 2
      count++
    }
    if (
      count &&
      Math.sqrt(corrected / count) > Math.sqrt(original / count) * 1.05 + 0.002
    ) {
      return false
    }
  }
  return true
}

export function fitRemoteHeadCorrection(
  calibration: RemoteCalibration,
  input: CalibrationSample[],
  grid: CalibrationSample[] = []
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
      point,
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
  const groups = motionGroups(samples)
  const temporalBlocks = remoteMotionBlocks(samples)
  const groupSizes = new Map(
    groups.map((group) => [group[0]!.target.join(","), group.length])
  )
  function crossValidate(
    folds: HeadResidualSample[][],
    regularization: number,
    spatial: boolean
  ): number {
    let total = 0
    for (const test of folds) {
      const heldOut = new Set(test)
      const fitted = train(
        samples.filter((s) => !heldOut.has(s)),
        reference,
        observedAxes,
        regularization,
        spatial
      )
      if (!fitted) {
        return Infinity
      }
      const rms = residualRms(test, fitted)
      if (rms > residualRms(test, previous) * 1.05 + 0.002) {
        return Infinity
      }
      total +=
        (rms ** 2 * test.length) / groupSizes.get(test[0]!.target.join(","))!
    }
    return Math.sqrt(total / groups.length)
  }
  function select(spatial: boolean): HeadCorrectionFitScore | null {
    let best: HeadCorrectionFitScore | null = null
    for (const regularization of spatial ? [0.01, 0.1] : [0.01, 0.1, 1, 10]) {
      let rms = crossValidate(temporalBlocks, regularization, spatial)
      if (spatial && Number.isFinite(rms)) {
        // Withhold the entire moving fixation to test the spatial gradient away from its training dots.
        rms = Math.max(rms, crossValidate(groups, regularization, true))
      }
      if (
        rms <= baselineRms * 0.75 &&
        rms <= activeBaselineRms * 0.75 &&
        activeBaselineRms - rms >= 0.003 &&
        (!best || rms < best.correctedRms)
      ) {
        best = { regularization, correctedRms: rms, spatial }
      }
    }
    return best
  }
  const translation = calibration.motionFit ? null : select(false)
  let best = translation
  if (
    calibration.mode === "webcam" &&
    calibration.poseKind === "face" &&
    groups.length === REMOTE_HEAD_TARGETS.length &&
    (!best || best.correctedRms > 0.003)
  ) {
    const spatial = select(true)
    if (
      spatial &&
      (!best || spatial.correctedRms < best.correctedRms * 0.9 - 0.001)
    ) {
      best = spatial
    }
  }
  if (!best) {
    return null
  }
  function install(score: HeadCorrectionFitScore): RemoteCalibration | null {
    const headCorrection = train(
      samples,
      reference,
      observedAxes,
      score.regularization,
      score.spatial
    )
    if (
      !headCorrection ||
      (score.spatial &&
        !preservesSpatialFixations(calibration, headCorrection, grid))
    ) {
      return null
    }
    headCorrection.baselineRms = baselineRms
    headCorrection.correctedRms = score.correctedRms
    return { ...calibration, headCorrection }
  }
  return (
    install(best) ?? (best.spatial && translation ? install(translation) : null)
  )
}
