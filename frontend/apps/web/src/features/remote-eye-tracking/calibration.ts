import { alignGazePoint } from "../tracking-calibration/session-alignment"
import { pointDistance } from "../../lib/tracking-math"
import type { SessionAlignment } from "../tracking-calibration/session-alignment.types"
import { applyGazeOffset } from "../eye-tracking/gaze-offset"
import { evaluateValidation } from "../tracking-calibration/validation-metrics"
import { hasRgbBasePoint, predictBasePointCandidate } from "./base-point-input"
import { RGB_FEATURE_COUNT } from "./rgb-features"
import { RGB_EMBEDDING_SIZE } from "./rgb-model-version"
import { fitRemoteFeatures } from "./feature-regression"
import {
  IR_PERSPECTIVE_VERSION,
  IR_PERSPECTIVE_MIN_SCALES,
  inferIrSphereObservation,
} from "./ir-perspective"
import { applyRemoteHeadCorrection } from "./head-motion-calibration"
import { webcamFocalLength, webcamGeometryPoint } from "./face-perspective"
import {
  personalizedFeatures,
  personalizedFeatureVersion,
  isBinocularInput,
} from "./personalized-features"
import type {
  CalibrationSample,
  HeadPose,
  Point,
  RemoteCalibration,
  RemoteMode,
  RemoteObservation,
  RemotePoseSupport,
  RemotePoseSupportScope,
  PersonalizedInputKind,
  ValidationResult,
  WebcamFixation,
} from "./remote-eye-tracking.types"
import {
  SCREEN_CALIBRATION_TARGETS,
  SCREEN_ACCURACY_TARGETS,
} from "../tracking-calibration/screen-calibration"
export const CALIBRATION_TARGETS = SCREEN_CALIBRATION_TARGETS
export const VALIDATION_TARGETS = SCREEN_ACCURACY_TARGETS
const MIN_QUALITY = 0.45
const MAX_AUTOMATIC_WEBCAM_CORRECTION = 0.35
const WEBCAM_HORIZONTAL_AGREEMENT = 0.18
const VALIDATION_POSE_MARGINS = [0.06, 0.06, 0.06, 0.025, 0.025, Math.log(1.08)]
// Normalized screen distance, used only for fitting support, never as verified accuracy.
export const MAX_SPATIAL_FIT_ERROR = 0.24
export function poseVector(pose: HeadPose): number[] {
  return [
    pose.yaw ?? 0,
    pose.pitch ?? 0,
    pose.roll ?? 0,
    pose.x,
    pose.y,
    Math.log(pose.scale),
  ]
}
export function createRemotePoseSupport(
  samples: CalibrationSample[]
): RemotePoseSupport {
  const unique = new Map<string, number[]>()
  for (const sample of samples) {
    if (!sample.observation.pose) {
      continue
    }
    const pose = poseVector(sample.observation.pose)
    if (!pose.every(Number.isFinite)) {
      continue
    }
    unique.set(pose.map((value) => value.toFixed(4)).join(","), pose)
    if (unique.size >= 4096) {
      break
    }
  }
  const poses = [...unique.values()]
  if (!poses.length) {
    return {
      poseSamples: [],
      poseBounds: { min: Array(6).fill(0), max: Array(6).fill(0) },
    }
  }
  return {
    poseSamples: poses,
    poseBounds: {
      min: poses[0]!.map((_, axis) =>
        Math.min(...poses.map((pose) => pose[axis]!))
      ),
      max: poses[0]!.map((_, axis) =>
        Math.max(...poses.map((pose) => pose[axis]!))
      ),
    },
  }
}
export function validObservation(
  observation: RemoteObservation,
  dimension?: number
): boolean {
  const { feature, pose } = observation
  return (
    !!feature &&
    feature.length > 0 &&
    (dimension === undefined || feature.length === dimension) &&
    feature.every(Number.isFinite) &&
    !!pose &&
    pose.scale > 0 &&
    poseVector(pose).every(Number.isFinite) &&
    observation.reason === null &&
    observation.quality >= MIN_QUALITY
  )
}
export function remoteFeatureVersion(observation: RemoteObservation): string {
  return (
    observation.featureVersion ?? `legacy-${observation.feature?.length ?? 0}`
  )
}
function targetKey(target: Point): string {
  return target.join(",")
}
function groupSamples(
  samples: CalibrationSample[]
): Map<string, CalibrationSample[]> {
  const groups = new Map<string, CalibrationSample[]>()
  for (const sample of samples) {
    const key = targetKey(sample.target)
    const group = groups.get(key) ?? []
    group.push(sample)
    groups.set(key, group)
  }
  return groups
}

