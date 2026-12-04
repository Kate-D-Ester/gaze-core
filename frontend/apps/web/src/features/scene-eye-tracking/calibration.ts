import { pointDistance as distance } from "@/lib/tracking-math"
import type { Point, Vector3 } from "../eye-tracking/eye-tracking.types"
import type {
  BinocularRays,
  RigidTransform3D,
} from "../eye-tracking/geometry.types"
import {
  intersectBinocularRays,
  normalize,
  reflectRayX,
  transformRay,
} from "../eye-tracking/geometry"
import { rotateHeadVector } from "../eye-tracking/head-tracking/head-geometry"
import { fitNonlinearModel } from "../eye-tracking/head-tracking/nonlinear-fit"
import {
  fitAffineMapping,
  fitBinocularMapping,
  mapBinocularGaze,
} from "../eye-tracking/calibration-mapping"
import type {
  BinocularSceneProjection,
  CalibrationFitResult,
  EvidenceIssue,
  PairInspectionResult,
  SceneCalibrationFitOptions,
  ValidationResidual,
} from "./calibration.types"
import type {
  CalibrationHold,
  CalibrationPair,
  CollectionResult,
  Collector,
  EyeObservation,
  HandObservation,
  ReferenceObservation,
  SceneCalibration,
  SceneCameraReflections,
  ValidationPoint,
  ValidationResult,
  BinocularSceneGeometry,
  BinocularSceneRig,
} from "./scene.types"
export type { CalibrationFitResult } from "./calibration.types"
export const MAX_FRAME_AGE_MS = 250
export const MAX_PAIR_SKEW_MS = 100
export const MAX_HAND_GAP_MS = 350
// Network/model gaps pause an armed hold. No cached positions or gap time
// become samples, and current eye evidence must remain usable throughout.
export const MAX_HAND_RECOVERY_MS = 3000
export const MIN_EYE_CONFIDENCE = 0.7
export const MAX_EYE_MOVEMENT_RAD = 0.03
const MAX_EYE_SCATTER_RAD = 0.01
const MAX_FINGERTIP_SCATTER = 0.012
const MAX_FINGERTIP_MOVEMENT = 0.025
const MIN_HOLD_SAMPLES = 20
const MIN_HOLD_DURATION_MS = 800
const UNSTEADY_HOLD_PROGRESS_LIMIT = 0.85
const MIN_HOLD_INLIER_FRACTION = 2 / 3
const MAX_HOLD_WINDOW_MS = 8000
const MAX_HOLD_WINDOW_SAMPLES = 120
const MAX_BRIEF_HOLD_GAP_MS = 100
const MAX_HOLD_RESUME_CREDIT_MS = 50
const HOLD_SETTLE_MS = 300
// Normalized image error, not an angular accuracy claim.
export const MAX_CALIBRATION_RMS = 0.025
export const MAX_CALIBRATION_POINT_ERROR = 0.05
const REGION_NAMES = [
  "Top left",
  "Top center",
  "Top right",
  "Left",
  "Center",
  "Right",
  "Bottom left",
  "Bottom center",
  "Bottom right",
]
export function sceneRegionLabel(region: number): string {
  return REGION_NAMES[region] ?? "Point"
}
export const CALIBRATION_TARGETS: readonly Point[] = [
  [0.5, 0.5],
  [0.15, 0.15],
  [0.5, 0.15],
  [0.77, 0.27],
  [0.85, 0.5],
  [0.85, 0.85],
  [0.5, 0.85],
  [0.15, 0.85],
  [0.15, 0.5],
]
// Alternate distance while distributing each distance across the scene.
export const BINOCULAR_CALIBRATION_TARGETS: readonly Point[] = [
  0, 1, 2, 4, 3, 6, 5, 8, 7,
].map((index) => CALIBRATION_TARGETS[index])
export const FIVE_POINT_CALIBRATION_TARGETS: readonly Point[] = [
  0, 1, 3, 5, 7,
].map((index) => CALIBRATION_TARGETS[index])
export const VALIDATION_TARGETS: readonly Point[] = [
  [0.3, 0.3],
  [0.7, 0.3],
  [0.5, 0.42],
  [0.3, 0.7],
  [0.7, 0.7],
]
const finite = (values: number[]) => values.every(Number.isFinite)

/** Fit camera geometry from paired gaze rays and calibration targets.
 * Automatic fitting assumes eye spacing; it does not measure metric scale. */
export function fitAutomaticBinocularSceneGeometry(
  samples: CalibrationPair[],
  horizontalFov?: number
) {
  return fitBinocularSceneGeometry(samples, undefined, horizontalFov)
}

