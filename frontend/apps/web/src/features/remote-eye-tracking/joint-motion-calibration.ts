import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import {
  applyWebcamMovingReadout,
  createRemotePoseSupport,
  MAX_SPATIAL_FIT_ERROR,
  predictRemoteGaze,
  projectRemoteMapping,
  remoteFeatureVersion,
  trainRemoteMapping,
  validObservation,
} from "./calibration"
import {
  collectRemoteHeadHold,
  motionGroups,
  remoteMotionBlocks,
} from "./head-motion-calibration"
import { isRemoteCalibration } from "./calibration-profile-adapter"
import { RGB_FEATURE_COUNT } from "./rgb-features"
import { fitIrSphereModel, inferIrSphereTarget } from "./ir-perspective"
import type {
  IrSphereModel,
  IrSphereSample,
  IrSphereCalibrationDiagnostic,
} from "./ir-face-features.types"
import {
  personalizedFeatures,
  personalizedFeatureVersion,
} from "./personalized-features"
import type {
  MotionFitScore,
  MotionFitReadings,
  RemoteMapping,
} from "./joint-motion-calibration.types"
import type {
  CalibrationSample,
  PersonalizedInputKind,
  RemoteCalibration,
  Point,
} from "./remote-eye-tracking.types"

const REGULARIZATION = [0.001, 0.01, 0.1, 1, 10]

function trainWebcamMovingReadout(
  restingGroups: CalibrationSample[][],
  motion: CalibrationSample[]
) {
  const weighted = [
    ...restingGroups.flatMap((group) =>
      group.map((sample) => ({ sample, weight: 0.5 / group.length }))
    ),
    ...motionGroups(motion).flatMap((group) =>
      group.map((sample) => ({ sample, weight: 1 / group.length }))
    ),
  ]
  const columns = Array.from({ length: RGB_FEATURE_COUNT }, (_, axis) => axis)
  const weightSum = weighted.reduce((sum, row) => sum + row.weight, 0)
  const featureMean = columns.map(
    (axis) =>
      weighted.reduce(
        (sum, { sample, weight }) =>
          sum + weight * sample.observation.feature![axis]!,
        0
      ) / weightSum
  )
  const featureScale = columns.map((axis) =>
    Math.max(
      1e-7,
      Math.sqrt(
        weighted.reduce(
          (sum, { sample, weight }) =>
            sum +
            weight *
              (sample.observation.feature![axis]! - featureMean[axis]!) ** 2,
          0
        ) / weightSum
      )
    )
  )
  const rows = weighted.map(({ sample, weight }) => {
    const size = Math.sqrt(weight)
    return [
      size,
      ...sample.observation.feature!.map(
        (value, axis) =>
          (size * (value - featureMean[axis]!)) / featureScale[axis]!
      ),
    ]
  })
  const targets: Point[] = weighted.map(({ sample, weight }) => [
    sample.target[0] * Math.sqrt(weight),
    sample.target[1] * Math.sqrt(weight),
  ])
  // Unit ridge penalty on standardized features. Leave the intercept free.
  for (const axis of columns) {
    const penalty = Array<number>(RGB_FEATURE_COUNT + 1).fill(0)
    penalty[axis + 1] = 1
    rows.push(penalty)
    targets.push([0, 0])
  }
  const coefficients = fitScreenCoordinates(rows, targets)
  return coefficients
    ? {
        featureMean,
        featureScale,
        coefficients,
        ...createRemotePoseSupport(motion),
      }
    : null
}