/** Reject a compact IR fit driven only by pose, or by a single ocular axis. */
function hasBinocularOcularCoverage(
  groups: Map<string, CalibrationSample[]>
): boolean {
  const ocularPoints: Point[] = []
  for (const group of groups.values()) {
    let x = 0
    let y = 0
    for (const sample of group) {
      const feature = sample.observation.feature!
      if (feature.length < 4) {
        return false
      }
      // Use eye-local offsets: rolling a constant offset must not invent eye-motion coverage.
      x += (feature[0]! + feature[2]!) / 2
      y += (feature[1]! + feature[3]!) / 2
    }
    ocularPoints.push([x / group.length, y / group.length])
  }
  // Units are fractions of canthus span. This is a degeneracy guard, not an accuracy score.
  const minimumOcularSpan = 0.005
  for (const axis of [0, 1]) {
    const values = ocularPoints.map((point) => point[axis]!)
    if (Math.max(...values) - Math.min(...values) < minimumOcularSpan) {
      return false
    }
  }
  const meanX =
    ocularPoints.reduce((sum, point) => sum + point[0], 0) / ocularPoints.length
  const meanY =
    ocularPoints.reduce((sum, point) => sum + point[1], 0) / ocularPoints.length
  let varianceX = 0
  let varianceY = 0
  let covariance = 0
  for (const [x, y] of ocularPoints) {
    const dx = x - meanX
    const dy = y - meanY
    varianceX += dx * dx
    varianceY += dy * dy
    covariance += dx * dy
  }
  const varianceProduct = varianceX * varianceY
  const normalizedDeterminant =
    (varianceProduct - covariance * covariance) / varianceProduct
  return Number.isFinite(normalizedDeterminant) && normalizedDeterminant > 0.01
}
/**
 * A still-head grid cannot separate incidental head pose from gaze direction.
 * Appearance fits may learn individual pose axes that vary within many holds.
 */
function rgbSpatialColumns(samples: CalibrationSample[]): number[] | undefined {
  const dimension = samples[0]?.observation.feature?.length
  if (dimension === RGB_FEATURE_COUNT) {
    return [0, 1, 2, 3, 4, 5]
  }
  const gazeColumns = RGB_EMBEDDING_SIZE + 4
  if (dimension !== gazeColumns + VALIDATION_POSE_MARGINS.length) {
    return undefined
  }
  const columns = Array.from({ length: gazeColumns }, (_, index) => index)
  const poses = [...groupSamples(samples).values()].map((group) =>
    group.flatMap(({ observation }) =>
      observation.pose ? [poseVector(observation.pose)] : []
    )
  )
  for (const [axis, minimumSpan] of VALIDATION_POSE_MARGINS.entries()) {
    const movingHolds = poses.filter((hold) => {
      if (hold.length < 3) {
        return false
      }
      const values = hold.map((pose) => pose[axis]!).sort((a, b) => a - b)
      const trim = Math.floor(values.length * 0.1)
      return values[values.length - 1 - trim]! - values[trim]! >= minimumSpan
    })
    if (movingHolds.length > poses.length / 2) {
      columns.push(gazeColumns + axis)
    }
  }
  return columns
}