export function fitBinocularSceneGeometry(
  samples: CalibrationPair[],
  rig?: BinocularSceneRig,
  knownFov?: number,
  reflections?: SceneCameraReflections
): BinocularSceneGeometry | null {
  const automatic = !rig
  const fitFov = automatic && knownFov === undefined
  if (
    samples.length < 8 ||
    (knownFov !== undefined &&
      (!Number.isFinite(knownFov) || knownFov <= 5 || knownFov >= 150)) ||
    (rig &&
      (!finite([rig.horizontalFov, ...rig.firstEye, ...rig.secondEye]) ||
        rig.horizontalFov <= 5 ||
        rig.horizontalFov >= 150 ||
        Math.hypot(...rig.firstEye.map((v, i) => v - rig.secondEye[i])) <
          20)) ||
    samples.some(
      (s) =>
        !s.rays ||
        !finite([
          ...s.target,
          s.width,
          s.height,
          ...s.rays.first.origin,
          ...s.rays.first.direction,
          ...s.rays.second.origin,
          ...s.rays.second.direction,
        ]) ||
        s.width <= 0 ||
        s.height <= 0
    )
  ) {
    return null
  }
  // A known scale is not observable from these images alone. This baseline is
  // a population estimate, so all distances from the automatic fit are approximate.
  const assumedSpacing = 63
  let depthOffset = 6
  if (automatic) {
    depthOffset = fitFov ? 10 : 9
  }
  const centersFor = (p: number[]): [Vector3, Vector3] => {
    if (rig) {
      return [rig.firstEye, rig.secondEye]
    }
    const right: Vector3 = [
      p[6] * assumedSpacing,
      p[7] * assumedSpacing,
      p[8] * assumedSpacing,
    ]
    return [[right[0] - assumedSpacing, right[1], right[2]], right]
  }
  const tangentFor = (p: number[]) =>
    rig || knownFov !== undefined
      ? Math.tan(((rig?.horizontalFov ?? knownFov!) * Math.PI) / 360)
      : Math.exp(p[9])
  const eyeNames = ["first", "second"] as const
  // A single image flip reverses handedness. Rectify it before fitting a
  // proper rotation, then project the result back into the displayed image.
  const rays = samples.map(({ rays }) => ({
    first: reflectRayX(rays!.first, reflections?.first),
    second: reflectRayX(rays!.second, reflections?.second),
  }))
  const localOrigins = eyeNames.map(
    (name) =>
      [0, 1, 2].map((axis) =>
        median(rays.map((pair) => pair[name].origin[axis]))
      ) as Vector3
  )
  const directions = rays.map((pair) =>
    eyeNames.map((name) => normalize(pair[name].direction))
  )
  if (directions.some((pair) => pair.some((direction) => !direction))) {
    return null
  }
  const evaluate = (p: number[]) => {
    const residual: number[] = []
    const centers = centersFor(p)
    const tangent = tangentFor(p)
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]
      const sceneRay = normalize([
        (sample.target[0] - 0.5) * 2 * tangent * (reflections?.scene ? -1 : 1),
        ((sample.target[1] - 0.5) * 2 * tangent * sample.height) / sample.width,
        1,
      ])!
      const depth = Math.exp(p[depthOffset + i])
      for (let eye = 0; eye < 2; eye++) {
        const rotation = p.slice(eye * 3, eye * 3 + 3) as Vector3
        const originDelta = rays[i][eyeNames[eye]].origin.map(
          (v, axis) => v - localOrigins[eye][axis]
        ) as Vector3
        const shifted = rotateHeadVector(originDelta, rotation)
        const expected = normalize(
          sceneRay.map(
            (v, axis) => v * depth - centers[eye][axis] - shifted[axis]
          ) as Vector3
        )
        if (!expected) {
          return null
        }
        const actual = rotateHeadVector(directions[i][eye]!, rotation)
        residual.push(...actual.map((v, axis) => v - expected[axis]))
      }
    }
    return residual
  }
  const bounds = {
    minimum: [
      ...Array(6).fill(-2 * Math.PI),
      ...(automatic ? [-2.5, -2.5, -2.5] : []),
      ...(fitFov ? [Math.log(Math.tan((15 * Math.PI) / 180))] : []),
      ...samples.map(() => Math.log(100)),
    ],
    maximum: [
      ...Array(6).fill(2 * Math.PI),
      ...(automatic ? [2.5, 2.5, 2.5] : []),
      ...(fitFov ? [Math.log(Math.tan((65 * Math.PI) / 180))] : []),
      ...samples.map(() => Math.log(20000)),
    ],
  }
  let best: ReturnType<typeof fitNonlinearModel> = null
  for (const start of [
    [0, Math.PI, 0],
    [Math.PI, 0, 0],
    [0, Math.PI, Math.PI / 2],
    [0, Math.PI, -Math.PI / 2],
  ]) {
    const fit = fitNonlinearModel(
      [
        ...start,
        ...start,
        ...(automatic ? [-15 / assumedSpacing, 0, -15 / assumedSpacing] : []),
        ...(fitFov ? [Math.log(Math.tan((35 * Math.PI) / 180))] : []),
        ...samples.map(() => Math.log(600)),
      ],
      bounds,
      evaluate,
      automatic ? 1000 : 140
    )
    if (
      fit &&
      fit.rank === fit.parameters.length &&
      (!best || fit.error < best.error)
    ) {
      best = fit
      if (best.error < 1e-5) {
        break
      }
    }
  }
  if (!best || best.error > 0.025) {
    return null
  }
  const centers = centersFor(best.parameters)
  const pose = (eye: number): RigidTransform3D => {
    const rotation = best!.parameters.slice(eye * 3, eye * 3 + 3) as Vector3
    const columns = (
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ] as Vector3[]
    ).map((v) => rotateHeadVector(v, rotation))
    const matrix = [0, 1, 2].flatMap((row) =>
      columns.map((column) => column[row])
    ) as RigidTransform3D["rotation"]
    const origin = rotateHeadVector(localOrigins[eye], rotation)
    return {
      rotation: matrix,
      translation: centers[eye].map((v, axis) => v - origin[axis]) as Vector3,
    }
  }
  return {
    first: pose(0),
    second: pose(1),
    ...(reflections && Object.values(reflections).some(Boolean)
      ? { reflections }
      : {}),
    horizontalFov:
      rig?.horizontalFov ??
      (2 * Math.atan(tangentFor(best.parameters)) * 180) / Math.PI,
    ...(automatic ? { assumedEyeSpacingMm: assumedSpacing } : {}),
  }
}

export function projectBinocularSceneGeometry(
  model: BinocularSceneGeometry,
  rays: BinocularRays,
  width: number,
  height: number
): BinocularSceneProjection | null {
  if (
    !finite([width, height, model.horizontalFov]) ||
    width <= 0 ||
    height <= 0 ||
    model.horizontalFov <= 5 ||
    model.horizontalFov >= 150
  ) {
    return null
  }
  const first = transformRay(
    reflectRayX(rays.first, model.reflections?.first),
    model.first
  )
  const second = transformRay(
    reflectRayX(rays.second, model.reflections?.second),
    model.second
  )
  const intersection = first && second && intersectBinocularRays(first, second)
  if (
    !first ||
    !second ||
    !intersection ||
    intersection.point[2] <= 0 ||
    intersection.separation > 25
  ) {
    return null
  }
  const tangent = Math.tan((model.horizontalFov * Math.PI) / 360)
  const position: Point = [
    0.5 +
      (model.reflections?.scene ? -1 : 1) *
        (intersection.point[0] / intersection.point[2] / (2 * tangent)),
    0.5 +
      intersection.point[1] /
        intersection.point[2] /
        ((2 * tangent * height) / width),
  ]
  return finite(position)
    ? {
        position,
        point: intersection.point,
        separation: intersection.separation,
        vergenceDegrees: intersection.angleDegrees,
        eyeDistance: Math.hypot(
          ...intersection.point.map(
            (value, axis) =>
              value - (first.origin[axis] + second.origin[axis]) / 2
          )
        ),
      }
    : null
}
/** Preserve the first steady fingertip hold as a reference in the fitted model's units. */
export function fingertipReferenceDistance(
  model: BinocularSceneGeometry,
  hold: CalibrationHold
): number | null {
  const distances = hold.pairs.flatMap((pair) => {
    if (!pair.rays) {
      return []
    }
    const point = projectBinocularSceneGeometry(
      model,
      pair.rays,
      pair.width,
      pair.height
    )
    return point &&
      Number.isFinite(point.eyeDistance) &&
      point.eyeDistance > 1e-6
      ? [point.eyeDistance]
      : []
  })
  if (distances.length < 3 || distances.length * 2 < hold.pairs.length) {
    return null
  }
  return median(distances)
}
export function gazeAngle(a: Point, b: Point): number {
  if (!finite([...a, ...b])) {
    return Infinity
  }
  const normA = Math.hypot(...a, 1)
  const normB = Math.hypot(...b, 1)
  const cosine =
    (a[0] / normA) * (b[0] / normB) +
    (a[1] / normA) * (b[1] / normB) +
    (1 / normA) * (1 / normB)
  return Math.acos(Math.max(-1, Math.min(1, cosine)))
}
export function eyeEvidenceIssue(
  eye?: EyeObservation | null
): EvidenceIssue | null {
  if (
    !eye ||
    !eye.valid ||
    !eye.feature ||
    !finite([
      ...eye.feature,
      ...(eye.secondEye ?? []),
      eye.timestamp,
      eye.confidence,
    ]) ||
    eye.confidence < 0 ||
    eye.confidence > 1
  ) {
    return { hint: eye?.reason || "Pupil unavailable.", canPause: false }
  }
  if (eye.confidence < MIN_EYE_CONFIDENCE) {
    return {
      hint: `Waiting for a clearer pupil (${Math.round(eye.confidence * 100)}%).`,
      canPause: true,
    }
  }
  return null
}
export const sceneRegion = (p: Point) =>
  Math.min(2, Math.floor(p[1] * 3)) * 3 + Math.min(2, Math.floor(p[0] * 3))