/** Learn a second readout for observed head motion while keeping the resting mapping. */
export function fitWebcamMovingReadout(
  baseline: RemoteCalibration,
  grid: CalibrationSample[],
  head: CalibrationSample[],
  screenAspect: number
): RemoteCalibration | null {
  if (
    baseline.mode !== "webcam" ||
    baseline.motionFit ||
    baseline.headCorrection
  ) {
    return null
  }
  const hold = collectRemoteHeadHold(baseline, head)
  const usable = (sample: CalibrationSample) =>
    sample.observation.source !== "video" &&
    validObservation(sample.observation, RGB_FEATURE_COUNT) &&
    predictRemoteGaze(baseline, sample.observation) !== null
  if (!hold || hold.samples.some((sample) => !usable(sample))) {
    return null
  }
  const motion = hold.samples
  const locations = motionGroups(motion)
  const resting = motionGroups(grid.filter(usable))
  if (locations.length < 4 || resting.length < 5) {
    return null
  }
  const original = new Map(
    motion.map((sample) => [
      sample,
      predictRemoteGaze(baseline, sample.observation)!,
    ])
  )
  const diagonalSquared = screenAspect ** 2 + 1
  const score = (sample: CalibrationSample, point: Point) =>
    (((sample.target[0] - point[0]) * screenAspect) ** 2 +
      (sample.target[1] - point[1]) ** 2) /
    diagonalSquared
  function assess(folds: CalibrationSample[][]) {
    const before: number[] = []
    const after: number[] = []
    for (const fold of folds) {
      const heldOut = new Set(fold)
      const model = trainWebcamMovingReadout(
        resting,
        motion.filter((sample) => !heldOut.has(sample))
      )
      if (!model) {
        return null
      }
      const uncorrected = mean(
        fold.map((sample) => score(sample, original.get(sample)!))
      )
      const corrected = mean(
        fold.map((sample) =>
          score(
            sample,
            applyWebcamMovingReadout(
              original.get(sample)!,
              sample.observation,
              baseline.poseSamples,
              model
            )
          )
        )
      )
      if (!(Math.sqrt(corrected) <= Math.sqrt(uncorrected) * 1.1 + 0.008)) {
        return null
      }
      before.push(uncorrected)
      after.push(corrected)
    }
    const baselineRms = Math.sqrt(mean(before))
    const motionRms = Math.sqrt(mean(after))
    return motionRms <= baselineRms * 0.88 && baselineRms - motionRms >= 0.003
      ? { baselineRms, motionRms }
      : null
  }
  const acrossLocations = assess(locations)
  if (!acrossLocations || !assess(remoteMotionBlocks(motion))) {
    return null
  }
  const movingReadout = trainWebcamMovingReadout(resting, motion)
  if (!movingReadout) {
    return null
  }
  const model: RemoteCalibration = {
    ...baseline,
    motionFit: {
      version: "joint-motion-v1",
      baselineMotionRms: acrossLocations.baselineRms,
      motionRms: acrossLocations.motionRms,
      spatialRms: baseline.crossValidationError,
      observedAxes: hold.observedAxes,
      sampleCount: motion.length,
      durationMs: hold.durationMs,
      movingReadout,
    },
  }
  return isRemoteCalibration(model) ? model : null
}

function isCenterHold(sample: IrSphereSample): boolean {
  return sample.target[0] === 0.5 && sample.target[1] === 0.5
}

function sphereSamples(samples: CalibrationSample[]): IrSphereSample[] | null {
  const result: IrSphereSample[] = []
  for (const sample of samples) {
    const geometry = sample.observation.binocularGeometry
    if (
      sample.observation.source === "video" ||
      geometry?.version !== "ir-rigid-head-v2" ||
      !geometry.pupils[0] ||
      !geometry.pupils[1]
    ) {
      return null
    }
    result.push({
      target: sample.target,
      frame: geometry.frame,
      pupils: [geometry.pupils[0], geometry.pupils[1]],
    })
  }
  return result
}

function sphereError(model: IrSphereModel, samples: IrSphereSample[]): number {
  let squared = 0
  for (const sample of samples) {
    const prediction = inferIrSphereTarget(model, sample.frame, sample.pupils)
    if (!prediction || prediction.reprojectionError > 1.5) {
      return Infinity
    }
    squared +=
      (prediction.point[0] - sample.target[0]) ** 2 +
      (prediction.point[1] - sample.target[1]) ** 2
  }
  return squared / samples.length
}

