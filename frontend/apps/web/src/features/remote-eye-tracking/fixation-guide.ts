import type {
  CalibrationSample,
  Point,
  RemoteMode,
  RemoteObservation,
} from "./remote-eye-tracking.types"
import { ScreenCalibrationGuide } from "../tracking-calibration/screen-calibration"
import { poseVector } from "./calibration"
import type {
  RemoteFixationEstimate,
  RemoteFixationSignal,
} from "./fixation-guide.types"
import { SCREEN_FRAME_MAX_AGE_MS } from "../tracking-calibration/screen-calibration-protocol"
import { IrFixationGuide } from "./ir-fixation-guide"
import { IrFixationStability } from "./ir-fixation-stability"
import type { CaptureAcceptance } from "./sample-collector.types"

const HEAD_STABILITY_LIMITS = [0.04, 0.04, 0.04, 0.025, 0.025, 0.04]

function measuredCameraOffsets(
  observation: RemoteObservation,
  mode: RemoteMode
): number[] | null {
  const camera = observation.cameraOcularOffsets
  if (camera?.length === 4 && camera.every(Number.isFinite)) {
    return camera
  }
  const vectors = observation.vectors
  const left = vectors?.leftEye
  const right = vectors?.rightEye
  if (
    vectors?.coordinateSpace !==
      "camera-image-x-right-y-down-z-toward-camera" ||
    !left ||
    !right ||
    left.camera.length !== 2 ||
    right.camera.length !== 2 ||
    (mode === "ir" &&
      (left.source !== "ir-pupil" || right.source !== "ir-pupil"))
  ) {
    return null
  }
  const offsets = [...right.camera, ...left.camera]
  return offsets.every(Number.isFinite) ? offsets : null
}

function signal(
  observation: RemoteObservation,
  mode: RemoteMode,
  kind: RemoteFixationSignal["kind"] | null
): RemoteFixationSignal | null {
  // Prefer measured binocular displacement to the noisy, uncalibrated neural
  // estimate. Keep the baseline's source fixed when resuming older captures.
  if (kind === null || kind === "camera-ocular") {
    const camera = measuredCameraOffsets(observation, mode)
    if (camera) {
      return {
        kind: "camera-ocular",
        point: [(camera[0] + camera[2]) / 2, (camera[1] + camera[3]) / 2],
        orientation: [-1, 1],
        jitterLimit: 0.025,
        minimumMovement: 0.004,
      }
    }
    if (kind === "camera-ocular") {
      return null
    }
  }
  if (observation.basePoint?.every(Number.isFinite)) {
    const reference =
      mode === "ir" && observation.pose?.kind === "eye-reference"
    if (mode === "ir" && !reference) {
      return null
    }
    return {
      kind: reference ? "reference" : "network",
      point: observation.basePoint,
      orientation: reference ? [-1, 1] : [1, 1],
      jitterLimit: reference ? 0.025 : 0.04,
      minimumMovement: reference ? 0.004 : 0.015,
    }
  }
  // Feature arrays mix eye and face axes. Their first two values are not screen gaze.
  return null
}

