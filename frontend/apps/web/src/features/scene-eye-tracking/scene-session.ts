import {
  DEFAULT_CAMERA_TRANSFORM,
  normalizeCameraTransform,
} from "../eye-tracking/camera-transform"
import type { Point } from "../eye-tracking/eye-tracking.types"
import {
  BINOCULAR_CALIBRATION_TARGETS,
  FIVE_POINT_CALIBRATION_TARGETS,
  collectPair,
  createCollector,
  eyeEvidenceIssue,
  fingertipReferenceDistance,
  inspectReferenceObservation,
  inspectSceneCalibration,
  lockCalibrationPoint,
  mapSceneGaze,
  projectBinocularSceneGeometry,
  MAX_EYE_MOVEMENT_RAD,
  MAX_FRAME_AGE_MS,
  MAX_HAND_GAP_MS,
  MAX_HAND_RECOVERY_MS,
  MAX_PAIR_SKEW_MS,
  MIN_EYE_CONFIDENCE,
  pairedEyeMovement,
  repeatCollectedPoint,
  sceneRegion,
  validateSceneCalibration,
} from "./calibration"
import type { SceneProfileCalibration } from "./calibration-profiles.types"
import { projectMeasuredGaze } from "./rig-wearer"
import type { MeasuredGazeModel, RigWearerValidation } from "./rig-wearer.types"
import { fitOnePointCalibration } from "./one-point-calibration"
import type {
  SceneCaptureOptions,
  SceneSessionOptions,
  SceneSessionSnapshot,
} from "./scene-session.types"
import type {
  CalibrationMethod,
  CalibrationHold,
  CalibrationPair,
  CameraOrientation,
  Collector,
  EyeObservation,
  GazeMeasurement,
  HandObservation,
  ReferenceObservation,
  SceneCalibration,
  SceneObservation,
} from "./scene.types"
export type { SceneSessionSnapshot } from "./scene-session.types"
export function hasCurrentAccuracyCheck(state: SceneSessionSnapshot) {
  return (
    !!state.validation?.passed &&
    state.offset.every(
      (value, index) => value === (state.validation?.offset?.[index] ?? 0)
    )
  )
}
export function canUseSceneCalibration(state: SceneSessionSnapshot) {
  return (
    (!!state.calibration || !!state.measuredWearer) &&
    (hasCurrentAccuracyCheck(state) ||
      state.method === "one-point" ||
      !!state.reusedCalibration)
  )
}
export class SceneSession {
  private horizontalFov: number | undefined
  setHorizontalFov(value: number | undefined) {
    if (value === this.horizontalFov) {
      return
    }
    this.horizontalFov = value
    if (this.snapshot.calibration?.geometry) {
      this.invalidate("Scene camera field of view changed. Calibrate again.")
      return
    }
    const validation = this.snapshot.validation
    if (validation?.angularRmsDegrees !== undefined) {
      this.update({
        validation: {
          ...validation,
          angularRmsDegrees: undefined,
          maxAngularDegrees: undefined,
        },
        notice:
          "Camera field of view changed. Check accuracy again for updated angles.",
      })
    }
  }
  private snapshot: SceneSessionSnapshot = {
    method: "hand",
    calibration: null,
    validation: null,
    capture: null,
    collection: null,
    notice: "",
    delayMs: 0,
    offset: [0, 0],
    measurement: null,
    trace: [],
    fitFailure: null,
  }
  private eyes: EyeObservation[] = []
  private collector: Collector | null = null
  private listeners = new Set<() => void>()
  private lastHandId = -1
  private lastMeasuredEyeId = -1
  private lastMeasuredEyeTimes: EyeObservation["measuredEyeTimes"]
  private continuityAfter = -Infinity
  private lastGoodEyeTimestamp = -Infinity
  private pendingHands: ReferenceObservation[] = []
  private scenes: SceneObservation[] = []
  private captureBaseline: SceneSessionSnapshot | null = null
  private previousMapping: SceneCalibration | null = null
  private nearHolds: CalibrationHold[] = []
  private depthSweepPairs: CalibrationPair[] = []
  private validDepthSweepPairs: CalibrationPair[] | null = null
  private depthSweepDone = false
  private eyeMovementSince: number | null = null
  private orientation: CameraOrientation = {
    eye: DEFAULT_CAMERA_TRANSFORM,
    scene: DEFAULT_CAMERA_TRANSFORM,
  }
  constructor(
    method: CalibrationMethod = "hand",
    private readonly eyeLossRecoveryMs = 0,
    private readonly options: SceneSessionOptions = {}
  ) {
    this.snapshot.method = method
  }
  getSnapshot = () => this.snapshot
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  private update(next: Partial<SceneSessionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next }
    this.listeners.forEach((fn) => fn())
  }
  private canRecoverEyeAt(timestamp: number) {
    const limit = this.collector?.armed
      ? this.eyeLossRecoveryMs
      : Math.min(this.eyeLossRecoveryMs, MAX_HAND_GAP_MS)
    return (
      !!this.collector &&
      limit > 0 &&
      timestamp - this.lastGoodEyeTimestamp <= limit
    )
  }
  addEye(eye: EyeObservation, now = eye.timestamp) {
    if (this.eyes.at(-1)?.id === eye.id) {
      return
    }
    if (this.snapshot.measuredWearer) {
      const previous = this.lastMeasuredEyeTimes
      const times = eye.measuredEyeTimes
      if (
        !eye.valid ||
        !times ||
        !times.every(Number.isFinite) ||
        !eye.measuredRays ||
        !Number.isFinite(eye.confidence) ||
        eye.confidence < MIN_EYE_CONFIDENCE
      ) {
        // A slow scene camera must not retrieve a pre-loss pair after reacquisition.
        this.eyes.length = 0
      } else if (previous && times.some((t, i) => t <= previous[i])) {
        // A new sequence number cannot make either exposure new, even after loss.
        return
      } else {
        this.lastMeasuredEyeTimes = times
      }
    }
    this.eyes.push(eye)
    this.eyes = this.eyes
      .filter((value) => eye.timestamp - value.timestamp <= 3000)
      .slice(-180)
    const issue =
      eyeEvidenceIssue(eye) ??
      (this.snapshot.binocular && !eye.secondEye
        ? { hint: "Waiting for readings from both eyes.", canPause: true }
        : null)
    if (!issue) {
      this.lastGoodEyeTimestamp = Math.max(
        this.lastGoodEyeTimestamp,
        eye.timestamp
      )
    }
    const anchor = this.collector?.anchor
    const moved =
      !!anchor &&
      !issue &&
      !!eye.feature &&
      pairedEyeMovement(
        { feature: eye.feature, secondEye: eye.secondEye },
        anchor
      ) > MAX_EYE_MOVEMENT_RAD
    if (!moved) {
      this.eyeMovementSince = null
    }
    if (
      this.collector &&
      issue?.canPause &&
      eye.timestamp - this.lastGoodEyeTimestamp <= MAX_HAND_GAP_MS
    ) {
      this.update({
        collection: collectPair(
          this.collector,
          null,
          eye.timestamp + this.snapshot.delayMs,
          issue.hint,
          MAX_HAND_RECOVERY_MS
        ),
      })
    } else if (this.collector && issue) {
      const recovering = this.canRecoverEyeAt(eye.timestamp)
      this.continuityAfter = Math.max(this.continuityAfter, eye.timestamp)
      if (!recovering) {
        this.pendingHands = []
      }
      this.update({
        collection: collectPair(
          this.collector,
          null,
          recovering ? eye.timestamp + this.snapshot.delayMs : undefined,
          issue.hint,
          this.eyeLossRecoveryMs
        ),
      })
    } else if (this.collector && moved) {
      this.eyeMovementSince ??= eye.timestamp
      const sustained = eye.timestamp - this.eyeMovementSince >= 200
      if (sustained) {
        this.continuityAfter = Math.max(this.continuityAfter, eye.timestamp)
        this.pendingHands = []
      }
      this.update({
        collection: collectPair(
          this.collector,
          null,
          sustained ? undefined : eye.timestamp + this.snapshot.delayMs,
          "Gaze readings shifted. Hold steady…",
          MAX_HAND_RECOVERY_MS
        ),
      })
    }
    this.drainHands(now)
  }
  invalidate(
    reason = "Camera or eye setup changed. Load a saved profile or calibrate."
  ) {
    const hadMapping =
      !!this.snapshot.calibration ||
      !!this.snapshot.measuredWearer ||
      !!this.snapshot.capture
    this.collector = null
    this.nearHolds = []
    this.depthSweepPairs = []
    this.validDepthSweepPairs = null
    this.depthSweepDone = false
    this.eyes = []
    this.lastHandId = -1
    this.lastMeasuredEyeId = -1
    this.lastMeasuredEyeTimes = undefined
    this.continuityAfter = -Infinity
    this.lastGoodEyeTimestamp = -Infinity
    this.pendingHands = []
    this.scenes = []
    this.previousMapping = null
    this.captureBaseline = null
    this.eyeMovementSince = null
    this.update({
      measuredWearer: null,
      calibration: null,
      validation: null,
      capture: null,
      distancePass: null,
      depthSweep: null,
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      fixedDistance: false,
      collection: null,
      measurement: null,
      trace: [],
      notice: hadMapping ? reason : "",
      fitFailure: null,
      failedCandidate: null,
      offset: [0, 0],
      reusedCalibration: false,
    })
  }
  acceptMeasuredWearer(
    model: MeasuredGazeModel,
    validation: RigWearerValidation
  ) {
    if (!this.snapshot.binocular || !validation.passed) {
      return
    }
    this.invalidate("")
    this.update({
      measuredWearer: model,
      validation,
      delayMs: 0,
      notice: "Second fixation checked.",
    })
  }
  resumeMeasuredWearer(model: MeasuredGazeModel) {
    if (!this.snapshot.binocular) {
      return
    }
    this.invalidate("")
    this.update({ measuredWearer: model, reusedCalibration: true, delayMs: 0 })
  }
  restoreCalibration(profile: SceneProfileCalibration) {
    if (
      this.snapshot.capture ||
      !!profile.calibration.binocular !== !!this.snapshot.binocular
    ) {
      return
    }
    this.invalidate("")
    this.horizontalFov =
      profile.setup?.rig?.horizontalFov ??
      profile.calibration.geometry?.horizontalFov
    this.update({
      calibration: structuredClone(profile.calibration),
      fixedDistance:
        profile.calibration.holds.length ===
          FIVE_POINT_CALIBRATION_TARGETS.length &&
        (profile.method === "marker" || !!profile.calibration.binocular),
      method: profile.method,
      offset: [...profile.offset],
      delayMs: profile.delayMs,
      // Older profiles could only be saved after passing the reuse gate.
      // An unchecked saved mapping must remain a preview after reload.
      reusedCalibration: profile.unverified !== true,
      notice: "",
    })
  }
  setBinocular(binocular: boolean) {
    if (binocular === !!this.snapshot.binocular) {
      return
    }
    this.invalidate()
    this.update({ binocular })
  }
  setMethod(method: CalibrationMethod) {
    if (
      !["hand", "marker", "one-point"].includes(method) ||
      method === this.snapshot.method
    ) {
      return
    }
    const calibration = this.snapshot.calibration
    const previous =
      method === "one-point" && calibration?.onePoint?.basis !== "projection"
        ? calibration
        : null
    this.invalidate("Calibration method changed.")
    this.previousMapping = previous
    this.update({ method })
  }
  setCameraOrientation(orientation: CameraOrientation) {
    const next = {
      eye: normalizeCameraTransform(orientation.eye),
      ...(orientation.secondEye
        ? { secondEye: normalizeCameraTransform(orientation.secondEye) }
        : {}),
      scene: normalizeCameraTransform(orientation.scene),
    }
    if (JSON.stringify(next) === JSON.stringify(this.orientation)) {
      return
    }
    this.orientation = next
    this.invalidate()
  }
  setOnePointGain(gain: Point) {
    const calibration = this.snapshot.calibration
    if (
      !calibration?.onePoint ||
      calibration.onePoint.basis !== "projection" ||
      this.snapshot.capture
    ) {
      return
    }
    const fitted = fitOnePointCalibration(
      calibration.holds[0],
      null,
      gain,
      calibration.onePoint.orientation ?? this.orientation
    )
    if (!fitted) {
      return
    }
    this.update({
      calibration: fitted.calibration,
      validation: null,
      measurement: null,
      trace: [],
      notice: "",
    })
  }
  setDelay(delayMs: number) {
    if (
      !Number.isFinite(delayMs) ||
      Math.abs(delayMs) > 500 ||
      delayMs === this.snapshot.delayMs
    ) {
      return
    }
    this.invalidate("Camera delay changed. Calibrate again.")
    this.update({ delayMs })
  }
  setOffset(offset: Point) {
    if (
      !this.snapshot.calibration ||
      this.snapshot.capture ||
      offset.some((v) => !Number.isFinite(v) || Math.abs(v) > 1) ||
      offset.every((v, i) => v === this.snapshot.offset[i])
    ) {
      return
    }
    this.update({
      offset: [...offset],
      reusedCalibration:
        !!this.snapshot.reusedCalibration || !!this.snapshot.validation?.passed,
      measurement: null,
      trace: [],
      notice: "",
    })
  }
  retryValidationPoint() {
    const index = this.snapshot.validation?.retryIndex
    const holds = this.snapshot.collection?.holds
    if (
      this.snapshot.capture ||
      !this.snapshot.calibration ||
      index == null ||
      !holds?.[index] ||
      this.snapshot.offset.some(
        (value, i) => value !== (this.snapshot.validation?.offset?.[i] ?? 0)
      )
    ) {
      return
    }
    this.collector = createCollector("validation")
    this.configureCollector("validation")
    this.collector.holds = [...holds]
    repeatCollectedPoint(this.collector, index)
    this.lastHandId = -1
    this.pendingHands = []
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity
    this.update({
      capture: "validation",
      validation: null,
      collection: collectPair(this.collector, null),
      notice: `Repeat point ${index + 1}. Four checks kept.`,
    })
  }
  previewFailedCandidate() {
    const candidate = this.snapshot.failedCandidate
    if (this.snapshot.capture || !candidate) {
      return
    }
    this.lastMeasuredEyeId = -1
    this.update({
      ...candidate,
      reusedCalibration: false,
      measurement: null,
      trace: [],
      failedCandidate: null,
      notice: "Replacement preview · accuracy not verified.",
    })
  }
  private restoredMapping(
    baseline: SceneSessionSnapshot
  ): Partial<SceneSessionSnapshot> {
    this.lastMeasuredEyeId = -1
    return {
      calibration: baseline.calibration,
      validation: baseline.validation,
      offset: baseline.offset,
      reusedCalibration: baseline.reusedCalibration,
      fixedDistance: baseline.fixedDistance,
      measurement: null,
      trace: [],
    }
  }
  previewCalibrationCandidate() {
    const candidate = this.snapshot.fitFailure?.previewCalibration
    if (this.snapshot.capture || !candidate) {
      return
    }
    this.captureBaseline = null
    this.update({
      calibration: { ...candidate, method: this.snapshot.method },
      validation: null,
      offset: [0, 0],
      reusedCalibration: false,
      measurement: null,
      trace: [],
      notice: "Mapping preview · accuracy not measured.",
    })
  }
  retryCalibrationPoint() {
    const failure = this.snapshot.fitFailure
    if (this.snapshot.capture || !failure || failure.retryIndex == null) {
      return
    }
    if (!this.captureBaseline && this.snapshot.calibration) {
      this.captureBaseline = this.snapshot
    }
    this.collector = createCollector("calibration")
    this.configureCollector("calibration")
    this.collector.holds = [...failure.holds]
    repeatCollectedPoint(this.collector, failure.retryIndex)
    this.depthSweepPairs = [...(failure.sweep ?? [])]
    this.lastHandId = -1
    this.pendingHands = []
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity
    this.update({
      capture: "calibration",
      collection: collectPair(this.collector, null),
      notice: failure.reason,
    })
  }
  startCapture(mode: Collector["mode"], options: SceneCaptureOptions = {}) {
    if (mode === "validation" && !this.snapshot.calibration) {
      return
    }
    if (mode === "calibration" && this.snapshot.method === "one-point") {
      const calibration = this.snapshot.calibration
      if (calibration && calibration.onePoint?.basis !== "projection") {
        this.previousMapping = calibration
      }
    }
    if (!this.captureBaseline && this.snapshot.calibration) {
      this.captureBaseline = this.snapshot
    }
    this.nearHolds = []
    if (mode === "calibration") {
      this.depthSweepPairs = []
      this.validDepthSweepPairs = null
      this.depthSweepDone = false
    }
    const fixedDistance =
      mode === "calibration"
        ? this.snapshot.method === "marker" ||
          (!!options.fixedDistance &&
            !!this.snapshot.binocular &&
            this.snapshot.method === "hand")
        : this.snapshot.fixedDistance
    this.beginCapture(mode, null, fixedDistance)
  }
  continueAtFartherDistance() {
    if (this.snapshot.distancePass === "move-farther") {
      this.beginCapture("calibration", "far")
    }
  }
  continueAtWorkingDistance() {
    if (!this.snapshot.depthSweep || !this.collector) {
      return
    }
    this.depthSweepPairs = []
    this.validDepthSweepPairs = null
    this.depthSweepDone = true
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity
    this.configureCollector("calibration", true)
    this.update({
      fixedDistance: true,
      depthSweep: null,
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      collection: collectPair(this.collector, null),
      notice:
        "Keep your fingertip at the same distance for the remaining points.",
    })
  }
  startDepthSweep() {
    if (this.snapshot.depthSweep !== "ready") {
      return
    }
    this.depthSweepPairs = []
    this.validDepthSweepPairs = null
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity
    this.update({
      depthSweep: "recording",
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      notice: "",
    })
  }
  private depthSweepReady(minimumSpanMs: number) {
    const pairs = this.depthSweepPairs
    const observedMs = pairs.reduce(
      (sum, pair, index) =>
        index
          ? sum +
            Math.min(150, pair.sceneTimestamp - pairs[index - 1].sceneTimestamp)
          : sum,
      0
    )
    if (pairs.length < 12 || observedMs < minimumSpanMs) {
      return false
    }
    // Common rotation (looking at the controls) does not establish depth.
    // Compare short-window disparity medians against their residual noise,
    // so independent pupil jitter cannot qualify as deliberate depth movement.
    const median = (values: number[]) => {
      values.sort((a, b) => a - b)
      const middle = Math.floor(values.length / 2)
      return (values[middle] + values[Math.ceil(values.length / 2) - 1]) / 2
    }
    const evidence = [0, 1].map((axis) => {
      const values = pairs.map(
        (pair) => pair.feature[axis] - pair.secondEye![axis]
      )
      const centers: number[] = []
      const residuals: number[] = []
      for (let i = 0; i + 6 <= values.length; i += 6) {
        const window = values.slice(i, i + 6)
        const center = median([...window])
        // Time gaps between accepted pairs are normal with independent cameras.
        const span = pairs[i + 4].eyeTimestamp - pairs[i + 1].eyeTimestamp
        const centerTime =
          (pairs[i + 2].eyeTimestamp + pairs[i + 3].eyeTimestamp) / 2
        const slope =
          span > 0
            ? (median(window.slice(3)) - median(window.slice(0, 3))) / span
            : 0
        centers.push(center)
        residuals.push(
          ...window.map((value, index) =>
            Math.abs(
              value -
                center -
                slope * (pairs[i + index].eyeTimestamp - centerTime)
            )
          )
        )
      }
      residuals.sort((a, b) => a - b)
      return {
        spread: Math.max(...centers) - Math.min(...centers),
        noise: residuals[Math.floor(residuals.length * 0.9)],
      }
    })
    return (
      Math.hypot(...evidence.map((axis) => axis.spread)) >=
      Math.max(0.006, 6 * Math.hypot(...evidence.map((axis) => axis.noise)))
    )
  }
  finishDepthSweep() {
    if (this.snapshot.depthSweep !== "recording") {
      return
    }
    const pairs = this.validDepthSweepPairs
    if (pairs) {
      this.saveDepthSweep(pairs, this.snapshot.depthSweepSamples ?? 0)
      return
    }
    if (!this.snapshot.depthSweepFinishRequested) {
      this.update({ depthSweepFinishRequested: true })
    }
  }
  private saveDepthSweep(pairs: CalibrationPair[], sampleCount: number) {
    // Limit the sweep's influence relative to the nine stationary points.
    this.depthSweepPairs = Array.from(
      { length: 6 },
      (_, i) => pairs[Math.round((i * (pairs.length - 1)) / 5)]
    )
    this.depthSweepDone = true
    this.validDepthSweepPairs = null
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity
    this.update({
      depthSweep: null,
      depthSweepSamples: sampleCount,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      notice: "Depth movement saved. Continue the nine points.",
    })
  }
  private beginCapture(
    mode: Collector["mode"],
    distancePass: SceneSessionSnapshot["distancePass"],
    fixedDistance = false
  ) {
    this.collector = createCollector(mode)
    this.configureCollector(mode, fixedDistance)
    this.lastHandId = -1
    this.pendingHands = []
    this.continuityAfter =
      distancePass === "far"
        ? (this.eyes.at(-1)?.timestamp ?? -Infinity)
        : -Infinity
    this.update({
      capture: mode,
      distancePass,
      fixedDistance,
      collection: collectPair(this.collector, null),
      notice: "",
      fitFailure: null,
    })
  }
  private configureCollector(
    mode: Collector["mode"],
    fixedDistance = this.snapshot.fixedDistance
  ) {
    if (!this.collector) {
      return
    }
    this.collector.automatic =
      this.snapshot.method === "marker" ||
      !!(fixedDistance && mode === "calibration")
    this.collector.binocular = this.snapshot.binocular
    this.collector.regionTarget =
      this.snapshot.method === "hand" &&
      !!this.snapshot.binocular &&
      !fixedDistance
    this.collector.allowEarlyLock =
      this.collector.regionTarget && this.options.allowEarlyHandLock
    if (mode === "calibration" && (fixedDistance || this.snapshot.binocular)) {
      this.collector.targets = fixedDistance
        ? FIVE_POINT_CALIBRATION_TARGETS
        : BINOCULAR_CALIBRATION_TARGETS
    }
    if (mode === "calibration" && this.snapshot.method === "one-point") {
      this.collector.targets = [[0.5, 0.5]]
      this.collector.freeTarget = true
    }
  }
  lockPoint() {
    if (
      !this.collector ||
      this.snapshot.depthSweep ||
      (!this.snapshot.collection?.canLock && !this.collector.freeTarget)
    ) {
      return
    }
    this.armPoint(this.collector)
  }
  retryCurrentPoint() {
    if (this.collector?.armed && !this.snapshot.depthSweep) {
      this.armPoint(this.collector)
    }
  }
  private armPoint(collector: Collector) {
    // Start with evidence received after the user's confirmation, including
    // when a network stream has queued delayed frames.
    this.pendingHands = []
    this.eyeMovementSince = null
    this.continuityAfter = Math.max(
      this.lastGoodEyeTimestamp,
      this.eyes.at(-1)?.timestamp ?? -Infinity
    )
    lockCalibrationPoint(collector)
    this.update({
      collection: {
        ...(this.snapshot.collection ?? collectPair(collector, null)),
        armed: true,
        canLock: false,
        progress: 0,
        status: "settling",
        samples: 0,
        hint: "Hold steady.",
      },
    })
  }
  cancelCapture() {
    const baseline = this.captureBaseline
    this.captureBaseline = null
    this.collector = null
    this.nearHolds = []
    this.depthSweepPairs = []
    this.validDepthSweepPairs = null
    this.depthSweepDone = false
    this.pendingHands = []
    this.update({
      capture: null,
      depthSweep: null,
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      distancePass: null,
      collection: null,
      ...(baseline ? this.restoredMapping(baseline) : {}),
      notice: this.snapshot.fitFailure?.reason ?? "Collection cancelled.",
    })
  }
  observeHand(hand: HandObservation, now: number) {
    if (this.snapshot.method === "marker") {
      return
    }
    const joints = hand.landmarks.length === 1 ? hand.landmarks[0] : null
    const tip = joints?.[8]
    const usable =
      joints?.length === 21 &&
      tip &&
      joints.every((p) => [p.x, p.y, p.z].every(Number.isFinite))
    let reason = hand.reason
    if (!usable && !reason) {
      reason =
        hand.landmarks.length > 1
          ? "Show only one hand."
          : "Paused · reacquiring hand."
    }
    this.observeReference(
      {
        scene: hand.scene,
        position: usable ? [tip.x, tip.y] : null,
        kind: "hand",
        reason,
      },
      now
    )
  }
  observeReference(reference: ReferenceObservation, now: number) {
    if (
      !this.collector ||
      this.lastHandId === reference.scene.id ||
      reference.kind !== (this.snapshot.method === "marker" ? "marker" : "hand")
    ) {
      return
    }
    this.lastHandId = reference.scene.id
    if (!reference.position) {
      this.pendingHands = []
      this.update({
        collection: collectPair(
          this.collector,
          null,
          reference.scene.timestamp,
          reference.reason ?? "Paused · reacquiring target.",
          MAX_HAND_RECOVERY_MS,
          this.eyeLossRecoveryMs > 0 ? reference.scene.timestamp : undefined
        ),
      })
      return
    }
    this.pendingHands.push(reference)
    this.pendingHands = this.pendingHands.slice(-90)
    this.drainHands(now)
  }
  private drainHands(now: number) {
    while (this.collector && this.pendingHands.length) {
      const hand = this.pendingHands[0]
      const targetTime = hand.scene.timestamp - this.snapshot.delayMs
      const maxAge = MAX_FRAME_AGE_MS + Math.max(0, -this.snapshot.delayMs)
      // Wait while this reference is fresh. Delivery latency is separate from
      // the allowed capture-time skew, which collectHand still checks.
      const waitForEye =
        this.snapshot.delayMs < 0 ||
        (this.snapshot.binocular &&
          this.eyeLossRecoveryMs > 0 &&
          (this.collector.armed ||
            this.snapshot.depthSweep === "recording" ||
            now - targetTime < MAX_PAIR_SKEW_MS))
      if (
        now - hand.scene.timestamp <= maxAge &&
        waitForEye &&
        (this.eyes.at(-1)?.timestamp ?? -Infinity) < targetTime
      ) {
        return
      }
      this.pendingHands.shift()
      this.collectHand(hand, now)
    }
    if (!this.collector) {
      this.pendingHands = []
    }
  }
  private collectHand(hand: ReferenceObservation, now: number) {
    if (!this.collector) {
      return
    }
    const result = inspectReferenceObservation(
      this.eyes,
      hand,
      this.snapshot.delayMs,
      now
    )
    let pair = result.pair
    if (
      pair &&
      (pair.eyeTimestamp <= this.continuityAfter ||
        (this.snapshot.binocular && !pair.secondEye))
    ) {
      pair = null
    }
    if (this.snapshot.depthSweep) {
      if (
        this.snapshot.depthSweep === "recording" &&
        pair?.secondEye &&
        Math.abs(
          pair.sceneTimestamp - this.snapshot.delayMs - pair.eyeTimestamp
        ) <= 35
      ) {
        const previous = this.depthSweepPairs.at(-1)
        if (
          !previous ||
          (pair.eyeId > previous.eyeId &&
            pair.sceneId > previous.sceneId &&
            pair.sceneTimestamp - previous.sceneTimestamp >= 70)
        ) {
          this.depthSweepPairs.push(pair)
          // Judge the current sweep, so earlier jitter cannot poison recovery.
          if (this.depthSweepPairs.length > 36) {
            this.depthSweepPairs.shift()
          }
          if (this.depthSweepReady(800)) {
            this.validDepthSweepPairs = [...this.depthSweepPairs]
          }
          const sampleCount = (this.snapshot.depthSweepSamples ?? 0) + 1
          if (
            this.validDepthSweepPairs &&
            this.snapshot.depthSweepFinishRequested
          ) {
            this.saveDepthSweep(this.validDepthSweepPairs, sampleCount)
            return
          }
          this.update({
            depthSweepSamples: sampleCount,
            depthSweepReady: this.validDepthSweepPairs !== null,
            ...(this.validDepthSweepPairs && !this.snapshot.depthSweepReady
              ? {
                  notice: "Ready to finish. Press Space or Finish depth sweep.",
                }
              : {}),
          })
        }
      }
      return
    }
    if (
      pair &&
      this.snapshot.method === "marker" &&
      this.snapshot.capture === "calibration" &&
      this.snapshot.fitFailure?.retryIndex == null &&
      !this.collector.armed
    ) {
      const covered = new Set(this.collector.holds.map((hold) => hold.region))
      const region = sceneRegion(pair.target)
      const remaining = FIVE_POINT_CALIBRATION_TARGETS.filter(
        (target) => !covered.has(sceneRegion(target))
      )
      this.collector.targetOverride =
        remaining.find((target) => sceneRegion(target) === region) ??
        remaining[0] ??
        null
    }
    const eyeTime = hand.scene.timestamp - this.snapshot.delayMs
    // The reference may arrive after the eye has recovered. Its capture time
    // still falls inside the gap, so keep the hold and wait for a fresh pair.
    const recoveringEye = !pair && this.canRecoverEyeAt(eyeTime)
    const collection = collectPair(
      this.collector,
      pair,
      recoveringEye ||
        (result.issue?.canPause &&
          eyeTime - this.lastGoodEyeTimestamp <= MAX_HAND_GAP_MS)
        ? hand.scene.timestamp
        : undefined,
      result.issue?.hint,
      recoveringEye ? this.eyeLossRecoveryMs : MAX_HAND_RECOVERY_MS,
      this.eyeLossRecoveryMs > 0 ? hand.scene.timestamp : undefined
    )
    if (!collection.complete) {
      if (
        collection.status === "saved" &&
        collection.holds.length === 1 &&
        this.snapshot.binocular &&
        this.snapshot.method === "hand" &&
        this.snapshot.capture === "calibration" &&
        !this.snapshot.fixedDistance &&
        !this.depthSweepDone
      ) {
        this.update({ collection, depthSweep: "ready", depthSweepSamples: 0 })
      } else {
        this.update({ collection })
      }
      return
    }
    // Publish the last saved hold before fitting can start validation or a retry.
    this.update({ collection })
    if (this.snapshot.distancePass === "near") {
      this.nearHolds = [...collection.holds]
      this.collector = null
      this.pendingHands = []
      this.update({ distancePass: "move-farther" })
      return
    }
    if (this.snapshot.capture === "validation" && this.snapshot.calibration) {
      const validation = validateSceneCalibration(
        this.snapshot.calibration,
        collection.holds,
        this.snapshot.offset,
        this.horizontalFov ?? this.snapshot.calibration.geometry?.horizontalFov
      )
      let notice = "Accuracy could not be measured. Check again."
      if (validation) {
        notice = `${validation.pixelRms.toFixed(1)} px RMS · worst ${validation.maxPixelError.toFixed(1)} px. Not verified.`
        if (validation.passed) {
          notice = `Accuracy checked · ${validation.pixelRms.toFixed(1)} px RMS · worst ${validation.maxPixelError.toFixed(1)} px. Check again at your working distance.`
        }
        if (
          validation.angularRmsDegrees !== undefined &&
          validation.maxAngularDegrees !== undefined
        ) {
          notice += ` Estimated scene-camera angle: ${validation.angularRmsDegrees.toFixed(2)}° RMS · worst ${validation.maxAngularDegrees.toFixed(2)}°.`
        }
      }
      const baseline = this.captureBaseline
      const restoreAccepted =
        !validation?.passed &&
        baseline &&
        baseline.calibration !== this.snapshot.calibration &&
        canUseSceneCalibration(baseline)
      if (restoreAccepted) {
        const failedCandidate = {
          calibration: this.snapshot.calibration,
          validation,
          offset: this.snapshot.offset,
          collection,
        }
        this.update({
          ...this.restoredMapping(baseline),
          failedCandidate,
          capture: null,
          collection: null,
          notice:
            "Replacement accuracy check failed. Previous mapping restored.",
        })
      } else {
        this.update({
          validation,
          reusedCalibration: false,
          capture: null,
          collection,
          notice,
        })
      }
      this.captureBaseline = null
    } else {
      if (this.snapshot.method === "one-point") {
        const fitted = fitOnePointCalibration(
          collection.holds[0],
          this.previousMapping,
          undefined,
          this.orientation
        )
        this.update({
          calibration: fitted?.calibration ?? this.snapshot.calibration,
          offset: fitted?.offset ?? this.snapshot.offset,
          validation: fitted ? null : this.snapshot.validation,
          ...(fitted
            ? { reusedCalibration: false, measurement: null, trace: [] }
            : {}),
          capture: null,
          collection,
          notice: fitted
            ? "One-point estimate · accuracy not measured."
            : "Unable to estimate this point.",
        })
        this.collector = null
        this.captureBaseline = null
        return
      }
      const holds = [...this.nearHolds, ...collection.holds]
      const retryIndex = this.snapshot.fitFailure?.retryIndex
      if (retryIndex != null && holds.length) {
        // Keep the original order for the center reference and distance guidance.
        holds.splice(retryIndex, 0, holds.pop()!)
      }
      this.nearHolds = []
      const { fixedDistance } = this.snapshot
      const result = inspectSceneCalibration(
        holds,
        this.depthSweepPairs,
        undefined,
        this.horizontalFov,
        {
          fixedDistance,
          reflections: {
            first:
              this.orientation.eye.mirrorX !== this.orientation.eye.mirrorY,
            second:
              !!this.orientation.secondEye?.mirrorX !==
              !!this.orientation.secondEye?.mirrorY,
            scene:
              this.orientation.scene.mirrorX !== this.orientation.scene.mirrorY,
          },
        }
      )
      const { calibration } = result
      const firstHold = holds.find(
        (hold) => hold.region === sceneRegion(BINOCULAR_CALIBRATION_TARGETS[0])
      )
      if (
        calibration?.geometry &&
        this.snapshot.method === "hand" &&
        firstHold
      ) {
        const reference = fingertipReferenceDistance(
          calibration.geometry,
          firstHold
        )
        if (reference !== null) {
          calibration.geometry.referenceDistance = reference
        }
      }
      this.update({
        calibration: calibration
          ? { ...calibration, method: this.snapshot.method }
          : this.snapshot.calibration,
        validation: calibration ? null : this.snapshot.validation,
        offset: calibration ? [0, 0] : this.snapshot.offset,
        ...(calibration
          ? { reusedCalibration: false, measurement: null, trace: [] }
          : {}),
        capture: null,
        distancePass: null,
        collection,
        notice:
          calibration && fixedDistance
            ? "Five points saved. Unverified preview. Check accuracy at this distance."
            : result.reason,
        fitFailure: calibration
          ? null
          : { ...result, holds, sweep: [...this.depthSweepPairs] },
      })
      if (calibration && !fixedDistance) {
        this.startCapture("validation")
        let notice = "Check five fresh points."
        if (this.snapshot.binocular && !calibration.geometry) {
          notice =
            "Using the 2D mapping. Check five fresh points at your working distance."
        }
        this.update({ notice })
        return
      }
    }
    this.collector = null
    this.captureBaseline = null
  }
  measure(latestScene: SceneObservation | null, now: number) {
    if (latestScene && this.scenes.at(-1)?.id !== latestScene.id) {
      this.scenes.push(latestScene)
      this.scenes = this.scenes
        .filter((s) => now - s.timestamp <= 3000)
        .slice(-180)
    }
    const calibration = this.snapshot.calibration
    const measured = this.snapshot.measuredWearer
    if (!calibration && !measured) {
      return
    }
    const newestEye = this.eyes.at(-1)
    let scene = latestScene
    if (this.snapshot.delayMs < 0 && newestEye) {
      const sceneTime = newestEye.timestamp + this.snapshot.delayMs
      scene = this.scenes.reduce<SceneObservation | null>(
        (best, value) =>
          !best ||
          Math.abs(value.timestamp - sceneTime) <
            Math.abs(best.timestamp - sceneTime)
            ? value
            : best,
        null
      )
    }
    const time = (scene?.timestamp ?? now) - this.snapshot.delayMs
    const skew = (e: EyeObservation) => {
      if (!measured) {
        return Math.abs(e.timestamp - time)
      }
      if (
        !e.measuredEyeTimes ||
        e.measuredEyeTimes.some(
          (t) => !Number.isFinite(t) || t > now || now - t > MAX_FRAME_AGE_MS
        )
      ) {
        return Infinity
      }
      const [left, right] = e.measuredEyeTimes
      return Math.max(time, left, right) - Math.min(time, left, right)
    }
    const eye = this.eyes.reduce<EyeObservation | null>(
      (best, e) => (!best || skew(e) < skew(best) ? e : best),
      null
    )
    let reason = ""
    let position: Point | null = null
    let geometry3D: GazeMeasurement["geometry3D"]
    if (
      !latestScene ||
      now - latestScene.timestamp > MAX_FRAME_AGE_MS ||
      !scene ||
      !Number.isFinite(scene.timestamp) ||
      !Number.isFinite(scene.width) ||
      !Number.isFinite(scene.height) ||
      scene.width <= 0 ||
      scene.height <= 0 ||
      now < scene.timestamp ||
      now - scene.timestamp >
        MAX_FRAME_AGE_MS + Math.max(0, -this.snapshot.delayMs)
    ) {
      reason = "Scene frames stale or unavailable"
    } else if (
      !newestEye?.valid ||
      !eye ||
      !eye.valid ||
      (measured ? !eye.measuredRays : !eye.feature) ||
      (!!calibration?.binocular && !eye.secondEye) ||
      !Number.isFinite(eye.confidence) ||
      !Number.isFinite(eye.timestamp) ||
      now < eye.timestamp ||
      eye.confidence < MIN_EYE_CONFIDENCE ||
      now - eye.timestamp > MAX_FRAME_AGE_MS + Math.abs(this.snapshot.delayMs)
    ) {
      reason =
        measured || calibration?.binocular
          ? "Waiting for fresh readings from both eyes"
          : "Fresh pupil evidence unavailable"
    } else if (!(skew(eye) <= MAX_PAIR_SKEW_MS)) {
      reason = "Camera frames could not be paired"
    } else {
      if (measured && eye.measuredRays) {
        if (
          scene.width !== measured.sceneLens.width ||
          scene.height !== measured.sceneLens.height
        ) {
          reason = "Scene resolution changed. Select a matching measured rig."
        } else {
          const result = projectMeasuredGaze(measured, eye.measuredRays)
          if (result) {
            const { mirrorX, mirrorY } = this.orientation.scene
            position =
              mirrorX !== mirrorY
                ? [
                    (scene.width - 1) / scene.width - result.position[0],
                    result.position[1],
                  ]
                : result.position
            if (result.separation !== null) {
              geometry3D = {
                pointMm: result.point,
                distanceMm: Math.hypot(...result.point),
                vergenceDegrees: result.angleDegrees,
                separationMm: result.separation,
              }
            }
          } else {
            reason = measured.directionOnly
              ? "Eyes disagree or gaze is outside the scene."
              : "The two eye rays do not meet reliably inside the scene."
          }
        }
      } else if (calibration?.geometry && eye.rays) {
        const result = projectBinocularSceneGeometry(
          calibration.geometry,
          eye.rays,
          scene.width,
          scene.height
        )
        position = result?.position ?? null
        if (result) {
          geometry3D = {
            distanceMm: Math.hypot(...result.point),
            vergenceDegrees: result.vergenceDegrees,
            separationMm: result.separation,
            ...(calibration.geometry.referenceDistance
              ? {
                  relativeDistance:
                    result.eyeDistance / calibration.geometry.referenceDistance,
                }
              : {}),
          }
        }
      } else if (calibration && eye.feature) {
        position = mapSceneGaze(
          calibration,
          eye.feature,
          eye.secondEye,
          eye.rays,
          scene.width,
          scene.height
        )
      }
    }
    const mapped = position
    if (position) {
      position = [
        position[0] + this.snapshot.offset[0],
        position[1] + this.snapshot.offset[1],
      ]
    }
    if (!position && !reason) {
      reason = "Invalid gaze feature"
    }
    // Repainting/new scene frames must not refresh already-used pupil evidence.
    if (position && eye?.id === this.lastMeasuredEyeId) {
      return
    }
    if (position && eye) {
      this.lastMeasuredEyeId = eye.id
    }
    const inFrame = !!position && position.every((v) => v >= 0 && v <= 1)
    if (position && !inFrame) {
      reason = "Gaze outside the scene camera view"
    }
    const verified = hasCurrentAccuracyCheck(this.snapshot)
    const estimated =
      !verified &&
      (this.snapshot.method === "one-point" ||
        !!this.snapshot.reusedCalibration)
    const preview = inFrame && !verified && !estimated && !this.snapshot.capture
    if (inFrame && !verified) {
      reason = "Accuracy check required"
      if (this.snapshot.reusedCalibration) {
        reason = "Reused calibration · accuracy not rechecked"
      } else if (estimated) {
        reason = "One-point estimate · accuracy not measured"
      }
    }
    const extrapolated =
      !!calibration &&
      !!mapped &&
      mapped.some(
        (v, i) => v < calibration.bounds.min[i] || v > calibration.bounds.max[i]
      )
    const measurement: GazeMeasurement = {
      timestamp: now,
      eyeId: eye?.id ?? null,
      sceneId: scene?.id ?? null,
      eyeTimestamp: eye?.timestamp ?? null,
      sceneTimestamp: scene?.timestamp ?? null,
      confidence: eye?.confidence ?? 0,
      position,
      pixels:
        position && scene
          ? [position[0] * scene.width, position[1] * scene.height]
          : null,
      valid: inFrame && (verified || estimated) && !this.snapshot.capture,
      estimated,
      preview,
      reason,
      extrapolated,
      ...(geometry3D && inFrame && verified && !this.snapshot.capture
        ? { geometry3D }
        : {}),
    }
    const trace = [...this.snapshot.trace, measurement]
      .filter((m) => now - m.timestamp <= 3000)
      .slice(-120)
    this.update({ measurement, trace })
  }
  checkCaptureFreshness(now: number) {
    this.drainHands(now)
    // A queued, still-fresh hand result is waiting for its eye match. A
    // wall-clock timeout must not invalidate that capture before it arrives.
    const nextTargetTime =
      (this.pendingHands[0]?.scene.timestamp ?? Infinity) -
      this.snapshot.delayMs
    if (
      this.pendingHands.length &&
      nextTargetTime - this.lastGoodEyeTimestamp <= MAX_HAND_GAP_MS
    ) {
      return
    }
    if (this.collector && now - this.lastGoodEyeTimestamp > MAX_HAND_GAP_MS) {
      const recovering = this.canRecoverEyeAt(now)
      if (!recovering) {
        this.continuityAfter = Math.max(
          this.continuityAfter,
          this.lastGoodEyeTimestamp
        )
        this.pendingHands = []
      }
      this.update({
        collection: collectPair(
          this.collector,
          null,
          recovering ? now : undefined,
          recovering
            ? (eyeEvidenceIssue(this.eyes.at(-1))?.hint ??
                "Paused · waiting for fresh pupil readings.")
            : "Eye frames delayed.",
          this.eyeLossRecoveryMs
        ),
      })
      return
    }
    if (
      this.collector &&
      this.collector.lastTimestamp <
        now - (MAX_HAND_GAP_MS + Math.abs(this.snapshot.delayMs))
    ) {
      this.update({
        collection: collectPair(
          this.collector,
          null,
          now,
          eyeEvidenceIssue(this.eyes.at(-1))?.hint ??
            "Paused · waiting for hand frames.",
          MAX_HAND_RECOVERY_MS
        ),
      })
    }
  }
}