/** Only raw head-hold evidence enters fitting. Its known center label is reserved
 * for scoring; otherwise the center target fold would leak its answer. */
function scoreSphereMapping(
  baseline: RemoteCalibration,
  grid: CalibrationSample[],
  motion: CalibrationSample[],
  baselineBlocks: number[],
  observedAxes: number[],
  durationMs: number,
  screenAspect: number,
  report?: (diagnostic: IrSphereCalibrationDiagnostic) => void
): RemoteCalibration | null {
  if (
    baseline.mode !== "ir" ||
    baseline.inputKind !== "binocular-perspective"
  ) {
    return null
  }
  const spatial = sphereSamples(grid)
  const hold = sphereSamples(motion)
  if (!spatial || !hold) {
    report?.({ status: "head-reference-unavailable" })
    return null
  }
  const center = hold.filter(isCenterHold)
  if (!center.length) {
    report?.({ status: "capture-unusable" })
    return null
  }
  const unlabeled = (samples: IrSphereSample[]) =>
    samples.map(({ frame, pupils }) => ({ frame, pupils }))
  let lastDiagnostic: IrSphereCalibrationDiagnostic = {
    status: "unobservable-geometry",
  }
  const fit = (
    grid: IrSphereSample[],
    motion: IrSphereSample[],
    stage: IrSphereCalibrationDiagnostic["stage"]
  ) => {
    const model = fitIrSphereModel(
      grid,
      screenAspect,
      unlabeled(motion),
      (value) => {
        lastDiagnostic = { ...value, stage }
      }
    )
    if (!model) {
      report?.(lastDiagnostic)
    }
    return model
  }
  const keys = [...new Set(spatial.map((s) => s.target.join(",")))]
  const spatialErrors: number[] = []
  for (const key of keys) {
    const model = fit(
      spatial.filter((s) => s.target.join(",") !== key),
      center,
      "spatial-fold"
    )
    if (!model) {
      return null
    }
    const error = sphereError(
      model,
      spatial.filter((s) => s.target.join(",") === key)
    )
    if (Math.sqrt(error) > 0.06) {
      report?.({
        ...lastDiagnostic,
        status: "spatial-validation",
        spatialScreenRms: Number.isFinite(error) ? Math.sqrt(error) : undefined,
      })
      return null
    }
    spatialErrors.push(error)
  }
  const spatialRms = Math.sqrt(mean(spatialErrors))
  if (
    spatialRms > 0.04 ||
    spatialRms > baseline.crossValidationError * 1.05 + 0.002
  ) {
    report?.({
      ...lastDiagnostic,
      status: "spatial-validation",
      spatialScreenRms: spatialRms,
    })
    return null
  }
  const sphereModel = fit(spatial, center, "final-fit")
  if (!sphereModel) {
    return null
  }
  const finalDiagnostic = lastDiagnostic
  const motionErrors: number[] = []
  for (const [block, heldOut] of remoteMotionBlocks(hold).entries()) {
    let model = sphereModel
    let diagnostic = finalDiagnostic
    if (isCenterHold(heldOut[0]!)) {
      const excluded = new Set(heldOut)
      const fitted = fit(
        spatial,
        center.filter((sample) => !excluded.has(sample)),
        "motion-fold"
      )
      if (!fitted) {
        return null
      }
      model = fitted
      diagnostic = lastDiagnostic
    }
    // Peripheral motion never enters the fit and independently tests the final model.
    const error = sphereError(model, heldOut)
    if (
      Math.sqrt(error) > 0.04 ||
      Math.sqrt(error) > Math.sqrt(baselineBlocks[block]!) * 1.05 + 0.002
    ) {
      report?.({
        ...diagnostic,
        stage: "motion-fold",
        status: "motion-validation",
        motionScreenRms: Number.isFinite(error) ? Math.sqrt(error) : undefined,
      })
      return null
    }
    motionErrors.push(error)
  }
  const motionRms = Math.sqrt(mean(motionErrors))
  const baselineMotionRms = Math.sqrt(mean(baselineBlocks))
  if (
    motionRms > baselineMotionRms * 0.75 ||
    baselineMotionRms - motionRms < 0.003
  ) {
    report?.({
      ...finalDiagnostic,
      status: "no-motion-improvement",
      spatialScreenRms: spatialRms,
      motionScreenRms: motionRms,
    })
    return null
  }
  const model: RemoteCalibration = {
    ...baseline,
    sphereModel,
    headCorrection: undefined,
    ...createRemotePoseSupport([...grid, ...motion]),
    crossValidationError: spatialRms,
    motionFit: {
      version: "joint-motion-v1",
      spatialRms,
      motionRms,
      baselineMotionRms,
      observedAxes,
      sampleCount: motion.length,
      durationMs,
    },
  }
  if (!isRemoteCalibration(model)) {
    report?.({ ...finalDiagnostic, status: "invalid-input" })
    return null
  }
  report?.({
    ...finalDiagnostic,
    status: "accepted",
    spatialScreenRms: spatialRms,
    motionScreenRms: motionRms,
  })
  return model
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function meanSquaredError(
  model: RemoteMapping,
  samples: CalibrationSample[]
): number {
  return mean(
    samples.map((sample) => {
      const point = projectRemoteMapping(model, sample.observation.feature!)
      return (
        (point[0] - sample.target[0]) ** 2 + (point[1] - sample.target[1]) ** 2
      )
    })
  )
}

function varianceOfMean(values: number[]): number {
  const average = mean(values)
  const variance =
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
    (values.length - 1)
  return variance / values.length
}

/** A steadier center hold must not be purchased by suppressing actual eye movement. */
function preservesGazeResponse(
  model: RemoteMapping,
  grid: CalibrationSample[]
): boolean {
  const keys = [...new Set(grid.map((sample) => sample.target.join(",")))]
  const groups = keys.map((key) =>
    grid.filter((sample) => sample.target.join(",") === key)
  )
  for (const axis of [0, 1]) {
    const targets = groups.map((group) => group[0]!.target[axis]!)
    const predictions = groups.map((group) =>
      mean(
        group.map(
          (sample) =>
            projectRemoteMapping(model, sample.observation.feature!)[axis]!
        )
      )
    )
    const targetMean = mean(targets)
    const predictionMean = mean(predictions)
    const variance = targets.reduce(
      (sum, target) => sum + (target - targetMean) ** 2,
      0
    )
    const covariance = targets.reduce(
      (sum, target, index) =>
        sum + (target - targetMean) * (predictions[index]! - predictionMean),
      0
    )
    // Gain 1 covers the calibrated screen range; below .9 loses over 10% of it.
    const gain = covariance / variance
    if (variance <= 0 || !Number.isFinite(gain) || gain < 0.9) {
      return false
    }
  }
  return true
}

function transformedReadings(
  samples: CalibrationSample[],
  kind: PersonalizedInputKind | null
): CalibrationSample[] | null {
  if (kind === null) {
    return samples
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
        featureVersion: personalizedFeatureVersion(kind),
      },
    })
  }
  return transformed
}

