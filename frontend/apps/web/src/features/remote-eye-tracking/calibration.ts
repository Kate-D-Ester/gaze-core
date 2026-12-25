import {
  alignGazePoint,
  applyAreaCorrections,
} from "../tracking-calibration/session-alignment"
import type { SessionAlignment } from "../tracking-calibration/session-alignment.types"
import { applyGazeOffset } from "../eye-tracking/gaze-offset"
import { evaluateValidation } from "../tracking-calibration/validation-metrics"
import type { ValidationViewport } from "../tracking-calibration/validation-metrics.types"
import { GazeBubbleProcessor } from "../gaze-bubble/gaze-bubble"
import type { GazeBubbleSample } from "../gaze-bubble/gaze-bubble.types"
import { median } from "./ir-fixation-statistics"
import { RGB_FEATURE_COUNT } from "./rgb-features"
import type {
  CalibrationSample,
  HeadPose,
  Point,
  RemoteCalibration,
  RemoteObservation,
  RemotePoseSupport,
  RemotePoseSupportScope,
  ValidationResult,
  ViewportProjection,
} from "./remote-eye-tracking.types"
import { isRgbMode } from "./remote-eye-tracking.types"
import {
  SCREEN_CALIBRATION_TARGETS,
  SCREEN_ACCURACY_TARGETS,
} from "../tracking-calibration/screen-calibration"