function acceptsTargetRegion(c: Collector, target: Point | null) {
  return (
    !!c.regionTarget ||
    (c.mode === "calibration" && !!target && sceneRegion(target) === 2)
  )
}
export function pairObservation(
  eyes: EyeObservation[],
  hand: HandObservation,
  delayMs: number,
  now: number
): CalibrationPair | null {
  return inspectPairObservation(eyes, hand, delayMs, now).pair
}
export function inspectPairObservation(
  eyes: EyeObservation[],
  hand: HandObservation,
  delayMs: number,
  now: number
): PairInspectionResult {
  const reject = (hint: string) => ({
    pair: null,
    issue: { hint, canPause: false },
  })
  if (hand.landmarks.length !== 1) {
    return reject(
      hand.reason ?? "Waiting for a fresh scene frame and one hand."
    )
  }
  const joints = hand.landmarks[0]
  const tip = joints[8]
  if (
    joints.length !== 21 ||
    !tip ||
    joints.some((joint) => !finite([joint.x, joint.y, joint.z]))
  ) {
    return reject("Keep your fingertip inside the camera view.")
  }
  const result = inspectReferenceObservation(
    eyes,
    {
      scene: hand.scene,
      position: [tip.x, tip.y],
      kind: "hand",
      reason: hand.reason,
    },
    delayMs,
    now
  )
  if (result.pair) {
    result.pair.handedness = hand.handedness[0] ?? "Unknown"
  }
  return result
}
export function inspectReferenceObservation(
  eyes: EyeObservation[],
  reference: ReferenceObservation,
  delayMs: number,
  now: number
): PairInspectionResult {
  const reject = (hint: string) => ({
    pair: null,
    issue: { hint, canPause: false },
  })
  const { scene, position } = reference
  if (
    !Number.isFinite(delayMs) ||
    Math.abs(delayMs) > 500 ||
    !Number.isFinite(now) ||
    !finite([scene.timestamp, scene.width, scene.height, scene.id]) ||
    now - scene.timestamp < 0 ||
    now - scene.timestamp > MAX_FRAME_AGE_MS + Math.max(0, -delayMs) ||
    scene.width <= 0 ||
    scene.height <= 0
  ) {
    return reject(reference.reason ?? "Waiting for a fresh scene reference.")
  }
  if (!position || !finite(position) || position.some((v) => v < 0 || v > 1)) {
    return reject(
      reference.reason ??
        (reference.kind === "hand"
          ? "Keep your fingertip inside the camera view."
          : "Keep the marker inside the camera view.")
    )
  }
  // Positive delay means the scene arrives later than the eye stream.
  const targetTime = scene.timestamp - delayMs
  const eye = eyes.reduce<EyeObservation | null>(
    (best, value) =>
      !best ||
      Math.abs(value.timestamp - targetTime) <
        Math.abs(best.timestamp - targetTime)
        ? value
        : best,
    null
  )
  const issue = eyeEvidenceIssue(eye)
  if (issue) {
    return { pair: null, issue }
  }
  if (!eye?.feature) {
    return reject("Pupil unavailable.")
  }
  if (
    now - eye.timestamp < 0 ||
    now - eye.timestamp > MAX_FRAME_AGE_MS + Math.abs(delayMs)
  ) {
    return reject("Waiting for a fresh eye frame.")
  }
  if (Math.abs(eye.timestamp - targetTime) > MAX_PAIR_SKEW_MS) {
    return reject("Camera frames are out of sync.")
  }
  return {
    issue: null,
    pair: {
      eyeId: eye.id,
      sceneId: scene.id,
      eyeTimestamp: eye.timestamp,
      sceneTimestamp: scene.timestamp,
      feature: eye.feature,
      ...(eye.secondEye ? { secondEye: eye.secondEye } : {}),
      ...(eye.rays ? { rays: eye.rays } : {}),
      target: [...position],
      handedness: reference.kind,
      width: scene.width,
      height: scene.height,
    },
  }
}
export function createCollector(
  mode: Collector["mode"],
  targets?: readonly Point[]
): Collector {
  return {
    mode,
    targets,
    holds: [],
    pending: [],
    settling: [],
    anchor: null,
    candidate: null,
    lastEyeId: -1,
    lastSceneId: -1,
    lastTimestamp: -Infinity,
    armed: false,
    paused: false,
    heldDurationMs: 0,
    recoveryLimitMs: MAX_HAND_GAP_MS,
    targetOverride: null,
    movementSince: null,
  }
}
function collectorTargets(c: Collector) {
  return (
    c.targets ??
    (c.mode === "calibration" ? CALIBRATION_TARGETS : VALIDATION_TARGETS)
  )
}
function clearHold(c: Collector) {
  c.pending = []
  c.settling = []
  c.anchor = null
  c.paused = false
  c.pauseStartedAt = undefined
  c.pausedAt = undefined
  c.heldDurationMs = 0
  c.recoveryLimitMs = MAX_HAND_GAP_MS
  c.movementSince = null
}
export function lockCalibrationPoint(c: Collector) {
  c.armed = true
  clearHold(c)
}
export function repeatCollectedPoint(c: Collector, index: number) {
  const hold = c.holds[index]
  if (!hold) {
    return
  }
  const targets = collectorTargets(c)
  c.holds = c.holds.filter((_, i) => i !== index)
  c.targetOverride = targets.find((p) => sceneRegion(p) === hold.region) ?? null
  c.armed = false
  c.candidate = null
  clearHold(c)
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
function aggregate(pairs: CalibrationPair[]): CalibrationHold {
  const feature = [0, 1].map((axis) =>
    median(pairs.map((p) => p.feature[axis]))
  ) as Point
  const target = [0, 1].map((axis) =>
    median(pairs.map((p) => p.target[axis]))
  ) as Point
  const secondEye = pairs.every((pair) => pair.secondEye)
    ? ([0, 1].map((axis) =>
        median(pairs.map((pair) => pair.secondEye![axis]))
      ) as Point)
    : undefined
  return {
    region: sceneRegion(target),
    feature,
    target,
    pairs: [...pairs],
    ...(secondEye ? { secondEye } : {}),
  }
}
export function pairedEyeMovement(
  first: Pick<CalibrationPair, "feature" | "secondEye">,
  second: Pick<CalibrationPair, "feature" | "secondEye">
) {
  return Math.max(
    gazeAngle(first.feature, second.feature),
    first.secondEye && second.secondEye
      ? gazeAngle(first.secondEye, second.secondEye)
      : 0
  )
}
function settleBinocularHold(c: Collector, pair: CalibrationPair) {
  c.settling = [...c.settling, pair]
    .filter(
      (sample) =>
        pair.sceneTimestamp - sample.sceneTimestamp <= 2 * HOLD_SETTLE_MS
    )
    .slice(-32)
  if (
    c.settling.length < 3 ||
    pair.sceneTimestamp - c.settling[0].sceneTimestamp < HOLD_SETTLE_MS
  ) {
    return null
  }
  const center = aggregate(c.settling)
  const stable = c.settling.filter(
    (sample) =>
      pairedEyeMovement(sample, center) <= MAX_EYE_MOVEMENT_RAD &&
      distance(sample.target, center.target) <= MAX_FINGERTIP_MOVEMENT
  )
  if (
    stable.length < 3 ||
    stable.length < MIN_HOLD_INLIER_FRACTION * c.settling.length ||
    stable.at(-1) !== pair ||
    pair.sceneTimestamp - stable[0].sceneTimestamp < HOLD_SETTLE_MS
  ) {
    return null
  }
  c.settling = []
  // The median is only a movement reference. Saved points use measured pairs.
  return {
    ...stable[0],
    feature: center.feature,
    secondEye: center.secondEye,
    target: center.target,
  }
}
function assessHold(
  window: Collector["pending"],
  observedMs: number,
  selectStablePairs: boolean,
  inlierRadius = 2
) {
  const samples = window.map(({ pair }) => pair)
  const center = aggregate(samples)
  let pairs = samples
  let hasConsensus = true
  let latestIsStable = true
  if (selectStablePairs) {
    pairs = []
    observedMs = 0
    let previousIsStable = false
    for (const { pair, observedMs: interval } of window) {
      const stable =
        pairedEyeMovement(pair, center) <= inlierRadius * MAX_EYE_SCATTER_RAD &&
        distance(pair.target, center.target) <=
          inlierRadius * MAX_FINGERTIP_SCATTER
      if (stable) {
        pairs.push(pair)
        if (previousIsStable) {
          observedMs += interval
        }
      }
      previousIsStable = stable
    }
    hasConsensus = pairs.length >= MIN_HOLD_INLIER_FRACTION * samples.length
    latestIsStable = previousIsStable
  }
  const hold =
    pairs.length > 0 && pairs.length < samples.length
      ? aggregate(pairs)
      : { ...center, pairs }
  const scatter = (error: (pair: CalibrationPair) => number) =>
    pairs.length
      ? Math.sqrt(
          pairs.reduce((sum, pair) => sum + error(pair) ** 2, 0) / pairs.length
        )
      : Infinity
  return {
    hold,
    observedMs,
    hasConsensus,
    latestIsStable,
    fingerSteady:
      scatter((pair) => distance(pair.target, hold.target)) <=
      MAX_FINGERTIP_SCATTER,
    gazeSteady:
      scatter((pair) => pairedEyeMovement(pair, hold)) <= MAX_EYE_SCATTER_RAD,
  }
}
function recentHoldStart(samples: Collector["pending"]) {
  let span = 0
  for (let start = samples.length - 2; start >= 0; start--) {
    span += samples[start + 1].observedMs
    if (
      samples.length - start >= MIN_HOLD_SAMPLES &&
      span >= MIN_HOLD_DURATION_MS
    ) {
      return start
    }
  }
  return 0
}
function isSteadyHold(stability: ReturnType<typeof assessHold>) {
  return (
    stability.hasConsensus && stability.gazeSteady && stability.fingerSteady
  )
}
function canSaveHold(stability: ReturnType<typeof assessHold>) {
  return (
    isSteadyHold(stability) &&
    stability.latestIsStable &&
    stability.hold.pairs.length >= MIN_HOLD_SAMPLES &&
    stability.observedMs >= MIN_HOLD_DURATION_MS
  )
}
export function collectPair(
  c: Collector,
  pair: CalibrationPair | null,
  missingTimestamp?: number,
  evidenceHint?: string,
  recoveryLimitMs = MAX_HAND_GAP_MS,
  referenceTimestamp?: number
): CollectionResult {
  let referenceInterval = 0
  if (
    referenceTimestamp !== undefined &&
    Number.isFinite(referenceTimestamp) &&
    referenceTimestamp > (c.lastReferenceTimestamp ?? -Infinity)
  ) {
    referenceInterval =
      referenceTimestamp - (c.lastReferenceTimestamp ?? referenceTimestamp)
    c.lastReferenceTimestamp = referenceTimestamp
  }
  const targets = collectorTargets(c)
  const required = targets.length || 1
  const target = c.targetOverride ?? targets[c.holds.length] ?? null
  const targetIsRegion = acceptsTargetRegion(c, target)
  const limit = c.armed ? recoveryLimitMs : MAX_HAND_GAP_MS
  const recovering =
    !!c.candidate &&
    missingTimestamp !== undefined &&
    missingTimestamp >= c.lastTimestamp - MAX_PAIR_SKEW_MS &&
    missingTimestamp - c.lastTimestamp <= limit
  // A brief detection miss must not make the lock button flicker. The last
  // observed location permits confirmation only; it never supplies samples.
  const available = pair ?? (recovering ? c.candidate : null)
  const nearTarget =
    !!available &&
    (c.freeTarget ||
      (!!target &&
        (targetIsRegion
          ? sceneRegion(available.target) === sceneRegion(target)
          : Math.hypot(
              (available.target[0] - target[0]) * available.width,
              (available.target[1] - target[1]) * available.height
            ) <=
            Math.min(available.width, available.height) * 0.1)))
  const regionHint = targetIsRegion ? "highlighted section" : "ring"
  const useRollingHold = c.binocular || c.regionTarget === true
  let hint = c.armed ? "Hold steady." : `Place fingertip in the ${regionHint}.`
  let saved = false
  let addedSample = false
  if (!pair) {
    if (recovering) {
      c.paused = true
      // An eye frame can be captured before the most recent hand frame
      // and delivered after it. Keep the existing hold without adding time.
      c.pauseStartedAt = Math.min(
        c.pauseStartedAt ?? Infinity,
        missingTimestamp
      )
      c.pausedAt = Math.max(
        c.pausedAt ?? -Infinity,
        missingTimestamp,
        c.lastTimestamp
      )
      c.recoveryLimitMs = limit
      hint = evidenceHint ?? "Reacquiring hand…"
    } else {
      clearHold(c)
      c.candidate = null
      hint = evidenceHint ?? "Waiting for eye and hand."
    }
  } else if (pair.eyeId > c.lastEyeId && pair.sceneId > c.lastSceneId) {
    const previousTimestamp = c.lastTimestamp
    const gap = pair.sceneTimestamp - previousTimestamp
    c.lastTimestamp = pair.sceneTimestamp
    c.lastEyeId = pair.eyeId
    c.lastSceneId = pair.sceneId
    c.candidate = pair
    if (c.automatic && nearTarget && !c.armed && c.holds.length < required) {
      lockCalibrationPoint(c)
    }
    if (!c.armed) {
      clearHold(c)
      hint = nearTarget
        ? "Look at your fingertip. Press Space to lock."
        : `Keep your fingertip in the ${regionHint}.`
    } else {
      if (gap > (c.paused ? c.recoveryLimitMs : MAX_HAND_GAP_MS)) {
        clearHold(c)
      }
      const fingerMoved =
        !!c.anchor &&
        distance(c.anchor.target, pair.target) > MAX_FINGERTIP_MOVEMENT
      const gazeMoved =
        !!c.anchor && pairedEyeMovement(c.anchor, pair) > MAX_EYE_MOVEMENT_RAD
      if (!nearTarget || fingerMoved || gazeMoved) {
        if (!nearTarget) {
          c.settling = []
        }
        // Detector jitter contributes neither a sample nor hold time. Keep
        // earlier evidence unless fresh movement persists for 200 ms.
        c.movementSince ??= pair.sceneTimestamp
        c.paused = true
        hint = gazeMoved
          ? "Gaze readings shifted. Hold steady…"
          : "Fingertip readings shifted. Hold steady…"
        if (pair.sceneTimestamp - c.movementSince >= 200) {
          clearHold(c)
          if (nearTarget) {
            if (pair.secondEye) {
              c.settling = [pair]
            } else {
              c.anchor = pair
            }
            hint = "Settling gaze and fingertip…"
          } else {
            c.paused = true
            hint = `Keep your fingertip in the ${regionHint}.`
          }
        }
      } else {
        c.movementSince = null
        if (!c.anchor) {
          c.anchor = pair.secondEye ? settleBinocularHold(c, pair) : pair
          hint = "Settling gaze and fingertip…"
        }
        if (
          c.anchor &&
          pair.sceneTimestamp - c.anchor.sceneTimestamp >= HOLD_SETTLE_MS
        ) {
          let observedMs = 0
          if (c.pending.length) {
            if (!c.paused) {
              observedMs = gap
            } else if (referenceInterval > 0) {
              let resumedInterval =
                referenceInterval < gap ? referenceInterval : 0
              if (c.pausedAt !== undefined) {
                resumedInterval = pair.sceneTimestamp - c.pausedAt
              }
              // Two fresh pairs can straddle a brief miss. Keep the longer
              // observed side without counting the outage or bridging long gaps.
              if (
                useRollingHold &&
                gap <= MAX_BRIEF_HOLD_GAP_MS &&
                c.pauseStartedAt !== undefined &&
                c.pauseStartedAt < pair.sceneTimestamp
              ) {
                const timeBeforePause = c.pauseStartedAt - previousTimestamp
                resumedInterval = Math.max(resumedInterval, timeBeforePause)
              }
              observedMs = Math.max(
                0,
                Math.min(
                  resumedInterval,
                  referenceInterval,
                  gap,
                  MAX_HOLD_RESUME_CREDIT_MS
                )
              )
            }
          }
          c.pending.push({ pair, observedMs })
          c.heldDurationMs += observedMs
          addedSample = true
          if (useRollingHold) {
            while (
              c.pending.length > MAX_HOLD_WINDOW_SAMPLES ||
              pair.sceneTimestamp - c.pending[0].pair.sceneTimestamp >
                MAX_HOLD_WINDOW_MS
            ) {
              c.heldDurationMs -= c.pending.shift()!.observedMs
            }
            c.heldDurationMs -= c.pending[0].observedMs
            c.pending[0].observedMs = 0
          }
        }
        c.paused = false
        c.pauseStartedAt = undefined
        c.pausedAt = undefined
      }
    }
  }
  let sampleCount = c.pending.length
  let observedMs = c.heldDurationMs
  let progressLimit = 0.99
  const enoughRawEvidence =
    sampleCount >= MIN_HOLD_SAMPLES && observedMs >= MIN_HOLD_DURATION_MS
  if (sampleCount && (useRollingHold || (addedSample && enoughRawEvidence))) {
    let stability = assessHold(c.pending, observedMs, useRollingHold)
    if (
      addedSample &&
      enoughRawEvidence &&
      useRollingHold &&
      c.mode === "calibration" &&
      !canSaveHold(stability)
    ) {
      // Older jitter can fail the whole window even after a new steady hold.
      // Test the most recent span that could meet the same count and time.
      const start = recentHoldStart(c.pending)
      if (start > 0) {
        const recent = assessHold(c.pending.slice(start), 0, true)
        if (canSaveHold(recent)) {
          stability = recent
        }
      }
      // Moderate outliers can fall inside the broad window yet dominate RMS.
      // Recover the tighter cluster only if it meets the same save criteria
      // against the full set of observations.
      if (
        stability.hasConsensus &&
        stability.latestIsStable &&
        (!stability.gazeSteady || !stability.fingerSteady)
      ) {
        const tight = assessHold(c.pending, 0, true, 1)
        if (canSaveHold(tight)) {
          stability = tight
        }
      }
    }
    sampleCount = stability.hold.pairs.length
    observedMs = stability.observedMs
    if (!isSteadyHold(stability) || !stability.latestIsStable) {
      progressLimit = UNSTEADY_HOLD_PROGRESS_LIMIT
    }
    if (addedSample && enoughRawEvidence) {
      if (!isSteadyHold(stability)) {
        hint =
          stability.gazeSteady && stability.hasConsensus
            ? "Fingertip readings are unstable. Hold steady."
            : "Waiting for steadier eye and fingertip readings."
        if (!useRollingHold) {
          clearHold(c)
          sampleCount = observedMs = 0
        }
      } else if (canSaveHold(stability)) {
        // Accuracy checks score every raw pair in the settled window, including
        // jitter, even when the stable subset determines when sampling is done.
        c.holds.push(
          c.mode === "validation" && useRollingHold
            ? aggregate(c.pending.map(({ pair }) => pair))
            : stability.hold
        )
        c.targetOverride = null
        saved = true
        c.armed = false
        hint = "Point saved."
        clearHold(c)
      } else if (sampleCount >= MIN_HOLD_SAMPLES && stability.latestIsStable) {
        hint = "Samples received. Keep holding for more steady tracking time."
      } else {
        hint = "Collecting more steady readings…"
      }
    }
  }
  let status: CollectionResult["status"] = "waiting"
  if (saved) {
    status = "saved"
  } else if (c.armed) {
    if (!pair || c.paused || !nearTarget) {
      status = "paused"
    } else {
      status = c.pending.length ? "capturing" : "settling"
    }
  }
  const nextTarget = c.targetOverride ?? targets[c.holds.length] ?? null
  return {
    complete: c.holds.length >= required,
    progress: saved
      ? 1
      : Math.min(
          progressLimit,
          sampleCount / MIN_HOLD_SAMPLES,
          observedMs / MIN_HOLD_DURATION_MS
        ),
    hint,
    holds: c.holds,
    armed: c.armed,
    status,
    samples: saved ? c.holds.at(-1)!.pairs.length : sampleCount,
    canLock:
      !c.armed &&
      c.holds.length < required &&
      (c.allowEarlyLock === true ||
        (nearTarget &&
          (c.freeTarget ||
            target === (c.targetOverride ?? targets[c.holds.length])))),
    target: nextTarget,
    targetIsRegion: acceptsTargetRegion(c, nextTarget),
  }
}
function terms(p: Point, model: SceneCalibration["model"]): number[] {
  const [x, y] = p
  return model === "quadratic" ? [1, x, y, x * x, x * y, y * y] : [1, x, y]
}
function leastSquares(rows: number[][], values: number[][]): number[][] | null {
  const n = rows.length
  const columns = rows[0]?.length ?? 0
  if (!columns || n < columns) {
    return null
  }
  const q: number[][] = []
  const r = Array.from({ length: columns }, () =>
    Array<number>(columns).fill(0)
  )
  for (let j = 0; j < columns; j++) {
    const v = rows.map((row) => row[j])
    // Two-pass modified Gram-Schmidt avoids cancellation in nearly singular fits.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < j; i++) {
        const projection = q[i].reduce((sum, x, k) => sum + x * v[k], 0)
        r[i][j] += projection
        for (let k = 0; k < n; k++) {
          v[k] -= projection * q[i][k]
        }
      }
    }
    r[j][j] = Math.hypot(...v)
    if (r[j][j] < 1e-6 * Math.sqrt(n)) {
      return null
    }
    q.push(v.map((x) => x / r[j][j]))
  }
  const coefficients = values.map((targets) => {
    const a = q.map((col) => col.reduce((sum, x, i) => sum + x * targets[i], 0))
    for (let i = columns - 1; i >= 0; i--) {
      for (let j = i + 1; j < columns; j++) {
        a[i] -= r[i][j] * a[j]
      }
      a[i] /= r[i][i]
    }
    return a
  })
  return coefficients.every(finite) ? coefficients : null
}
function solve(
  holds: CalibrationHold[],
  model: SceneCalibration["model"]
): Pick<
  SceneCalibration,
  "coefficients" | "denominator" | "mean" | "scale" | "model"
