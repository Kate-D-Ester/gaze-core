import { GazeBubbleProcessor } from "../gaze-bubble/gaze-bubble"
import { fixationMedian } from "./ir-fixation-statistics"
import { SCREEN_ACCURACY_TARGETS } from "../tracking-calibration/screen-calibration"
import { poseVector, webcamMotion } from "./calibration"
import type { CaptureViewport } from "./calibration-overlay.types"
import type {
  HeadCheckAxis,
  HeadCheckMovement,
  RemoteHeadCorrection,
} from "./head-motion-calibration.types"
import type {
  CalibrationSample,
  Point,
  RemoteObservation,
  WebcamHeadAngles,
} from "./remote-eye-tracking.types"

// Motion observations are labels at the same visible fixation target,
// not an uninterrupted fixation. A longer outage still starts a new hold.
export const IR_HEAD_FRAME_MAX_GAP_MS = 2000
export const MIN_POSE_SPANS = [0.03, 0.03, 0.03, 0.01, 0.01, 0.03]

export const REMOTE_HEAD_TARGETS: Point[] = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.25],
  [0.75, 0.75],
  [0.25, 0.75],
]
export function median(values: number[]): number {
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

export function bounds(poses: number[][]): RemoteHeadCorrection["poseBounds"] {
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
