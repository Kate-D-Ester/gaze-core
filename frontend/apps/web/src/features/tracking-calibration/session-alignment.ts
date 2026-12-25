import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import { applyAffineMapping } from "../eye-tracking/calibration-mapping"
import { fixationMedian } from "../remote-eye-tracking/ir-fixation-statistics"
import {
  SCREEN_COMFORTABLE_HOLD,
  SCREEN_FRAME_MAX_AGE_MS,
  SCREEN_VALIDATION_HOLD,
} from "./screen-calibration-protocol"
import type { ScreenCalibrationHold } from "./screen-calibration-protocol.types"
import { evaluateValidation, validationTargetKey } from "./validation-metrics"
import type {
  ValidationReading,
  ValidationAccuracy,
  ValidationMetrics,
  ValidationTargetMetrics,
  ValidationViewport,
} from "./validation-metrics.types"
import type {
  AreaCorrections,
  AreaFitDecision,
  AreaFitResult,
  RefinementScope,
  ScreenArea,
  AlignmentMethod,
  AlignmentPoint,
  AlignmentSample,
  CenterCheckIssue,
  CenterRecenterResult,
  PersonalResidualResult,
  ReturnCheckResult,
  SessionAlignment,
} from "./session-alignment.types"
export const RECENTER_TARGETS: AlignmentPoint[] = [[0.5, 0.5]]
export const RECENTER_HOLD = {
  ...SCREEN_COMFORTABLE_HOLD,
  minimumSamples: 8,
  resetOnInvalid: true,
}
export const AREA_REFINEMENT_HOLD = {
  ...SCREEN_VALIDATION_HOLD,
  resetOnInvalid: true,
}
function recentHold<T>(
  samples: T[],
  timestamp: (sample: T) => number,
  { minimumSamples, minimumDurationMs }: ScreenCalibrationHold
): T[] {
  const last = samples.at(-1)
  if (last === undefined) {
    return samples
  }
  const latestStart = timestamp(last) - minimumDurationMs
  const start = Math.min(
    samples.findLastIndex((sample) => timestamp(sample) <= latestStart),
    samples.length - minimumSamples
  )
  return start > 0 ? samples.slice(start) : samples
}
/** Use the latest full dwell so early movement does not spoil a steady hold. */
export function recentCenterHold<T>(
  samples: T[],
  timestamp: (sample: T) => number
) {
  return recentHold(samples, timestamp, RECENTER_HOLD)
}
export function recentAreaHold<T>(
  samples: T[],
  timestamp: (sample: T) => number
): T[] {
  const hold = recentHold(samples, timestamp, AREA_REFINEMENT_HOLD)
  return hold.length >= AREA_REFINEMENT_HOLD.minimumSamples &&
    timestamp(hold.at(-1)!) - timestamp(hold[0]!) >=
      AREA_REFINEMENT_HOLD.minimumDurationMs
    ? hold
    : []
}