export const CALIBRATION_TARGETS = SCREEN_CALIBRATION_TARGETS
export const VALIDATION_TARGETS = SCREEN_ACCURACY_TARGETS
const MIN_QUALITY = 0.45
export const NEAR_FRONTAL_RAD = 0.06
const WEBCAM_TRACKING_MARGINS = [0.5, 0.5, 0.5, 0.2, 0.2, Math.log(1.6)]
export const VALIDATION_POSE_MARGINS = [
  NEAR_FRONTAL_RAD,
  NEAR_FRONTAL_RAD,
  NEAR_FRONTAL_RAD,
  0.025,
  0.025,
  Math.log(1.08),
]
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
  const eye = observation.singleRgbEye
  return (
    ((!!feature &&
      feature.length > 0 &&
      (dimension === undefined || feature.length === dimension) &&
      feature.every(Number.isFinite)) ||
      (dimension === undefined &&
        !!eye &&
        observation.vectors?.[eye]?.source === "iris-landmarks")) &&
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
export function withinWebcamTrackingRange(
  calibration: RemoteCalibration,
  pose: HeadPose | null
): boolean {
  if (
    pose?.kind !== "face" ||
    calibration.poseKind !== "face" ||
    pose.yaw === null ||
    pose.pitch === null ||
    pose.roll === null ||
    !calibration.poseSamples.length
  ) {
    return false
  }
  const { min, max } = calibration.poseBounds
  return poseVector(pose).every((value, axis) => {
    const margin = WEBCAM_TRACKING_MARGINS[axis]!
    return value >= min[axis]! - margin && value <= max[axis]! + margin
  })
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
export function webcamTurn(
  pose: HeadPose,
  bounds: RemotePoseSupport["poseBounds"]
) {
  if (pose.kind !== "face" || pose.yaw === null || pose.roll === null) {
    return 0
  }
  const center = (axis: number) => (bounds.min[axis]! + bounds.max[axis]!) / 2
  const distance = Math.hypot(pose.yaw - center(0), pose.roll - center(2))
  return Number.isFinite(distance)
    ? Math.min(0.4, Math.max(0, distance - 0.1))
    : 0
}

export function nearestPoseDistance(
  pose: number[],
  samples: number[][]
): number {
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
export function remoteScreenPoint(
  mapped: Point | null,
  alignment: SessionAlignment | null,
  offset: Point,
  includeAreas = true
): Point | null {
  const point = applyGazeOffset(alignGazePoint(mapped, alignment), offset)
  return includeAreas ? applyAreaCorrections(point, alignment?.areas) : point
}
export function remoteTrackingPoint(
  mapped: Point | null,
  alignment: SessionAlignment | null,
  offset: Point,
  calibration: RemoteCalibration | null,
  observation: RemoteObservation | null,
  projection?: ViewportProjection | null
): Point | null {
  const point = remoteScreenPoint(mapped, alignment, offset, false)
  if (
    calibration?.mode === "webcam" &&
    observation?.serviceAreaWeight !== undefined
  ) {
    return projectViewport(
      applyAreaCorrections(
        point,
        alignment?.areas,
        observation.serviceAreaWeight
      ),
      projection
    )
  }
  const adjusted = applyAreaCorrections(point, alignment?.areas)
  if (
    !point ||
    !adjusted ||
    point === adjusted ||
    calibration?.mode !== "webcam" ||
    !observation?.pose
  ) {
    return projectViewport(adjusted, projection)
  }
  const turn = webcamTurn(observation.pose, calibration.poseBounds)
  const weight = Math.min(1, turn / 0.25)
  return projectViewport(
    [
      adjusted[0] + weight * (point[0] - adjusted[0]),
      adjusted[1] + weight * (point[1] - adjusted[1]),
    ],
    projection
  )
}

export function projectViewport(
  point: Point | null,
  projection?: ViewportProjection | null
): Point | null {
  if (!point || !projection) {
    return point
  }
  return [
    point[0] * projection.scale[0] + projection.shift[0],
    point[1] * projection.scale[1] + projection.shift[1],
  ]
}
export function suggestCheckOffset(
  validation: Pick<ValidationResult, "targets">,
  viewport: ValidationViewport
): Point | null {
  const targets = validation.targets ?? []
  const usable = targets.filter(
    ({ biasPixels, sampleCount, validFraction }) =>
      biasPixels?.every(Number.isFinite) &&
      sampleCount >= 18 &&
      validFraction >= 0.9
  )
  if (usable.length < 5 || usable.length < targets.length * 0.85) {
    return null
  }

  function correction(axis: 0 | 1, dimension: number) {
    if (!Number.isFinite(dimension) || dimension <= 0) {
      return 0
    }
    const biases = usable.map(({ biasPixels }) => biasPixels![axis])
    const limit = dimension * 0.08
    const estimate = (values: number[]) =>
      Math.max(-limit, Math.min(limit, median(values)))
    const shift = estimate(biases)
    if (Math.abs(shift) < Math.max(8, dimension * 0.015)) {
      return 0
    }
    const residuals = biases.map((bias, index) =>
      Math.abs(bias - estimate(biases.filter((_, other) => index !== other)))
    )
    const improved = residuals.filter(
      (value, index) => value < Math.abs(biases[index]!)
    )
    const sum = (values: number[]) =>
      values.reduce((total, value) => total + Math.abs(value), 0)
    if (
      improved.length < 0.75 * biases.length ||
      sum(residuals) > 0.8 * sum(biases)
    ) {
      return 0
    }
    return -shift / dimension
  }
  const shift: Point = [
    correction(0, viewport.width),
    correction(1, viewport.height),
  ]
  return shift.some(Boolean) ? shift : null
}

export function webcamMotion(
  observation: RemoteObservation
): GazeBubbleSample["motion"] {
  if (observation.serviceStabilized) {
    return { stabilized: true }
  }
  const { feature, pose } = observation
  if (
    !feature ||
    feature.length !== RGB_FEATURE_COUNT ||
    pose?.kind !== "face" ||
    pose.yaw === null ||
    pose.pitch === null ||
    pose.roll === null ||
    observation.singleRgbEye ||
    observation.reason
  ) {
    return undefined
  }
  const head = poseVector(pose).map(
    (value, axis) => value / (axis === 3 || axis === 4 ? 0.06 : 0.15)
  )
  const iris: Point = [
    (feature[2]! + feature[4]!) * 2,
    (feature[3]! + feature[5]!) * 3,
  ]
  const difference: Point = [
    (feature[2]! - feature[4]!) * 4,
    (feature[3]! - feature[5]!) * 6,
  ]
  return head.every(Number.isFinite) &&
    iris.every(Number.isFinite) &&
    difference.every(Number.isFinite)
    ? {
        head,
        iris,
        binocular: { difference, rotation: Math.hypot(pose.yaw, pose.roll) },
      }
    : undefined
}
export function evaluateCapturedPoints(
  calibration: RemoteCalibration,
  samples: CalibrationSample[],
  width: number,
  height: number,
  offset: Point,
  alignment: SessionAlignment | null,
  projection: ViewportProjection | null | undefined,
  getPoint: (sample: CalibrationSample) => Point | null
): ValidationResult | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  const display = isRgbMode(calibration.mode) ? new GazeBubbleProcessor() : null
  const options = {
    width,
    height,
    profile: "remote-webcam" as const,
    stabilize: false,
    errorRadiusPx: null,
    verified: false,
  }
  const metrics = evaluateValidation(
    samples.map((sample) => {
      const timestamp = sample.observation.timestamp
      const point = remoteTrackingPoint(
        getPoint(sample),
        alignment,
        offset,
        calibration,
        sample.observation,
        projection
      )
      const bubble = display?.update(
        point && {
          point,
          timestamp,
          motion:
            calibration.mode === "webcam"
              ? webcamMotion(sample.observation)
              : undefined,
        },
        options,
        timestamp
      )
      return {
        timestamp,
        targetId: sample.targetId,
        target: sample.target,
        point,
        ...(display && { displayedPoint: bubble?.center ?? null }),
        reason: sample.observation.reason,
      }
    }),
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