export function trainRemoteMapping(
  samples: CalibrationSample[],
  regularization: number,
  compactRgb = false
) {
  const activeColumns = compactRgb ? rgbSpatialColumns(samples) : undefined
  const model = fitRemoteFeatures(
    samples.map((sample) => ({
      feature: activeColumns
        ? activeColumns.map(
            (column) => sample.observation.feature?.[column] ?? NaN
          )
        : (sample.observation.feature ?? []),
      target: sample.target,
      group: targetKey(sample.target),
      quality: sample.observation.quality,
    })),
    regularization,
    {
      minimumFeatureScale:
        samples[0]?.observation.featureVersion === IR_PERSPECTIVE_VERSION
          ? IR_PERSPECTIVE_MIN_SCALES
          : undefined,
    }
  )
  if (!model || !activeColumns) {
    return model
  }
  // Existing profiles and inference use the full bank. An untrained axis has
  // exactly zero weight, regardless of the observed pose or feature magnitude.
  const dimension = samples[0]!.observation.feature!.length
  const expand = (values: number[], fill: number): number[] => {
    const full = Array<number>(dimension).fill(fill)
    for (const [index, column] of activeColumns.entries()) {
      full[column] = values[index]!
    }
    return full
  }
  const [x, y] = model.coefficients
  return {
    featureMean: expand(model.featureMean, 0),
    featureScale: expand(model.featureScale, 1),
    coefficients: [
      [x[0]!, ...expand(x.slice(1), 0)],
      [y[0]!, ...expand(y.slice(1), 0)],
    ] as [number[], number[]],
  }
}
export function projectRemoteMapping(
  model: Pick<
    RemoteCalibration,
    "featureMean" | "featureScale" | "coefficients"
  >,
  feature: number[]
): Point {
  const row = [
    1,
    ...feature.map(
      (f, j) => (f - model.featureMean[j]!) / model.featureScale[j]!
    ),
  ]
  return model.coefficients.map((coefficient) =>
    coefficient.reduce((sum, c, i) => sum + c * row[i]!, 0)
  ) as Point
}
export function fitRemoteCalibration(
  mode: RemoteMode,
  input: CalibrationSample[],
  compactRgb = false
): RemoteCalibration | null {
  const dimension = input.find((s) => validObservation(s.observation))
    ?.observation.feature?.length
  if (!dimension || dimension > 64) {
    return null
  }
  const samples = input.filter(
    (s) =>
      validObservation(s.observation, dimension) &&
      s.target.every((t) => Number.isFinite(t) && t >= 0 && t <= 1)
  )
  const versionedRgb = samples.some(
    (sample) => sample.observation.baseModelVersion !== undefined
  )
  if (
    versionedRgb &&
    (mode === "ir" ||
      dimension !== RGB_FEATURE_COUNT ||
      samples.some((sample) => !hasRgbBasePoint(sample.observation)))
  ) {
    return null
  }
  if (
    new Set(samples.map((sample) => remoteFeatureVersion(sample.observation)))
      .size !== 1
  ) {
    return null
  }
  const groups = groupSamples(samples)
  if (
    groups.size < 9 ||
    samples.length < 27 ||
    [...groups.values()].some((group) => group.length < 3)
  ) {
    return null
  }
  if (
    ["ir-camera-axes-v1", "ir-camera-axes-v2"].includes(
      remoteFeatureVersion(samples[0]!.observation)
    ) &&
    !hasBinocularOcularCoverage(groups)
  ) {
    return null
  }
  const targets = [...groups.values()].map((group) => group[0]!.target)
  if (
    [0, 1].some(
      (axis) =>
        Math.max(...targets.map((t) => t[axis]!)) -
          Math.min(...targets.map((t) => t[axis]!)) <
        0.5
    )
  ) {
    return null
  }
  if (
    samples.some(
      (s) => s.observation.pose!.kind !== samples[0]!.observation.pose!.kind
    )
  ) {
    return null
  }
  let best = { regularization: 0, error: Infinity, squaredError: Infinity }
  // Whole target groups stay together: nearby frames and repeated pose passes must never leak into validation.
  for (const regularization of [0.001, 0.01, 0.1, 1, 10]) {
    let error = 0
    let squaredError = 0
    for (const [key, heldOut] of groups) {
      const model = trainRemoteMapping(
        samples.filter((s) => targetKey(s.target) !== key),
        regularization,
        compactRgb
      )
      if (!model) {
        error = Infinity
        break
      }
      for (const sample of heldOut) {
        const point = projectRemoteMapping(model, sample.observation.feature!)
        const distance = Math.hypot(
          point[0] - sample.target[0],
          point[1] - sample.target[1]
        )
        error += distance / heldOut.length
        squaredError += (distance * distance) / heldOut.length
      }
    }
    error /= groups.size
    if (error < best.error) {
      best = { regularization, error, squaredError: squaredError / groups.size }
    }
  }
  if (!Number.isFinite(best.error) || best.error > MAX_SPATIAL_FIT_ERROR) {
    return null
  }
  const model = trainRemoteMapping(samples, best.regularization, compactRgb)
  if (!model) {
    return null
  }
  return {
    ...model,
    mode,
    baseModelVersion: samples[0]!.observation.baseModelVersion,
    featureVersion: remoteFeatureVersion(samples[0]!.observation),
    regularization: best.regularization,
    // Both feature and neural candidates report target-balanced held-out frame RMS.
    crossValidationError: Math.sqrt(best.squaredError),
    poseKind: samples[0]!.observation.pose!.kind,
    ...createRemotePoseSupport(samples),
    targetCount: groups.size,
    sampleCount: samples.length,
  }
}