/** A center fixation can identify a translation for this session. */
export function evaluateCenterRecenter(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  offset: AlignmentPoint,
  areas: AreaCorrections = {},
  reference: ValidationReading[] = []
): CenterRecenterResult {
  const { width, height } = viewport
  const diagonal = Math.hypot(width, height)
  if (
    !Number.isFinite(diagonal) ||
    width <= 0 ||
    height <= 0 ||
    !offset.every(Number.isFinite)
  ) {
    return { status: "unstable", reason: "mapping" }
  }
  if (readings.length < RECENTER_HOLD.minimumSamples) {
    return { status: "unstable", reason: "insufficient-frames" }
  }

  const points: AlignmentPoint[] = []
  let previous = readings[0]!.timestamp
  for (const reading of readings) {
    const gap = reading.timestamp - previous
    if (
      reading.reason ||
      !reading.point?.every(Number.isFinite) ||
      reading.target[0] !== 0.5 ||
      reading.target[1] !== 0.5 ||
      !Number.isFinite(gap) ||
      (points.length > 0 && gap <= 0) ||
      gap > SCREEN_FRAME_MAX_AGE_MS
    ) {
      return { status: "unstable", reason: "insufficient-frames" }
    }
    points.push(reading.point)
    previous = reading.timestamp
  }
  if (previous - readings[0]!.timestamp < RECENTER_HOLD.minimumDurationMs) {
    return { status: "unstable", reason: "insufficient-frames" }
  }
  function correctedFixation(delta: AlignmentPoint): AlignmentPoint | null {
    const displayed = points.map(([x, y], index) =>
      applyAreaCorrections(
        [x + delta[0], y + delta[1]],
        areas,
        readings[index]!.areaWeight
      )!
    )
    const [x, y] = fixationMedian(displayed)
    const jitter = Math.sqrt(
      displayed.reduce(
        (sum, p) =>
          sum + ((p[0] - x) * width) ** 2 + ((p[1] - y) * height) ** 2,
        0
      ) / displayed.length
    )
    return jitter <= Math.max(8, diagonal * 0.015) ? [x, y] : null
  }
  const initial = correctedFixation([0, 0])
  if (!initial) {
    return { status: "unstable", reason: "variable-estimate" }
  }
  const shiftPixels = Math.hypot(
    (0.5 - initial[0]) * width,
    (0.5 - initial[1]) * height
  )
  if (shiftPixels <= 1) {
    return { status: "aligned", fixation: initial }
  }

  const referenceCenter = reference.length
    ? scoreAreaReadings(
        reference.filter(({ target: [x, y] }) => x === 0.5 && y === 0.5),
        viewport,
        areas
      )[0]
    : undefined
  const referenceBias = referenceCenter?.biasPixels
  // Earlier corner readings can check a persistent center error. A change
  // at the center since that check can indicate a new tracking position.
  const comparableReference =
    referenceBias &&
    referenceCenter.sampleCount >= AREA_REFINEMENT_HOLD.minimumSamples &&
    referenceCenter.validFraction >= 0.9 &&
    Math.hypot(
      (initial[0] - 0.5) * width - referenceBias[0],
      (initial[1] - 0.5) * height - referenceBias[1]
    ) <= Math.max(8, diagonal * 0.015)

  // Region corrections fade at the center. Start with the median base fixation,
  // then verify the actual, region-corrected readings under the proposed offset.
  const [x, y] = fixationMedian(points)
  const delta: AlignmentPoint = [0.5 - x, 0.5 - y]
  for (let attempt = 0; attempt < 4; attempt++) {
    const next: AlignmentPoint = [offset[0] + delta[0], offset[1] + delta[1]]
    if (next.some((value) => Math.abs(value) > 1)) {
      return { status: "too-far" }
    }
    const fixation = correctedFixation(delta)
    if (!fixation) {
      break
    }
    const [dx, dy] = [0.5 - fixation[0], 0.5 - fixation[1]]
    if (Math.hypot(dx * width, dy * height) <= 1) {
      if (
        comparableReference &&
        referenceCheckIssue(reference, viewport, areas, areas, delta)
      ) {
        return { status: "unstable", reason: "area-checks" }
      }
      return { status: "adjusted", offset: next, shiftPixels, fixation }
    }
    delta[0] += dx
    delta[1] += dy
  }
  return { status: "unstable", reason: "mapping" }
}
export const RETURN_CHECK_TARGETS: AlignmentPoint[] = [
  [0.3, 0.35],
  [0.7, 0.35],
  [0.5, 0.7],
]
export const PERSONAL_RESIDUAL_TARGETS: AlignmentPoint[] = [
  [0.5, 0.5],
  [0.2, 0.2],
  [0.8, 0.2],
  [0.8, 0.8],
  [0.2, 0.8],
]
function averageTargets(samples: AlignmentSample[]): AlignmentSample[] {
  const groups = new Map<string, AlignmentSample[]>()
  let timestamp = -Infinity
  for (const sample of samples) {
    if (
      ![...sample.predicted, ...sample.target, sample.timestamp].every(
        Number.isFinite
      ) ||
      sample.timestamp <= timestamp
    ) {
      continue
    }
    timestamp = sample.timestamp
    const key = validationTargetKey(sample)
    const group = groups.get(key) ?? []
    group.push(sample)
    groups.set(key, group)
  }
  return Array.from(groups.values(), (group) => {
    const predicted: AlignmentPoint = [0, 0]
    for (const sample of group) {
      predicted[0] += sample.predicted[0] / group.length
      predicted[1] += sample.predicted[1] / group.length
    }
    return { ...group[0]!, predicted }
  })
}
export function fitSessionAlignment(
  samples: AlignmentSample[],
  method: AlignmentMethod
): SessionAlignment | null {
  const targets = averageTargets(samples)
  if (!targets.length) {
    return null
  }
  if (method === "translation") {
    const offset: AlignmentPoint = [0, 0]
    for (const sample of targets) {
      offset[0] += (sample.target[0] - sample.predicted[0]) / targets.length
      offset[1] += (sample.target[1] - sample.predicted[1]) / targets.length
    }
    if (offset.some((value) => Math.abs(value) > 1)) {
      return null
    }
    return { method, offset, targetCount: targets.length, verified: false }
  }
  if (targets.length < 3) {
    return null
  }
  const solution = fitScreenCoordinates(
    targets.map((sample) => [1, ...sample.predicted]),
    targets.map((sample) => sample.target)
  )
  if (!solution) {
    return null
  }
  return {
    method,
    coefficients: solution,
    targetCount: targets.length,
    verified: false,
  }
}
export function applySessionAlignment(
  point: AlignmentPoint,
  alignment: SessionAlignment
): AlignmentPoint | null {
  if (!point.every(Number.isFinite)) {
    return null
  }
  if (alignment.method === "affine") {
    return applyAffineMapping(alignment.coefficients, point)
  }
  return [point[0] + alignment.offset[0], point[1] + alignment.offset[1]]
}
function fitValidationTargets(
  readings: ValidationReading[],
  targets: ValidationTargetMetrics[],
  method: AlignmentMethod
) {
  const training: AlignmentSample[] = []
  const fittingKeys = new Set(targets.map(validationTargetKey))
  for (const reading of readings) {
    if (
      !reading.point ||
      reading.reason ||
      !fittingKeys.has(validationTargetKey(reading))
    ) {
      continue
    }
    training.push({
      predicted: reading.point,
      target: reading.target,
      targetId: reading.targetId,
      timestamp: reading.timestamp,
    })
  }
  return fitSessionAlignment(training, method)
}