/** Whole gaze locations and contiguous motion blocks are independent fit checks. */
function scoreMapping(
  readings: MotionFitReadings,
  regularization: number
): MotionFitScore | null {
  const {
    baseline,
    grid,
    motion,
    kind,
    baselineBlocks,
    baselineLocations,
    observedAxes,
    durationMs,
    sourceVersion,
  } = readings
  const targetKeys = [...new Set(grid.map((sample) => sample.target.join(",")))]
  const spatialErrors: number[] = []
  for (const key of targetKeys) {
    // A center fold must exclude the center motion hold as well. Otherwise its
    // known labels leak into the purportedly unseen spatial location.
    const training = [...grid, ...motion].filter(
      (sample) => sample.target.join(",") !== key
    )
    const fitted = trainRemoteMapping(training, regularization)
    if (!fitted) {
      return null
    }
    const heldOut = grid.filter((sample) => sample.target.join(",") === key)
    spatialErrors.push(meanSquaredError(fitted, heldOut))
  }
  const spatialRms = Math.sqrt(mean(spatialErrors))
  if (
    spatialRms > MAX_SPATIAL_FIT_ERROR ||
    spatialRms > baseline.crossValidationError * 1.05 + 0.002 ||
    spatialErrors.some((error) => Math.sqrt(error) > 0.5)
  ) {
    return null
  }
  const motionErrors: number[] = []
  for (const [block, heldOut] of remoteMotionBlocks(motion).entries()) {
    const excluded = new Set(heldOut)
    const fitted = trainRemoteMapping(
      [...grid, ...motion.filter((sample) => !excluded.has(sample))],
      regularization
    )
    if (!fitted) {
      return null
    }
    const error = meanSquaredError(fitted, heldOut)
    if (Math.sqrt(error) > Math.sqrt(baselineBlocks[block]!) * 1.05 + 0.002) {
      return null
    }
    motionErrors.push(error)
  }
  // A whole moving fixation can expose a dot-specific shortcut that time
  // blocks from the same fixation all share. Compare both fits on this task.
  const locationErrors: number[] = []
  if (baselineLocations.size > 1) {
    for (const heldOut of motionGroups(motion)) {
      const key = heldOut[0]!.target.join(",")
      const fitted = trainRemoteMapping(
        [...grid, ...motion.filter((s) => s.target.join(",") !== key)],
        regularization
      )
      if (!fitted) {
        return null
      }
      const error = meanSquaredError(fitted, heldOut)
      if (
        Math.sqrt(error) >
        Math.sqrt(baselineLocations.get(key)!) * 1.05 + 0.002
      ) {
        return null
      }
      locationErrors.push(error)
    }
  }
  const locationLimited =
    locationErrors.length > 0 && mean(locationErrors) > mean(motionErrors)
  const limitingErrors = locationLimited ? locationErrors : motionErrors
  const motionRms = Math.sqrt(mean(limitingErrors))
  const baselineMotionRms = Math.sqrt(mean(baselineBlocks))
  if (
    motionRms > MAX_SPATIAL_FIT_ERROR ||
    motionRms > baselineMotionRms * 0.75 ||
    baselineMotionRms - motionRms < 0.003
  ) {
    return null
  }
  const fitted = trainRemoteMapping([...grid, ...motion], regularization)
  if (!fitted) {
    return null
  }
  if (!preservesGazeResponse(fitted, grid)) {
    return null
  }
  const first = grid[0]!.observation
  const model: RemoteCalibration = {
    ...fitted,
    mode: baseline.mode,
    regularization,
    featureVersion: sourceVersion,
    baseModelVersion: first.baseModelVersion,
    poseKind: first.pose!.kind,
    ...createRemotePoseSupport([...grid, ...motion]),
    targetCount: targetKeys.length,
    // Preserve the spatial sample-count contract; the motion hold has its own count.
    sampleCount: grid.length,
    crossValidationError: spatialRms,
    motionFit: {
      version: "joint-motion-v1",
      spatialRms,
      motionRms,
      baselineMotionRms,
      observedAxes,
      sampleCount: motion.length,
      durationMs,
    },
  }
  if (kind !== null) {
    model.inputKind = kind
    model.representationVersion = personalizedFeatureVersion(kind)
  }
  if (!isRemoteCalibration(model)) {
    return null
  }
  return {
    model,
    // Equal emphasis on gaze coverage and fixed-gaze motion, independent of FPS.
    loss: (mean(spatialErrors) + mean(limitingErrors)) / 2,
    standardError: Math.sqrt(
      (varianceOfMean(spatialErrors) + varianceOfMean(limitingErrors)) / 4
    ),
  }
}