> | null {
  const n = holds.length
  const columns = model === "quadratic" ? 6 : 3
  if (n <= columns || holds.some((h) => !finite([...h.feature, ...h.target]))) {
    return null
  }
  const mean = [0, 1].map(
    (axis) => holds.reduce((sum, h) => sum + h.feature[axis], 0) / n
  ) as Point
  const scale = [0, 1].map((axis) =>
    Math.sqrt(
      holds.reduce((sum, h) => sum + (h.feature[axis] - mean[axis]) ** 2, 0) / n
    )
  ) as Point
  if (scale.some((s) => s < 0.002)) {
    return null
  }
  const features = holds.map(
    (h) =>
      [
        (h.feature[0] - mean[0]) / scale[0],
        (h.feature[1] - mean[1]) / scale[1],
      ] as Point
  )
  if (model === "projective") {
    const rows = features.flatMap(([x, y], i) => {
      const [u, v] = holds[i].target
      return [
        [1, x, y, 0, 0, 0, -u * x, -u * y],
        [0, 0, 0, 1, x, y, -v * x, -v * y],
      ]
    })
    const solution = leastSquares(rows, [holds.flatMap((h) => h.target)])?.[0]
    if (!solution) {
      return null
    }
    const denominator: Point = [solution[6], solution[7]]
    const xs = features.map((p) => p[0])
    const ys = features.map((p) => p[1])
    // Do not admit a projective horizon inside the sampled feature rectangle.
    for (const x of [Math.min(...xs), Math.max(...xs)]) {
      for (const y of [Math.min(...ys), Math.max(...ys)]) {
        if (1 + denominator[0] * x + denominator[1] * y < 0.05) {
          return null
        }
      }
    }
    return {
      model,
      mean,
      scale,
      denominator,
      coefficients: [solution.slice(0, 3), solution.slice(3, 6)],
    }
  }
  const coefficients = leastSquares(
    features.map((p) => terms(p, model)),
    [0, 1].map((axis) => holds.map((h) => h.target[axis]))
  ) as [number[], number[]] | null
  if (!coefficients) {
    return null
  }
  return { model, mean, scale, coefficients }
}
export function mapSceneGaze(
  calibration: Pick<
    SceneCalibration,
    | "coefficients"
    | "denominator"
    | "mean"
    | "scale"
    | "model"
    | "binocular"
    | "geometry"
  >,
  feature: Point,
  secondEye?: Point,
  rays?: BinocularRays,
  width?: number,
  height?: number
): Point | null {
  if (calibration.geometry) {
    return rays && width && height
      ? (projectBinocularSceneGeometry(
          calibration.geometry,
          rays,
          width,
          height
        )?.position ?? null)
      : null
  }
  if (calibration.binocular) {
    return mapBinocularGaze(calibration.binocular, feature, secondEye)
  }
  if (!finite(feature)) {
    return null
  }
  const normalized: Point = [
    (feature[0] - calibration.mean[0]) / calibration.scale[0],
    (feature[1] - calibration.mean[1]) / calibration.scale[1],
  ]
  const row = terms(normalized, calibration.model)
  let divisor = 1
  if (calibration.model === "projective") {
    if (!calibration.denominator || !finite(calibration.denominator)) {
      return null
    }
    divisor +=
      calibration.denominator[0] * normalized[0] +
      calibration.denominator[1] * normalized[1]
    if (!Number.isFinite(divisor) || divisor < 1e-6) {
      return null
    }
  }
  const p = calibration.coefficients.map(
    (c) => c.reduce((sum, v, i) => sum + v * row[i], 0) / divisor
  ) as Point
  return finite(p) ? p : null
}
function summarizeErrors(errors: number[]) {
  return {
    rms: Math.sqrt(
      errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length
    ),
    maximum: Math.max(...errors),
    errors,
  }
}
function trainingError(
  holds: CalibrationHold[],
  fit: NonNullable<ReturnType<typeof solve>>
) {
  return summarizeErrors(
    holds.map((hold) => {
      const position = mapSceneGaze(fit, hold.feature)
      return position ? distance(position, hold.target) : Infinity
    })
  )
}
function crossValidate(
  holds: CalibrationHold[],
  model: SceneCalibration["model"]
) {
  return summarizeErrors(
    holds.map((hold, index) => {
      const fit = solve(
        holds.filter((_, i) => i !== index),
        model
      )
      const position = fit && mapSceneGaze(fit, hold.feature)
      return position ? distance(position, hold.target) : Infinity
    })
  )
}
export function fitSceneCalibration(
  holds: CalibrationHold[]
): SceneCalibration | null {
  return inspectSceneCalibration(holds).calibration
}
export function inspectSceneCalibration(
  holds: CalibrationHold[],
  sweep: CalibrationPair[] = [],
  rig?: BinocularSceneRig,
  horizontalFov?: number,
  { fixedDistance = false, reflections }: SceneCalibrationFitOptions = {}
): CalibrationFitResult {
  const failure = (reason: string): CalibrationFitResult => ({
    calibration: null,
    reason,
    retryIndex: null,
    rms: null,
    maximum: null,
    pointErrors: [],
  })
  if (holds.some((h) => !finite([...h.target, ...h.feature]))) {
    return failure("Invalid camera or gaze coordinates. Reconnect the cameras.")
  }
  const binocular = holds.some((hold) => hold.secondEye)
  const required = fixedDistance ? FIVE_POINT_CALIBRATION_TARGETS.length : 9
  const twoPasses = binocular && !fixedDistance && holds.length === 2 * required
  const targetRegions = new Set(holds.slice(0, required).map((h) => h.region))
  if (
    (holds.length !== required && !twoPasses) ||
    targetRegions.size !== required ||
    (twoPasses &&
      new Set(holds.slice(required).map((h) => h.region)).size !== required) ||
    (fixedDistance &&
      !FIVE_POINT_CALIBRATION_TARGETS.every((target) =>
        targetRegions.has(sceneRegion(target))
      )) ||
    holds.some((h) => h.region !== sceneRegion(h.target))
  ) {
    return failure(
      fixedDistance
        ? "Scene coverage is incomplete. Capture the center and all four corners."
        : "Scene coverage is incomplete. Follow all nine ring positions."
    )
  }
  const min = [0, 1].map((axis) =>
    Math.min(...holds.map((h) => h.target[axis]))
  ) as Point
  const max = [0, 1].map((axis) =>
    Math.max(...holds.map((h) => h.target[axis]))
  ) as Point
  if (max[0] - min[0] < 0.5 || max[1] - min[1] < 0.5) {
    return failure(
      "Scene coverage is too small. Spread the points across the view."
    )
  }
  if (binocular) {
    const fit = fitBinocularMapping(
      holds,
      holds.map(({ region }) => String(region)),
      {
        fixedDistance,
        requireDepthVariation: !fixedDistance,
        extraSamples: fixedDistance ? [] : sweep,
        centerGroup: String(
          fixedDistance
            ? sceneRegion(FIVE_POINT_CALIBRATION_TARGETS[0])
            : holds[0].region
        ),
      }
    )
    const coefficients = fitAffineMapping(holds)
    if (!fit || !coefficients) {
      return failure(
        fixedDistance
          ? "Could not fit both eyes. Check the eye models and spread the targets across the scene."
          : "Could not fit both eyes. Check the eye models and repeat at two distinct distances."
      )
    }
    const maximum = Math.max(...fit.training)
    const candidate: SceneCalibration = {
      model: "affine",
      coefficients,
      binocular: fit.mapping,
      mean: [0, 0],
      scale: [1, 1],
      bounds: { min, max },
      holds: [...holds],
      trainingRms: fit.trainingRms,
      maxTrainingError: maximum,
      crossValidationRms: fit.validationRms,
      maxValidationError: Math.max(...fit.heldOut),
    }
    if (
      holds.length === 9 &&
      sweep.length >= 3 &&
      holds.every(
        (hold) => hold.pairs.length && hold.pairs.every((pair) => pair.rays)
      ) &&
      sweep.every((pair) => pair.rays)
    ) {
      const representative = holds.map((hold) => {
        const ray = (name: "first" | "second", field: "origin" | "direction") =>
          [0, 1, 2].map((axis) =>
            median(hold.pairs.map((pair) => pair.rays![name][field][axis]))
          ) as Vector3
        return {
          ...hold.pairs[0],
          target: hold.target,
          rays: {
            first: {
              origin: ray("first", "origin"),
              direction: ray("first", "direction"),
            },
            second: {
              origin: ray("second", "origin"),
              direction: ray("second", "direction"),
            },
          },
        }
      })
      const geometric = fitBinocularSceneGeometry(
        [...representative, ...sweep],
        rig,
        horizontalFov,
        reflections
      )
      const training =
        geometric &&
        representative.map((sample) => {
          const result = projectBinocularSceneGeometry(
            geometric,
            sample.rays,
            sample.width,
            sample.height
          )
          return result ? distance(result.position, sample.target) : Infinity
        })
      const sweepDepths =
        geometric &&
        sweep.map(
          (sample) =>
            projectBinocularSceneGeometry(
              geometric,
              sample.rays!,
              sample.width,
              sample.height
            )?.point[2] ?? NaN
        )
      const variedDepth =
        sweepDepths &&
        sweepDepths.every(Number.isFinite) &&
        Math.max(...sweepDepths) >= 1.15 * Math.min(...sweepDepths)
      if (
        geometric &&
        training &&
        variedDepth &&
        Math.max(...training) <= MAX_CALIBRATION_POINT_ERROR
      ) {
        const heldOut = representative.map((sample, index) => {
          const trainingSamples = representative.filter((_, i) => i !== index)
          // The center sweep belongs to the center hold and must be withheld with it.
          const folded = fitBinocularSceneGeometry(
            holds[index].region === sceneRegion([0.5, 0.5])
              ? trainingSamples
              : [...trainingSamples, ...sweep],
            rig,
            horizontalFov,
            reflections
          )
          const result =
            folded &&
            projectBinocularSceneGeometry(
              folded,
              sample.rays,
              sample.width,
              sample.height
            )
          return result ? distance(result.position, sample.target) : Infinity
        })
        const rms = Math.sqrt(
          heldOut.reduce((sum, value) => sum + value ** 2, 0) / heldOut.length
        )
        if (
          Number.isFinite(rms) &&
          rms <= MAX_CALIBRATION_RMS &&
          rms <= fit.validationRms + 0.005 &&
          Math.max(...heldOut) <= MAX_CALIBRATION_POINT_ERROR
        ) {
          candidate.geometry = geometric
          candidate.trainingRms = Math.sqrt(
            training.reduce((sum, value) => sum + value ** 2, 0) /
              training.length
          )
          candidate.maxTrainingError = Math.max(...training)
          candidate.crossValidationRms = rms
          candidate.maxValidationError = Math.max(...heldOut)
          return {
            calibration: candidate,
            reason: "",
            retryIndex: null,
            rms,
            maximum: candidate.maxValidationError,
            pointErrors: heldOut,
          }
        }
      }
    }
    if (maximum > MAX_CALIBRATION_POINT_ERROR) {
      const retryIndex =
        holds.length === required ? fit.training.indexOf(maximum) : null
      const reason =
        retryIndex === null
          ? "The paired holds were inconsistent. Repeat calibration at two steady viewing distances."
          : `Refine ${sceneRegionLabel(holds[retryIndex].region).toLowerCase()}. The other ${required - 1} points are saved.`
      return {
        ...failure(reason),
        previewCalibration: candidate,
        retryIndex,
        rms: fit.trainingRms,
        maximum,
        pointErrors: fit.training,
      }
    }
    return {
      calibration: candidate,
      reason: "",
      retryIndex: null,
      rms: fit.validationRms,
      maximum: candidate.maxValidationError,
      pointErrors: fit.heldOut,
    }
  }
  const candidates = (["affine", "projective", "quadratic"] as const).flatMap(
    (model) => {
      const fit = solve(holds, model)
      return fit
        ? [
            {
              fit,
              error: crossValidate(holds, model),
              training: trainingError(holds, fit),
            },
          ]
        : []
    }
  )
  const usable = candidates.filter((c) => Number.isFinite(c.training.rms))
  const acceptable = usable.filter(
    (c) =>
      c.training.rms <= MAX_CALIBRATION_RMS &&
      c.training.maximum <= MAX_CALIBRATION_POINT_ERROR
  )
  // Keep the held-out model comparison when no precise fit exists. Filtering
  // for a looser training fit here could select an overfitted quadratic.
  const pool = acceptable.length ? acceptable : usable
  let selected = pool[0]
  for (const candidate of pool.slice(1)) {
    if (
      selected.error.rms > 1e-6 &&
      candidate.error.rms < selected.error.rms * 0.9
    ) {
      selected = candidate
    }
  }
  if (!selected) {
    return failure(
      "Eye gaze did not span two directions. Rebuild the eye model."
    )
  }
  const { fit, error, training } = selected
  const candidate: SceneCalibration = {
    ...fit,
    trainingRms: training.rms,
    maxTrainingError: training.maximum,
    crossValidationRms: error.rms,
    maxValidationError: error.maximum,
    bounds: { min, max },
    holds: [...holds],
  }
  // Leaving a corner out tests extrapolation beyond the remaining sample hull.
  // Use it to compare models. A bounded fit can proceed to the five fresh
  // physical checks even when collection noise exceeds the final RMS limit.
  // Only those independent checks can mark the mapping accurate. Repeating
  // the worst point does not necessarily resolve noise across several holds.
  if (training.maximum <= MAX_CALIBRATION_POINT_ERROR) {
    return {
      calibration: candidate,
      reason: "",
      retryIndex: null,
      rms: error.rms,
      maximum: error.maximum,
      pointErrors: error.errors,
    }
  }
  const retryIndex = training.errors.indexOf(training.maximum)
  const retryLabel = sceneRegionLabel(holds[retryIndex].region).toLowerCase()
  return {
    calibration: null,
    previewCalibration: candidate,
    reason: `Refine ${retryLabel}. The other ${required - 1} points are saved.`,
    retryIndex,
    rms: training.rms,
    maximum: training.maximum,
    pointErrors: training.errors,
  }
}
export function validateSceneCalibration(
  calibration: SceneCalibration,
  holds: CalibrationHold[],
  offset: Point = [0, 0],
  horizontalFov?: number
): ValidationResult | null {
  if (holds.length < 5 || !finite(offset)) {
    return null
  }
  let normalized = 0
  let pixels = 0
  let maxNormalizedError = 0
  let maxPixelError = 0
  let angularSquared = 0
  let maxAngular = 0
  const useAngular =
    typeof horizontalFov === "number" &&
    Number.isFinite(horizontalFov) &&
    horizontalFov > 0 &&
    horizontalFov < 180
  const points: ValidationPoint[] = []
  const residuals: ValidationResidual[] = []
  for (const [index, h] of holds.entries()) {
    if (!h.pairs.length) {
      return null
    }
    let holdNormalized = 0
    let holdPixels = 0
    const delta: Point = [0, 0]
    const pixelDelta: Point = [0, 0]
    const target: Point = [0, 0]
    for (const pair of h.pairs) {
      const mapped = mapSceneGaze(
        calibration,
        pair.feature,
        pair.secondEye,
        pair.rays,
        pair.width,
        pair.height
      )
      if (
        !mapped ||
        !finite(mapped) ||
        !finite(pair.target) ||
        !finite([pair.width, pair.height]) ||
        pair.width <= 0 ||
        pair.height <= 0
      ) {
        return null
      }
      const rawDelta: Point = [
        mapped[0] + offset[0] - pair.target[0],
        mapped[1] + offset[1] - pair.target[1],
      ]
      const error = Math.hypot(...rawDelta)
      const pixelError = Math.hypot(
        rawDelta[0] * pair.width,
        rawDelta[1] * pair.height
      )
      const weight = 1 / h.pairs.length
      if (useAngular) {
        const focal = 0.5 / Math.tan((horizontalFov! * Math.PI) / 360)
        const ray = (point: Point) => [
          (point[0] - 0.5) / focal,
          ((point[1] - 0.5) * (pair.height / pair.width)) / focal,
          1,
        ]
        const first = ray(pair.target)
        const second = ray([mapped[0] + offset[0], mapped[1] + offset[1]])
        const cosine =
          (first[0] * second[0] + first[1] * second[1] + 1) /
          (Math.hypot(...first) * Math.hypot(...second))
        const angle =
          (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180) / Math.PI
        angularSquared += (angle ** 2 * weight) / holds.length
        maxAngular = Math.max(maxAngular, angle)
      }
      holdNormalized += error ** 2 * weight
      holdPixels += pixelError ** 2 * weight
      maxNormalizedError = Math.max(maxNormalizedError, error)
      maxPixelError = Math.max(maxPixelError, pixelError)
      delta[0] += rawDelta[0] * weight
      delta[1] += rawDelta[1] * weight
      pixelDelta[0] += rawDelta[0] * pair.width * weight
      pixelDelta[1] += rawDelta[1] * pair.height * weight
      target[0] += pair.target[0] * weight
      target[1] += pair.target[1] * weight
      residuals.push({ delta: rawDelta, weight: weight / holds.length })
    }
    normalized += holdNormalized
    pixels += holdPixels
    points.push({
      index,
      target,
      position: [target[0] + delta[0], target[1] + delta[1]],
      delta,
      pixelDelta,
      normalizedError: Math.sqrt(holdNormalized),
      pixelError: Math.sqrt(holdPixels),
    })
  }
  const normalizedRms = Math.sqrt(normalized / holds.length)
  const passed =
    normalizedRms <= MAX_CALIBRATION_RMS &&
    maxNormalizedError <= MAX_CALIBRATION_POINT_ERROR
  let suggestedOffset: Point | null = null
  let retryIndex: number | null = null
  if (!passed) {
    const bias: Point = [0, 0]
    for (const point of points) {
      bias[0] += point.delta[0] / points.length
      bias[1] += point.delta[1] / points.length
    }
    const centeredErrors = residuals.map((point) => distance(point.delta, bias))
    const centeredRms = Math.sqrt(
      centeredErrors.reduce(
        (sum, e, index) => sum + e ** 2 * residuals[index].weight,
        0
      )
    )
    const candidate: Point = [offset[0] - bias[0], offset[1] - bias[1]]
    // This is a proposed correction, not an accuracy pass. It must be checked
    // against new physical fixations before it can supply valid gaze data.
    if (
      centeredRms <= MAX_CALIBRATION_RMS &&
      centeredRms <= normalizedRms * 0.5 &&
      Math.max(...centeredErrors) <= MAX_CALIBRATION_POINT_ERROR &&
      candidate.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)
    ) {
      suggestedOffset = candidate
    } else {
      const worst = points.reduce((a, b) =>
        a.normalizedError > b.normalizedError ? a : b
      )
      const remaining = points.filter((point) => point !== worst)
      const remainingRms = Math.sqrt(
        remaining.reduce((sum, point) => sum + point.normalizedError ** 2, 0) /
          remaining.length
      )
      if (
        remainingRms <= MAX_CALIBRATION_RMS &&
        remaining.every(
          (point) => point.normalizedError <= MAX_CALIBRATION_POINT_ERROR
        )
      ) {
        retryIndex = worst.index
      }
    }
  }
  return {
    ...(useAngular
      ? {
          angularRmsDegrees: Math.sqrt(angularSquared),
          maxAngularDegrees: maxAngular,
        }
      : {}),
    normalizedRms,
    pixelRms: Math.sqrt(pixels / holds.length),
    maxNormalizedError,
    maxPixelError,
    passed,
    holds: holds.length,
    pairs: holds.reduce((sum, h) => sum + h.pairs.length, 0),
    offset: [...offset],
    points,
    suggestedOffset,
    retryIndex,
  }
}