function scoreAlignment(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  alignment: SessionAlignment
) {
  return evaluateValidation(
    readings.map((reading) => ({
      ...reading,
      point: alignGazePoint(reading.point, alignment),
    })),
    viewport
  )
}

function allTargetsWithinTolerance(
  metrics: ValidationMetrics,
  viewport: ValidationViewport
) {
  const tolerance = Math.max(
    25,
    Math.hypot(viewport.width, viewport.height) * 0.025
  )
  return metrics.targets.every(
    (target) => target.rmsPixels !== null && target.rmsPixels <= tolerance
  )
}

/** Fit an offset on two target groups; the third group never participates in fitting. */
export function evaluateReturnCheck(
  readings: ValidationReading[],
  viewport: ValidationViewport
): ReturnCheckResult {
  const baseline = evaluateValidation(readings, viewport)
  const failed = {
    offset: null,
    metrics: baseline,
    corrected: false,
    issue: "Check incomplete. Keep your eyes visible and retry.",
  }
  if (
    baseline.attemptedTargetCount !== 3 ||
    baseline.targetCount !== 3 ||
    baseline.validFraction < 0.9 ||
    baseline.rmsPixels === null
  ) {
    return failed
  }
  if (allTargetsWithinTolerance(baseline, viewport)) {
    return { offset: [0, 0], metrics: baseline, corrected: false, issue: "" }
  }
  const alignment = fitValidationTargets(
    readings,
    baseline.targets.slice(0, 2),
    "translation"
  )
  if (!alignment || alignment.method !== "translation") {
    return failed
  }
  const corrected = scoreAlignment(readings, viewport, alignment)
  if (
    !allTargetsWithinTolerance(corrected, viewport) ||
    corrected.rmsPixels === null ||
    corrected.rmsPixels >= baseline.rmsPixels
  ) {
    return {
      ...failed,
      issue:
        "Error varies across the screen. Keep this profile; recalibrate to repair the mapping.",
    }
  }
  return {
    offset: alignment.offset,
    metrics: corrected,
    corrected: true,
    issue: "",
  }
}