/** Capture guidance only. Independent checks and intentional motion holds bypass this. */
export class RemoteFixationGuide {
  private guide: ScreenCalibrationGuide | IrFixationGuide | null = null
  private signalKind: RemoteFixationSignal["kind"] | null = null
  private directionWindow: RemoteObservation[] = []
  private directionTarget: Point | null = null
  private centerPose: number[] | null = null
  private readonly stability = new IrFixationStability()
  reason = ""
  constructor(
    private readonly mode: RemoteMode,
    training: CalibrationSample[]
  ) {
    const targets = new Map<string, CalibrationSample[]>()
    for (const sample of training) {
      const key = sample.target.join(",")
      const group = targets.get(key) ?? []
      group.push(sample)
      targets.set(key, group)
    }
    for (const group of targets.values()) {
      this.record(group[0].target, group)
    }
  }
  private read(observation: RemoteObservation): RemoteFixationSignal | null {
    const value = signal(observation, this.mode, this.signalKind)
    if (!value || (this.signalKind && this.signalKind !== value.kind)) {
      return null
    }
    if (!this.guide) {
      this.signalKind = value.kind
      if (this.mode === "ir" && value.kind === "camera-ocular") {
        this.guide = new IrFixationGuide(value.minimumMovement)
      } else {
        this.guide = new ScreenCalibrationGuide(
          value.orientation,
          value.minimumMovement
        )
      }
    }
    return value
  }
  record(target: Point, samples: CalibrationSample[]): void {
    const points = samples.flatMap((sample) => {
      const value = this.read(sample.observation)
      return value ? [value.point] : []
    })
    this.guide?.record(target, points)
    if (target.every((value) => value === 0.5)) {
      const poses = samples.flatMap((sample) => {
        const pose = sample.observation.pose
        return pose?.kind === "face" ? [poseVector(pose)] : []
      })
      if (poses.length) {
        this.centerPose = HEAD_STABILITY_LIMITS.map(
          (_, axis) =>
            poses.reduce((sum, pose) => sum + pose[axis], 0) / poses.length
        )
      }
    }
    this.directionWindow = []
    this.directionTarget = null
    this.stability.reset()
  }
  private directionEstimate(
    target: Point,
    observation: RemoteObservation,
    value: RemoteFixationSignal
  ): RemoteFixationEstimate {
    if (this.mode !== "ir" || value.kind !== "camera-ocular") {
      return { point: value.point }
    }
    const previous = this.directionWindow.at(-1)
    const firstPose = this.directionWindow[0]?.pose
    let changedHead = false
    if (firstPose && observation.pose) {
      const first = poseVector(firstPose)
      changedHead = poseVector(observation.pose).some(
        (position, axis) =>
          Math.abs(position - first[axis]) > HEAD_STABILITY_LIMITS[axis]
      )
    }
    if (
      !this.directionTarget?.every((value, axis) => value === target[axis]) ||
      (previous &&
        observation.timestamp - previous.timestamp > SCREEN_FRAME_MAX_AGE_MS) ||
      changedHead
    ) {
      this.directionWindow = []
      this.directionTarget = [...target]
    }
    if (observation.timestamp !== this.directionWindow.at(-1)?.timestamp) {
      this.directionWindow.push(observation)
      this.directionWindow = this.directionWindow.slice(-5)
    }
    const points = this.directionWindow.map(
      (sample) => this.read(sample)!.point
    )
    return {
      point: [0, 1].map(
        (axis) =>
          points.reduce((sum, point) => sum + point[axis], 0) / points.length
      ) as Point,
      count: points.length,
    }
  }
  private comparableHead(observation: RemoteObservation): boolean {
    if (!this.centerPose || observation.pose?.kind !== "face") {
      return true
    }
    return poseVector(observation.pose).every(
      (position, axis) =>
        Math.abs(position - this.centerPose![axis]) <=
        HEAD_STABILITY_LIMITS[axis]
    )
  }
  accepts(
    target: Point,
    observation: RemoteObservation,
    samples: CalibrationSample[]
  ): CaptureAcceptance {
    const value = this.read(observation)
    this.reason = ""
    if (!value) {
      this.directionWindow = []
      this.stability.reset()
      this.reason = "Waiting for a clear eye reading"
      return false
    }
    const headBiased =
      this.mode === "ir" &&
      value.kind === "camera-ocular" &&
      !this.comparableHead(observation)
    if (
      headBiased &&
      this.guide instanceof IrFixationGuide &&
      !this.guide.supportsTarget(target) &&
      target.some((position) => position !== 0.5)
    ) {
      this.reason = "Return your head to the center-dot position"
      return false
    }
    if (this.guide instanceof IrFixationGuide) {
      const points = samples.flatMap((sample) => {
        const measured = this.read(sample.observation)
        return measured ? [measured.point] : []
      })
      const firstPose = samples[0]?.observation.pose
      if (firstPose && observation.pose) {
        const previous = poseVector(firstPose)
        if (
          poseVector(observation.pose).some(
            (position, axis) =>
              Math.abs(position - previous[axis]) > HEAD_STABILITY_LIMITS[axis]
          )
        ) {
          this.stability.reset()
          this.reason = "Hold your head steady"
          return false
        }
      }
      if (this.guide.atOtherAnchor(value.point, target)) {
        this.stability.reset()
        this.reason = "Look toward the dot"
        return false
      }
      const stability = this.stability.inspect(
        value.point,
        observation.timestamp,
        points,
        value.jitterLimit
      )
      if (stability !== true) {
        this.reason =
          stability === "pause"
            ? "Measuring your eyes…"
            : "Hold your gaze steady"
        if (stability === false) {
          this.directionWindow = []
        }
        return stability
      }
      points.push(value.point)
      if (!this.guide.supportsHold(target, points)) {
        this.reason = "Eye movement wasn’t distinguishable"
        return false
      }
    }
    const estimate = this.directionEstimate(target, observation, value)
    const matches =
      this.guide!.matches(estimate.point, target, estimate.count) &&
      !(
        this.guide instanceof IrFixationGuide &&
        this.guide.contradicts(value.point, target)
      )
    if (!matches) {
      this.reason = headBiased
        ? "Return your head to the center-dot position"
        : "Look toward the dot"
      return false
    }
    if (this.guide instanceof IrFixationGuide) {
      return true
    }
    const recent = samples.slice(-5).flatMap((sample) => {
      const measured = this.read(sample.observation)
      return measured ? [measured.point] : []
    })
    recent.push(value.point)
    const mean: Point = [0, 0]
    for (const point of recent) {
      mean[0] += point[0] / recent.length
      mean[1] += point[1] / recent.length
    }
    const jitter = Math.sqrt(
      recent.reduce(
        (sum, point) =>
          sum + (point[0] - mean[0]) ** 2 + (point[1] - mean[1]) ** 2,
        0
      ) / recent.length
    )
    if (jitter > value.jitterLimit) {
      this.reason = "Hold your gaze steady"
      return false
    }
    const first = samples[0]?.observation.pose
    if (first && observation.pose) {
      const previous = poseVector(first)
      const current = poseVector(observation.pose)
      if (
        current.some(
          (position, axis) =>
            Math.abs(position - previous[axis]) > HEAD_STABILITY_LIMITS[axis]
        )
      ) {
        this.reason = "Hold your head steady"
        return false
      }
    }
    return true
  }
}