/** Transform a complete reading set, never improve a score by dropping difficult frames. */
export function fitPersonalizedCalibration(
  mode: RemoteMode,
  samples: CalibrationSample[],
  kind: PersonalizedInputKind,
  compactRgb = false
): RemoteCalibration | null {
  if (!isBinocularInput(kind) && mode === "ir") {
    return null
  }
  if (isBinocularInput(kind) && mode !== "ir") {
    return null
  }
  if (
    !samples.length ||
    samples.some(
      (sample) =>
        !validObservation(sample.observation) ||
        sample.observation.source === "video"
    )
  ) {
    return null
  }
  if (
    new Set(samples.map((sample) => remoteFeatureVersion(sample.observation)))
      .size !== 1
  ) {
    return null
  }
  if (
    !isBinocularInput(kind) &&
    samples.some((sample) => !hasRgbBasePoint(sample.observation))
  ) {
    return null
  }
  if (
    isBinocularInput(kind) &&
    !hasBinocularOcularCoverage(groupSamples(samples))
  ) {
    return null
  }
  const transformed: CalibrationSample[] = []
  for (const sample of samples) {
    const feature = personalizedFeatures(sample.observation, kind)
    if (!feature) {
      return null
    }
    transformed.push({
      ...sample,
      observation: {
        ...sample.observation,
        feature,
        baseModelVersion: undefined,
        featureVersion: personalizedFeatureVersion(kind),
      },
    })
  }
  const fitted = fitRemoteCalibration(mode, transformed, compactRgb)
  if (!fitted) {
    return null
  }
  return {
    ...fitted,
    inputKind: kind,
    representationVersion: personalizedFeatureVersion(kind),
    featureVersion: remoteFeatureVersion(samples[0]!.observation),
    baseModelVersion: samples[0]!.observation.baseModelVersion,
  }
}
/** Captured fitting support; this range alone is not an independent accuracy check. */
export function remotePoseBounds(
  calibration: RemoteCalibration
): RemotePoseSupport["poseBounds"] {
  return {
    min: calibration.poseBounds.min.map((value, axis) =>
      Math.min(
        value,
        calibration.headCorrection?.poseBounds.min[axis] ?? Infinity,
        calibration.motionFit?.movingReadout?.poseBounds.min[axis] ?? Infinity
      )
    ),
    max: calibration.poseBounds.max.map((value, axis) =>
      Math.max(
        value,
        calibration.headCorrection?.poseBounds.max[axis] ?? -Infinity,
        calibration.motionFit?.movingReadout?.poseBounds.max[axis] ?? -Infinity
      )
    ),
  }
}
export function poseSupported(
  calibration: RemoteCalibration,
  pose: HeadPose | null,
  scope: RemotePoseSupportScope = "calibration"
): boolean {
  if (!pose || pose.kind !== calibration.poseKind || pose.scale <= 0) {
    return false
  }
  const vector = poseVector(pose)
  if (
    scope === "calibration" &&
    (calibration.webcamGeometry || calibration.webcamDirection)
  ) {
    return nearestPoseDistance(vector, calibration.poseSamples) <= 4.5
  }
  let margins = [0.15, 0.15, 0.15, 0.06, 0.06, Math.log(1.25)]
  if (scope === "validation" || calibration.inputKind === "base-point") {
    margins = VALIDATION_POSE_MARGINS
  }
  const bounds = remotePoseBounds(calibration)
  const insideBounds = vector.every(
    (value, axis) =>
      Number.isFinite(value) &&
      value >= bounds.min[axis]! - margins[axis]! &&
      value <= bounds.max[axis]! + margins[axis]!
  )
  if (!insideBounds) {
    return false
  }
  // A Cartesian box alone accepts unseen combinations (e.g. left translation + right yaw).
  const supportSamples = [
    ...calibration.poseSamples,
    ...(calibration.headCorrection?.poseSamples ?? []),
    ...(calibration.motionFit?.movingReadout?.poseSamples ?? []),
  ]
  return supportSamples.some(
    (sample) =>
      vector.reduce(
        (sum, v, j) => sum + ((v - sample[j]!) / margins[j]!) ** 2,
        0
      ) <= 2.25
  )
}
/** Evaluate the frozen spatial mapping, including at new valid head poses. */
export function predictRemoteGazeWithoutHeadCorrection(
  calibration: RemoteCalibration,
  observation: RemoteObservation
): Point | null {
  if (calibration.sphereModel) {
    if (
      calibration.mode !== "ir" ||
      calibration.poseKind !== "face" ||
      calibration.headCorrection ||
      calibration.inputKind !== "binocular-perspective" ||
      calibration.representationVersion !== IR_PERSPECTIVE_VERSION
    ) {
      return null
    }
    return (
      inferIrSphereObservation(calibration.sphereModel, observation)?.point ??
      null
    )
  }
  if (
    (calibration.baseModelVersion !== undefined &&
      observation.baseModelVersion !== calibration.baseModelVersion) ||
    remoteFeatureVersion(observation) !==
      (calibration.featureVersion ??
        `legacy-${calibration.featureMean.length}`) ||
    !validObservation(
      observation,
      calibration.inputKind !== undefined
        ? undefined
        : calibration.featureMean.length
    ) ||
    observation.pose?.kind !== calibration.poseKind
  ) {
    return null
  }
  if (calibration.inputKind === "base-point") {
    return predictBasePointCandidate(calibration, observation)
  }
  let feature = observation.feature!
  if (calibration.inputKind) {
    if (
      calibration.representationVersion !==
      personalizedFeatureVersion(calibration.inputKind)
    ) {
      return null
    }
    const personalized = personalizedFeatures(
      observation,
      calibration.inputKind
    )
    if (
      !personalized ||
      personalized.length !== calibration.featureMean.length
    ) {
      return null
    }
    feature = personalized
  }
  const point = projectRemoteMapping(calibration, feature)
  return point.every(Number.isFinite) ? point : null
}
export function predictRemoteGaze(
  calibration: RemoteCalibration,
  observation: RemoteObservation
): Point | null {
  const point = predictRemoteGazeWithoutHeadCorrection(calibration, observation)
  if (!point) {
    return point
  }
  if (calibration.motionFit?.movingReadout) {
    return applyWebcamMovingReadout(
      point,
      observation,
      calibration.poseSamples,
      calibration.motionFit.movingReadout
    )
  }
  if (!calibration.headCorrection) {
    const { webcamGeometry, webcamDirection, webcamFixations } = calibration
    if ((!webcamGeometry && !webcamDirection) || !observation.pose) {
      return point
    }
    const distance = nearestPoseDistance(
      poseVector(observation.pose),
      calibration.poseSamples
    )
    const movement = Math.min(1, Math.max(0, (distance - 1.5) / 1.5))
    let corrected = point
    let geometricPoint: Point | null = null
    if (
      webcamGeometry &&
      (movement > 0 || webcamGeometry.axis || webcamFixations)
    ) {
      const projected = webcamGeometryPoint(observation, calibration.mode)
      if (projected) {
        geometricPoint = projectRemoteMapping(webcamGeometry, projected)
        corrected = blendScreenPoints(
          point,
          geometricPoint,
          webcamGeometry.axis ? 0.45 : 0.45 * movement,
          MAX_AUTOMATIC_WEBCAM_CORRECTION,
          webcamGeometry.axis
        )
      }
    }
    if (webcamDirection && observation.webcamDirection?.length === 2) {
      const [x, y] = observation.webcamDirection
      const imageX = observation.pose.x
      const calibratedX = Math.max(
        calibration.poseBounds.min[3]!,
        Math.min(imageX, calibration.poseBounds.max[3]!)
      )
      const focal = webcamFocalLength(observation, calibration.mode)
      // Approximate the moving eye origin from lateral image displacement.
      // Retain half the projection because the network already uses head pose.
      const lateral =
        (0.5 * movement * (imageX - calibratedX) * observation.width) / focal
      const shift = Number.isFinite(lateral)
        ? Math.max(-0.15, Math.min(0.15, lateral))
        : 0
      const measured = projectRemoteMapping(webcamDirection, [x, y])
      let directionalPoint = measured
      if (shift !== 0) {
        const translated = projectRemoteMapping(webcamDirection, [x + shift, y])
        const geometryX =
          webcamGeometry?.axis === "vertical" ? undefined : geometricPoint?.[0]
        // Preserve agreement between the two pose-aware estimates when the
        // appearance estimate is far from both.
        const preserveAgreement =
          geometryX !== undefined &&
          Math.abs(directionalPoint[0] - geometryX) <=
            WEBCAM_HORIZONTAL_AGREEMENT &&
          Math.abs(point[0] - geometryX) > MAX_AUTOMATIC_WEBCAM_CORRECTION &&
          Math.abs(point[0] - directionalPoint[0]) >
            MAX_AUTOMATIC_WEBCAM_CORRECTION &&
          Math.abs(translated[0] - geometryX) >
            Math.abs(directionalPoint[0] - geometryX)
        if (!preserveAgreement) {
          directionalPoint = translated
        }
      }
      corrected = blendScreenPoints(
        corrected,
        directionalPoint,
        webcamDirection.axis ? 0.5 + 0.25 * movement : 0.25 + 0.5 * movement,
        MAX_AUTOMATIC_WEBCAM_CORRECTION,
        webcamDirection.axis
      )
      if (webcamFixations && geometricPoint && movement < 1) {
        corrected = correctWebcamFixation(
          corrected,
          [geometricPoint[0], measured[1]],
          webcamFixations,
          1 - movement,
          Boolean(webcamGeometry?.axis)
        )
      }
    }
    return corrected
  }
  return applyRemoteHeadCorrection(
    calibration.headCorrection,
    observation.pose!,
    point
  )
}