/** Only a compatible, already-calibrated base can enter this five-target experiment. */
export function evaluatePersonalResidual(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  supportedBase: boolean
): PersonalResidualResult {
  const baseline = evaluateValidation(readings, viewport)
  const failed = {
    alignment: null,
    metrics: baseline,
    issue:
      "Grid repair needs a compatible base and five clear targets. Your accepted calibration is kept.",
  }
  if (
    !supportedBase ||
    baseline.targetCount !== 5 ||
    baseline.attemptedTargetCount !== 5 ||
    baseline.validFraction < 0.9
  ) {
    return failed
  }
  const alignment = fitValidationTargets(
    readings,
    baseline.targets.slice(0, 3),
    "affine"
  )
  if (!alignment) {
    return failed
  }
  const corrected = scoreAlignment(readings, viewport, alignment)
  if (!allTargetsWithinTolerance(corrected, viewport)) {
    return {
      ...failed,
      issue:
        "Grid repair did not pass the two independent targets. Your accepted calibration is kept.",
    }
  }
  return { alignment, metrics: corrected, issue: "" }
}
export function alignGazePoint(
  point: AlignmentPoint | null,
  alignment: SessionAlignment | null
): AlignmentPoint | null {
  if (!point) {
    return null
  }
  if (!alignment) {
    return point
  }
  return applySessionAlignment(point, alignment)
}

export const SCREEN_AREAS = {
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
} as const
export const MAX_AREA_SHIFT = 0.15
const MIN_AREA_RESPONSE = 0.4
const AREA_RESPONSE_GRID = 32

export function screenArea([x, y]: AlignmentPoint): ScreenArea | null {
  if (x === 0.5 || y === 0.5) {
    return null
  }
  if (y < 0.5) {
    return x < 0.5 ? "top-left" : "top-right"
  }
  return x < 0.5 ? "bottom-left" : "bottom-right"
}

function reflectIntoArea(
  area: ScreenArea,
  points: AlignmentPoint[]
): AlignmentPoint[] {
  return points.map(([x, y]) => [
    area.endsWith("right") ? 1 - x : x,
    area.startsWith("bottom") ? 1 - y : y,
  ])
}

// The final two locations test the correction independently.
const LOCAL_DOTS: AlignmentPoint[] = [
  [0.09, 0.1],
  [0.38, 0.12],
  [0.24, 0.37],
  [0.35, 0.34],
  [0.05, 0.06],
]
const AREA_TARGETS = {
  "top-left": LOCAL_DOTS,
  "top-right": reflectIntoArea("top-right", LOCAL_DOTS),
  "bottom-left": reflectIntoArea("bottom-left", LOCAL_DOTS),
  "bottom-right": reflectIntoArea("bottom-right", LOCAL_DOTS),
}
export const QUARTERS = Object.keys(SCREEN_AREAS) as ScreenArea[]
const ALL_AREA_TARGETS = [
  ...QUARTERS.flatMap((area) => AREA_TARGETS[area]),
  ...RECENTER_TARGETS,
]
export function areaTargets(scope: RefinementScope): AlignmentPoint[] {
  return scope === "all" ? ALL_AREA_TARGETS : AREA_TARGETS[scope]
}
export function allAreasProgress(index: number): string {
  const quarter = QUARTERS[Math.floor(index / LOCAL_DOTS.length)]
  return quarter
    ? `${SCREEN_AREAS[quarter]} · Dot ${(index % LOCAL_DOTS.length) + 1} of ${LOCAL_DOTS.length}`
    : "Center · Final dot"
}
export const DETAILED_CHECK_TARGETS: AlignmentPoint[] = [
  [0.5, 0.5],
  ...QUARTERS.flatMap((area) =>
    reflectIntoArea(area, [
      [0.06, 0.07],
      [0.34, 0.19],
      [0.16, 0.39],
    ])
  ),
]