/** Learn the readout itself under motion rather than patching a high-gain frozen map. */
export function fitJointRemoteMotion(
  baseline: RemoteCalibration,
  input: CalibrationSample[],
  head: CalibrationSample[],
  screenAspect?: number,
  report?: (diagnostic: IrSphereCalibrationDiagnostic) => void
): RemoteCalibration | null {
  const reportSphere =
    baseline.mode === "ir" && baseline.inputKind === "binocular-perspective"
      ? report
      : undefined
  const hold = collectRemoteHeadHold(baseline, head)
  if (!hold) {
    reportSphere?.({ status: "capture-unusable" })
    return null
  }
  const grid = input.filter(
    (sample) =>
      validObservation(sample.observation) &&
      sample.observation.source !== "video"
  )
  if (
    grid.length < 27 ||
    grid.length / input.length < 0.8 ||
    new Set(grid.map((sample) => sample.target.join(","))).size < 9 ||
    grid.some(
      (sample) => predictRemoteGaze(baseline, sample.observation) === null
    )
  ) {
    reportSphere?.({ status: "capture-unusable" })
    return null
  }
  const motion = hold.samples
  const squaredErrors = new Map(
    motion.map((sample) => {
      const point = predictRemoteGaze(baseline, sample.observation)!
      return [
        sample,
        (point[0] - sample.target[0]) ** 2 + (point[1] - sample.target[1]) ** 2,
      ] as const
    })
  )
  const baselineError = (group: CalibrationSample[]) =>
    mean(group.map((sample) => squaredErrors.get(sample)!))
  const baselineBlocks = remoteMotionBlocks(motion).map(baselineError)
  const baselineLocations = new Map<string, number>()
  if (baseline.mode === "webcam") {
    for (const group of motionGroups(motion)) {
      baselineLocations.set(group[0]!.target.join(","), baselineError(group))
    }
  }
  if (screenAspect !== undefined) {
    const spherical = scoreSphereMapping(
      baseline,
      grid,
      motion,
      baselineBlocks,
      hold.observedAxes,
      hold.durationMs,
      screenAspect,
      reportSphere
    )
    if (spherical) {
      return spherical
    }
  }
  // A failed retry must not reinterpret a frozen 3D model as a 2D ridge map.
  if (baseline.sphereModel) {
    return null
  }
  let kinds: (PersonalizedInputKind | null)[] = [null]
  if (baseline.inputKind === "binocular-perspective") {
    kinds = ["binocular-perspective"]
  } else if (baseline.poseKind === "face") {
    kinds.push(baseline.mode === "ir" ? "binocular" : "appearance")
    if (baseline.mode === "ir") {
      kinds.push("binocular-camera")
    }
  }
  const candidates: MotionFitScore[] = []
  for (const kind of kinds) {
    const transformedGrid = transformedReadings(grid, kind)
    const transformedMotion = transformedReadings(motion, kind)
    if (!transformedGrid || !transformedMotion) {
      continue
    }
    for (const regularization of REGULARIZATION) {
      const score = scoreMapping(
        {
          baseline,
          grid: transformedGrid,
          motion: transformedMotion,
          kind,
          baselineBlocks,
          baselineLocations,
          observedAxes: hold.observedAxes,
          durationMs: hold.durationMs,
          sourceVersion: remoteFeatureVersion(grid[0]!.observation),
        },
        regularization
      )
      if (score && Number.isFinite(score.loss)) {
        candidates.push(score)
      }
    }
  }
  if (!candidates.length) {
    return null
  }
  const best = candidates.reduce((best, candidate) =>
    candidate.loss < best.loss ? candidate : best
  )
  // One-standard-error rule: prefer a less sensitive ridge fit when the
  // held-out evidence cannot distinguish it from the minimum-error candidate.
  const comparable = candidates.filter(
    (candidate) => candidate.loss <= best.loss + best.standardError
  )
  comparable.sort(
    (left, right) =>
      right.model.regularization - left.model.regularization ||
      left.loss - right.loss
  )
  return comparable[0]!.model
}

export function hasRemoteHeadCompensation(
  model: RemoteCalibration | null | undefined
): boolean {
  return Boolean(
    model?.sphereModel ||
    model?.motionFit ||
    model?.headCorrection ||
    model?.webcamGeometry ||
    model?.webcamDirection
  )
}