function blendScreenPoints(
  point: Point,
  candidate: Point,
  weight: number,
  maximumCorrection: number,
  axis?: "horizontal" | "vertical" | "both"
): Point {
  const dx = axis === "vertical" ? 0 : candidate[0] - point[0]
  const dy = axis === "horizontal" ? 0 : candidate[1] - point[1]
  const correction = Math.hypot(dx, dy)
  if (!Number.isFinite(correction)) {
    return point
  }
  const blend = Math.min(weight, maximumCorrection / correction)
  return [point[0] + blend * dx, point[1] + blend * dy]
}

function fixationWeight(distance: number, radius: number): number {
  const t = Math.max(0, 1 - distance / radius)
  return t * t * (3 - 2 * t)
}

/** Correct local gain only where the current eyes and pose have calibration support. */
function correctWebcamFixation(
  point: Point,
  cue: Point,
  fixations: WebcamFixation[],
  poseWeight: number,
  independentHorizontal: boolean
): Point {
  for (const anchor of fixations) {
    const distance = pointDistance(cue, anchor.cue)
    if (!(distance < anchor.radius)) {
      continue
    }
    const support = fixationWeight(distance, anchor.radius)
    const withinFixation = fixationWeight(distance, anchor.spread)
    const { baseline, target } = anchor
    const measuredBias = Math.max(
      Math.abs(baseline[1] - target[1]),
      Math.abs(anchor.cue[1] - target[1])
    )
    // Limit gain reduction to the vertical bias actually measured at this dot.
    const reduceOvershoot = (y: number) =>
      y - Math.sign(y - 0.5) * Math.min(measuredBias, 0.1 * Math.abs(y - 0.5))
    const x = point[0] + withinFixation * (target[0] - baseline[0])
    const y =
      reduceOvershoot(point[1]) +
      withinFixation * (target[1] - reduceOvershoot(baseline[1]))
    const candidate: Point = [
      (x + cue[0] + support * (target[0] - anchor.cue[0])) / 2,
      (y + cue[1] + support * (target[1] - anchor.cue[1])) / 2,
    ]
    // A coupled iris fit supplies location, but only independent iris X can revise X at rest.
    return blendScreenPoints(
      point,
      candidate,
      poseWeight * Math.min(1, 2 * support),
      MAX_AUTOMATIC_WEBCAM_CORRECTION,
      independentHorizontal ? "both" : "vertical"
    )
  }
  return point
}