export function applyAreaCorrections(
  point: AlignmentPoint | null,
  areas?: AreaCorrections,
  areaWeight?: number
): AlignmentPoint | null {
  if (!point || !areas || areaWeight === 0) {
    return point
  }
  const area = screenArea(point)
  if (!area) {
    return point
  }
  const shifts = areas[area]
  if (!shifts) {
    return point
  }
  let dx = 0
  let dy = 0
  let totalWeight = 0
  // Blend residuals by distance to where the base mapping saw each fitting dot.
  shifts.forEach(([sx, sy], i) => {
    const [tx, ty] = AREA_TARGETS[area][i]!
    const distanceSquared =
      (point[0] - (tx - sx)) ** 2 + (point[1] - (ty - sy)) ** 2
    const weight = 1 / Math.max(1e-12, distanceSquared)
    dx += weight * sx
    dy += weight * sy
    totalWeight += weight
  })
  dx /= totalWeight
  dy /= totalWeight
  const xMidline = Math.abs(point[0] - 0.5)
  const yMidline = Math.abs(point[1] - 0.5)
  const size = Math.max(Math.abs(dx), Math.abs(dy))
  // The compensated estimate already includes corner correction. Keep the
  // outer six percent available for genuine eye movement on each axis.
  const inset = areaWeight === undefined ? 0 : 0.06
  const support = areaWeight ?? 1
  return [
    point[0] +
      support *
        limitOutwardShift(
          point[0],
          taperAreaShift(dx, dy, size, xMidline, yMidline),
          inset
        ),
    point[1] +
      support *
        limitOutwardShift(
          point[1],
          taperAreaShift(dy, dx, size, yMidline, xMidline),
          inset
        ),
  ]
}

function taperAreaShift(
  shift: number,
  crossShift: number,
  size: number,
  along: number,
  across: number
) {
  // Use a wider fade in the direction of the shift, where tapering can
  // directly cancel gaze movement. Preserve more correction along the edge.
  const t = Math.min(
    1,
    along / Math.max(0.08, 2.8 * size),
    across / Math.max(0.08, 2 * size + 0.8 * Math.abs(crossShift))
  )
  return shift * t * t * (3 - 2 * t)
}

function limitOutwardShift(position: number, shift: number, inset: number) {
  // Leave room for motion at the edge before the cursor display clips it.
  const amount = 0.55
  return Math.max(
    -amount * Math.max(0, position - inset),
    Math.min(shift, amount * Math.max(0, 1 - position - inset))
  )
}

function preservesAreaResponse(
  area: ScreenArea,
  shifts: AlignmentPoint[],
  { width, height }: ValidationViewport,
  weight?: number
) {
  const x = area.endsWith("right") ? 0.5 : 0
  const y = area.startsWith("bottom") ? 0.5 : 0
  const step = 0.5 / AREA_RESPONSE_GRID
  const distance = Math.min(width, height) * 0.06
  const correction = { [area]: shifts }
  const directions = Array.from({ length: 8 }, (_, index) => {
    const angle = (index * Math.PI) / 8
    return [Math.cos(angle), Math.sin(angle)] as AlignmentPoint
  })
  // Sample short moves in CSS pixels so diagonal probes stay at the same
  // angle on wide windows. Project onto the original direction to catch
  // reversed or sideways motion as well as compression.
  for (let row = 0; row <= AREA_RESPONSE_GRID; row++) {
    for (let col = 0; col <= AREA_RESPONSE_GRID; col++) {
      const start: AlignmentPoint = [x + col * step, y + row * step]
      const from = applyAreaCorrections(start, correction, weight)!
      for (const [dx, dy] of directions) {
        const endX = start[0] + (distance * dx) / width
        const endY = start[1] + (distance * dy) / height
        if (endX < x || endX > x + 0.5 || endY < y || endY > y + 0.5) {
          continue
        }
        const to = applyAreaCorrections([endX, endY], correction, weight)!
        const advance =
          (to[0] - from[0]) * width * dx + (to[1] - from[1]) * height * dy
        if (!(advance >= MIN_AREA_RESPONSE * distance)) {
          return false
        }
      }
    }
  }
  return true
}

export function retainResponsiveAreaCorrections(
  areas: AreaCorrections,
  viewport: ValidationViewport
): AreaCorrections {
  const next = { ...areas }
  let changed = false
  for (const area of QUARTERS) {
    const shifts = areas[area]
    if (
      shifts &&
      (!preservesAreaResponse(area, shifts, viewport) ||
        !preservesAreaResponse(area, shifts, viewport, 1))
    ) {
      delete next[area]
      changed = true
    }
  }
  return changed ? next : areas
}

function repeatableHold(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  tolerance: number,
  count: number
) {
  const points = readings.flatMap((r) =>
    !r.reason && r.point?.every(Number.isFinite) ? [r.point] : []
  )
  if (points.length !== count) {
    return false
  }
  const half = Math.floor(points.length / 2)
  const first = fixationMedian(points.slice(0, half))
  const last = fixationMedian(points.slice(-half))
  return (
    Math.hypot(
      (first[0] - last[0]) * viewport.width,
      (first[1] - last[1]) * viewport.height
    ) <= tolerance
  )
}

function areaHoldIssue(
  readings: ValidationReading[],
  dot: ValidationAccuracy | undefined,
  viewport: ValidationViewport
): "incomplete" | "unsteady" | null {
  if (
    !dot?.biasPixels ||
    dot.sampleCount < AREA_REFINEMENT_HOLD.minimumSamples ||
    dot.validFraction < 0.9 ||
    dot.jitterPixels === null
  ) {
    return "incomplete"
  }
  const jitterLimit = Math.max(
    8,
    Math.hypot(viewport.width, viewport.height) * 0.015
  )
  // Moderate jitter still gives a repeatable location if both halves agree.
  if (
    dot.jitterPixels > jitterLimit &&
    (dot.jitterPixels > 2 * jitterLimit ||
      !repeatableHold(readings, viewport, jitterLimit / 2, dot.sampleCount))
  ) {
    return "unsteady"
  }
  return null
}

export function usableAreaHold(
  readings: ValidationReading[],
  viewport: ValidationViewport
) {
  return !areaHoldIssue(
    readings,
    evaluateValidation(readings, viewport),
    viewport
  )
}

/** Readings include global alignment and recenter, before any area correction. */
export function assessAreaCorrection(
  area: ScreenArea,
  readings: ValidationReading[],
  viewport: ValidationViewport,
  current: AreaCorrections,
  reference: ValidationReading[] = []
): AreaFitResult {
  const kept = (reason: AreaFitDecision["reason"], dot?: number) => ({
    decision: { area, reason, dot },
  })
  const metrics = evaluateValidation(readings, viewport)
  const targets = areaTargets(area)
  if (metrics.attemptedTargetCount > targets.length) {
    return kept("incomplete")
  }
  const shifts: AlignmentPoint[] = []
  for (const [id, target] of targets.entries()) {
    const dot = metrics.targets.find(
      (t) =>
        t.targetId === id &&
        t.target[0] === target[0] &&
        t.target[1] === target[1]
    )
    const issue = areaHoldIssue(
      readings.filter((reading) => reading.targetId === id),
      dot,
      viewport
    )
    if (issue) {
      return kept(issue, id + 1)
    }
    if (id < 3) {
      const shift: AlignmentPoint = [
        -dot!.biasPixels![0] / viewport.width,
        -dot!.biasPixels![1] / viewport.height,
      ]
      if (
        Math.hypot(...shift) > MAX_AREA_SHIFT ||
        screenArea([target[0] - shift[0], target[1] - shift[1]]) !== area
      ) {
        return kept("out-of-range", id + 1)
      }
      shifts.push(shift)
    }
  }
  const candidate = { ...current, [area]: shifts }
  const before = scoreAreaReadings(readings, viewport, current)
  const after = scoreAreaReadings(readings, viewport, candidate)
  const holdoutMean = (dots: typeof before) =>
    dots
      .filter((t) => t.targetId === 3 || t.targetId === 4)
      .reduce((sum, t) => sum + t.meanPixels!, 0) / 2
  const beforePx = holdoutMean(before)
  const afterPx = holdoutMean(after)
  const scores = { area, beforePx, afterPx }
  const compensated = readings.some((r) => r.areaWeight !== undefined)
  let worse = before.find((dot, index) => worsensAreaDot(dot, after[index], 1))
  // A partial correction can pass during a turn but overshoot once the
  // head returns. Check the same samples at full strength before accepting.
  if (
    !worse &&
    readings.some((r) => r.areaWeight !== undefined && r.areaWeight < 1)
  ) {
    const full = readings.map((r) => ({ ...r, areaWeight: 1 }))
    const proposed = scoreAreaReadings(full, viewport, candidate)
    worse = scoreAreaReadings(full, viewport, current).find((dot, i) =>
      worsensAreaDot(dot, proposed[i], 1)
    )
  }
  if (worse) {
    return {
      decision: {
        ...scores,
        reason: "worse-dot",
        dot: Number(worse.targetId) + 1,
      },
    }
  }
  if (beforePx - afterPx < Math.max(2, beforePx * 0.1)) {
    return { decision: { ...scores, reason: "no-gain" } }
  }
  if (referenceCheckIssue(reference, viewport, current, candidate)) {
    return { decision: { ...scores, reason: "worse-reference" } }
  }
  if (
    !preservesAreaResponse(area, shifts, viewport) ||
    (compensated && !preservesAreaResponse(area, shifts, viewport, 1))
  ) {
    return { decision: { ...scores, reason: "compressed-response" } }
  }
  return { shifts, decision: { ...scores, reason: "applied" } }
}