function nearestPoseDistance(pose: number[], samples: number[][]): number {
  let nearest = Infinity
  for (const sample of samples) {
    let squared = 0
    for (const [axis, margin] of VALIDATION_POSE_MARGINS.entries()) {
      squared += ((pose[axis]! - sample[axis]!) / margin) ** 2
    }
    nearest = Math.min(nearest, squared)
  }
  return Math.sqrt(nearest)
}

/** Weight the moving readout from this frame's pose, without temporal state. */
export function applyWebcamMovingReadout(
  point: Point,
  observation: RemoteObservation,
  restingPoses: number[][],
  mapping: NonNullable<
    NonNullable<RemoteCalibration["motionFit"]>["movingReadout"]
  >
): Point {
  if (!observation.pose || observation.feature?.length !== RGB_FEATURE_COUNT) {
    return point
  }
  const pose = poseVector(observation.pose)
  const distance = nearestPoseDistance(pose, restingPoses)
  if (distance <= 1.5) {
    return point
  }
  const support = nearestPoseDistance(pose, mapping.poseSamples)
  const weight = Math.max(
    0,
    Math.min(1, (distance - 1.5) / 1.5, (4.5 - support) / 1.5)
  )
  if (!(weight > 0)) {
    return point
  }
  return blendScreenPoints(
    point,
    projectRemoteMapping(mapping, observation.feature),
    weight,
    0.5
  )
}
export function evaluateRemoteValidation(
  calibration: RemoteCalibration,
  samples: CalibrationSample[],
  width: number,
  height: number,
  offset: Point = [0, 0],
  alignment: SessionAlignment | null = null
): ValidationResult | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  const metrics = evaluateValidation(
    samples.map((sample) => ({
      timestamp: sample.observation.timestamp,
      targetId: sample.targetId,
      target: sample.target,
      point: applyGazeOffset(
        alignGazePoint(
          predictRemoteGaze(calibration, sample.observation),
          alignment
        ),
        offset
      ),
      reason: sample.observation.reason,
    })),
    { width, height }
  )
  if (
    metrics.rmsPixels === null ||
    metrics.meanPixels === null ||
    metrics.p95Pixels === null ||
    metrics.jitterPixels === null
  ) {
    return null
  }
  return {
    ...metrics,
    meanPixels: metrics.meanPixels,
    rmsPixels: metrics.rmsPixels,
    p95Pixels: metrics.p95Pixels,
    jitterPixels: metrics.jitterPixels,
  }
}