export function fitAreaCorrection(
  area: ScreenArea,
  readings: ValidationReading[],
  viewport: ValidationViewport,
  current: AreaCorrections
) {
  const { shifts, decision } = assessAreaCorrection(
    area,
    readings,
    viewport,
    current
  )
  return shifts
    ? { shifts, beforePx: decision.beforePx!, afterPx: decision.afterPx! }
    : null
}

/** Estimate global drift once, then fit local residuals in the recentered coordinates. */
export function fitAllQuarters(
  readings: ValidationReading[],
  centerHold: ValidationReading[],
  viewport: ValidationViewport,
  offset: AlignmentPoint,
  current: AreaCorrections,
  reference: ValidationReading[] = []
) {
  function keepCenter(reason: CenterCheckIssue) {
    return {
      ...fitQuarters(readings, viewport, current, reference),
      recenter: { status: "kept" as const, reason },
    }
  }
  const recenter = evaluateCenterRecenter(centerHold, viewport, offset, current)
  if (recenter.status !== "aligned" && recenter.status !== "adjusted") {
    return keepCenter(
      recenter.status === "too-far" ? "too-far" : recenter.reason
    )
  }
  const after = recenter.status === "adjusted" ? recenter.offset : offset
  const translated = readings.map((r) => ({
    ...r,
    point:
      r.point &&
      ([
        r.point[0] + (after[0] - offset[0]),
        r.point[1] + (after[1] - offset[1]),
      ] as AlignmentPoint),
  }))
  const proposed = fitQuarters(
    translated,
    viewport,
    current,
    recenter.status === "aligned" ? reference : []
  )
  if (recenter.status === "adjusted") {
    const localIssue = areaCheckIssue(
      scoreAreaChecks(readings, current, viewport),
      scoreAreaChecks(translated, proposed.areas, viewport),
      2
    )
    if (localIssue) {
      return keepCenter(
        localIssue === "coverage" ? "missing-area-checks" : "area-checks"
      )
    }
    const referenceIssue = referenceCheckIssue(
      reference,
      viewport,
      current,
      proposed.areas,
      [after[0] - offset[0], after[1] - offset[1]],
      QUARTERS.length
    )
    if (referenceIssue) {
      return keepCenter(
        referenceIssue === "coverage" ? "missing-reference" : "area-checks"
      )
    }
  }
  // Verify the center against the combined mapping that will actually go live.
  const combined = evaluateCenterRecenter(
    centerHold,
    viewport,
    offset,
    proposed.areas
  )
  if (combined.status !== "adjusted" && combined.status !== "aligned") {
    return keepCenter("mapping")
  }
  const finalOffset = combined.status === "adjusted" ? combined.offset : offset
  if (
    Math.hypot(
      (finalOffset[0] - after[0]) * viewport.width,
      (finalOffset[1] - after[1]) * viewport.height
    ) > 1
  ) {
    return keepCenter("mapping")
  }
  return { ...proposed, recenter: combined }
}

function fitQuarters(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  current: AreaCorrections,
  reference: ValidationReading[]
) {
  const areas = { ...current }
  const improved: ScreenArea[] = []
  const decisions: AreaFitDecision[] = []
  const baseline = scoreAreaChecks(readings, current, viewport)
  for (const [index, area] of QUARTERS.entries()) {
    const start = index * LOCAL_DOTS.length
    const local = readings.flatMap((r) => {
      if (
        typeof r.targetId !== "number" ||
        r.targetId < start ||
        r.targetId >= start + LOCAL_DOTS.length
      ) {
        return []
      }
      return [{ ...r, targetId: r.targetId - start }]
    })
    const fit = assessAreaCorrection(area, local, viewport, areas, reference)
    if (fit.shifts) {
      const candidate = { ...areas, [area]: fit.shifts }
      if (
        areaCheckIssue(
          baseline,
          scoreAreaChecks(readings, candidate, viewport),
          1
        )
      ) {
        decisions.push({ ...fit.decision, reason: "worse-other-area" })
        continue
      }
      areas[area] = fit.shifts
      improved.push(area)
    }
    decisions.push(fit.decision)
  }
  return { areas, improved, decisions }
}

// Each quarter reserves its final two targets to check the composed map.
function scoreAreaChecks(
  readings: ValidationReading[],
  areas: AreaCorrections,
  viewport: ValidationViewport
) {
  return scoreAreaReadings(
    readings.filter(
      (r) =>
        typeof r.targetId === "number" &&
        r.targetId >= 0 &&
        r.targetId < QUARTERS.length * LOCAL_DOTS.length &&
        r.targetId % LOCAL_DOTS.length >= 3
    ),
    viewport,
    areas
  )
}

function referenceCheckIssue(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  current: AreaCorrections,
  proposed: AreaCorrections,
  delta: AlignmentPoint = [0, 0],
  minimumAreas = 0
) {
  if (!readings.length) {
    return minimumAreas > 0 ? "coverage" : null
  }
  const before = scoreAreaReadings(readings, viewport, current)
  const shifted = readings.map((reading) => ({
    ...reading,
    point:
      reading.point &&
      ([
        reading.point[0] + delta[0],
        reading.point[1] + delta[1],
      ] as AlignmentPoint),
  }))
  const after = scoreAreaReadings(shifted, viewport, proposed)
  return areaCheckIssue(before, after, minimumAreas)
}

function scoreAreaReadings(
  readings: ValidationReading[],
  viewport: ValidationViewport,
  areas: AreaCorrections
) {
  return evaluateValidation(
    readings.map((reading) => ({
      ...reading,
      point: applyAreaCorrections(reading.point, areas, reading.areaWeight),
    })),
    viewport
  ).targets
}

function areaCheckIssue(
  previous: ValidationTargetMetrics[],
  next: ValidationTargetMetrics[],
  minimumAreas: number
): "coverage" | "regression" | null {
  const supported = new Set<ScreenArea>()
  for (const [index, dot] of previous.entries()) {
    if (
      dot.meanPixels === null ||
      dot.validFraction < 0.9 ||
      dot.sampleCount < 18
    ) {
      continue
    }
    if (worsensAreaDot(dot, next[index], 2)) {
      return "regression"
    }
    const area = screenArea(dot.target)
    if (area) {
      supported.add(area)
    }
  }
  return supported.size < minimumAreas ? "coverage" : null
}

function worsensAreaDot(
  before: ValidationTargetMetrics,
  after: ValidationTargetMetrics | undefined,
  meanTolerance: number
) {
  return (
    after?.meanPixels == null ||
    (before.meanPixels !== null &&
      after.meanPixels > before.meanPixels + meanTolerance) ||
    (before.p95Pixels !== null &&
      (after.p95Pixels === null || after.p95Pixels > before.p95Pixels + 8))
  )
}
