import type {
  AffineCoefficients,
  BinocularFitOptions,
  BinocularMapping,
  BinocularReference,
  BinocularSample,
  MappingFitter,
  MappingPrediction,
  MappingSample,
} from "./calibration-mapping.types"
import { fitScreenCoordinates } from "./calibration-least-squares"
import type { Point } from "./eye-tracking.types"

function binocularFeatures(first: Point, second: Point): number[] {
  return [
    (first[0] + second[0]) / 2,
    (first[1] + second[1]) / 2,
    first[0] - second[0],
    first[1] - second[1],
  ]
}

// Project the gaze slope onto axes facing the center fixation. This removes
// most of the perspective distortion from an oblique eye-camera position.
function centerGaze(feature: Point, reference: Point): Point | null {
  const [x, y] = feature
  const [centerX, centerY] = reference
  const horizontal = Math.hypot(centerX, 1)
  const length = Math.hypot(centerX, centerY, 1)
  const xz = x * centerX + 1
  const forward = (xz + y * centerY) / length
  if (!Number.isFinite(forward) || forward <= 0.05) {
    return null
  }
  return [
    (x - centerX) / (horizontal * forward),
    (horizontal * y - (centerY * xz) / horizontal) / (length * forward),
  ]
}

export function mapBinocularGaze(
  model: BinocularMapping,
  first: Point,
  second?: Point
): Point | null {
  if (!second) {
    return null
  }
  const left = model.reference ? centerGaze(first, model.reference.first) : first
  const right = model.reference ? centerGaze(second, model.reference.second) : second
  const aligned = right && applyAffineMapping(model.secondEyeAlignment, right)
  if (!left || !aligned) {
    return null
  }
  const features = binocularFeatures(left, aligned).map(
    (value, axis) => (value - model.mean[axis]) / model.scale[axis]
  )
  const row = [1, ...features]
  const divisor = model.denominator
    ? 1 +
      model.denominator[0] * features[2] +
      model.denominator[1] * features[3]
    : 1
  if (!Number.isFinite(divisor) || divisor < 0.25) {
    return null
  }
  const result: Point = [0, 1].map(
    (axis) =>
      model.coefficients[axis].reduce(
        (sum, value, i) => sum + value * row[i],
        0
      ) / divisor
  ) as Point
  return result.every(Number.isFinite) ? result : null
}

function solveBinocularMapping(
  samples: BinocularSample[],
  secondEyeAlignment: AffineCoefficients,
  mode: "fixed-distance" | "affine" | "projective"
): BinocularMapping | null {
  const features = samples.map(({ feature, secondEye }) => {
    const aligned = applyAffineMapping(secondEyeAlignment, secondEye!)
    return aligned && binocularFeatures(feature, aligned)
  })
  if (!features.every((feature) => feature !== null)) {
    return null
  }
  const mean = features[0].map(
    (_, axis) =>
      features.reduce((sum, row) => sum + row[axis], 0) / features.length
  )
  const scale = mean.map((center, axis) =>
    Math.max(
      0.03,
      Math.sqrt(
        features.reduce((sum, row) => sum + (row[axis] - center) ** 2, 0) /
          features.length
      )
    )
  )
  const rows = features.map((feature) => [
    1,
    ...feature.map((value, axis) => (value - mean[axis]) / scale[axis]),
  ])
  const targets = samples.map(({ target }) => target)
  if (mode === "fixed-distance") {
    // Five positions constrain a 2D affine fit. Leave disparity out of it.
    const fit = fitScreenCoordinates(
      rows.map((row) => row.slice(0, 3)),
      targets
    )
    if (!fit) {
      return null
    }
    return {
      coefficients: [[...fit[0], 0, 0], [...fit[1], 0, 0]],
      mean,
      scale,
      secondEyeAlignment,
    }
  }
  // Ridge rows suppress unconstrained terms when disparity barely changes.
  // The intercept stays unpenalized.
  const penalty = Math.sqrt(samples.length) * 0.005
  if (mode === "affine") {
    for (const index of [1, 2, 3, 4]) {
      rows.push(
        Array.from({ length: 5 }, (_, axis) => (axis === index ? penalty : 0))
      )
      targets.push([0, 0])
    }
    const coefficients = fitScreenCoordinates(rows, targets)
    return coefficients && { coefficients, mean, scale, secondEyeAlignment }
  }
  // With approximately aligned eyes, the difference of their slopes tracks
  // inverse distance. Translation gives a disparity term in the numerator.
  // Perspective projection also gives a shared disparity-dependent divisor.
  const equations: number[][] = []
  const values: Point[] = []
  for (const [i, row] of rows.entries()) {
    for (const axis of [0, 1]) {
      const target = targets[i][axis]
      equations.push([
        ...(axis === 0 ? row : [0, 0, 0, 0, 0]),
        ...(axis === 1 ? row : [0, 0, 0, 0, 0]),
        -target * row[3],
        -target * row[4],
      ])
      values.push([target, 0])
    }
  }
  for (const index of [1, 2, 3, 4, 6, 7, 8, 9, 10, 11]) {
    equations.push(
      Array.from({ length: 12 }, (_, axis) => (axis === index ? penalty : 0))
    )
    values.push([0, 0])
  }
  const solution = fitScreenCoordinates(equations, values)?.[0]
  if (!solution) {
    return null
  }
  return {
    mean,
    scale,
    secondEyeAlignment,
    coefficients: [solution.slice(0, 5), solution.slice(5, 10)],
    denominator: [solution[10], solution[11]],
  }
}

/** Compare whole withheld locations, including both of their distance holds. */
export function fitBinocularMapping(
  samples: BinocularSample[],
  groups: string[],
  {
    fixedDistance = false,
    requireDepthVariation = false,
    extraSamples = [],
    centerGroup = "",
  }: BinocularFitOptions = {}
) {
  const gridSize = fixedDistance ? 5 : 9
  const locations = [...new Set(groups)]
  if (
    samples.length !== groups.length ||
    locations.length !== gridSize ||
    (samples.length !== gridSize &&
      (fixedDistance || samples.length !== 2 * gridSize)) ||
    new Set(groups.slice(0, gridSize)).size !== gridSize ||
    (samples.length === 2 * gridSize &&
      new Set(groups.slice(gridSize)).size !== gridSize) ||
    [...samples, ...extraSamples].some(
      ({ feature, secondEye, target }) =>
        !secondEye ||
        ![...feature, ...secondEye, ...target].every(Number.isFinite)
    ) ||
    !fitAffineMapping(samples)
  ) {
    return null
  }
  const near = samples.slice(0, gridSize)
  const align = (nearSamples: BinocularSample[]) =>
    fitAffineMapping(
      nearSamples.map(({ secondEye, feature }) => ({
        feature: secondEye!,
        target: feature,
      }))
    )
  const alignment = align(near)
  if (!alignment) {
    return null
  }
  if (requireDepthVariation && samples.length === gridSize) {
    const residuals = [...samples, ...extraSamples].map(
      ({ feature, secondEye }) => {
        const aligned = applyAffineMapping(alignment, secondEye!)
        return aligned
          ? Math.hypot(feature[0] - aligned[0], feature[1] - aligned[1])
          : 0
      }
    )
    if (Math.max(...residuals) < 0.004) {
      return null
    }
  }
  // At the first distance, alignment absorbs camera axes and the reference
  // convergence. A consistent change in relative slope is needed at the second.
  const disparity: Point = [0, 0]
  for (const { feature, secondEye } of samples.slice(gridSize)) {
    const aligned = applyAffineMapping(alignment, secondEye!)
    if (!aligned) {
      return null
    }
    disparity[0] += (feature[0] - aligned[0]) / gridSize
    disparity[1] += (feature[1] - aligned[1]) / gridSize
  }
  if (samples.length === 2 * gridSize && Math.hypot(...disparity) < 0.004) {
    return null
  }
  const errors = (model: BinocularMapping | null, heldOut: BinocularSample[]) =>
    heldOut.map(({ feature, secondEye, target }) => {
      const point = model && mapBinocularGaze(model, feature, secondEye)
      return point
        ? Math.hypot(point[0] - target[0], point[1] - target[1])
        : Infinity
    })
  const rms = (errors: number[]) =>
    Math.sqrt(
      errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length
    )
  const center = samples[groups.indexOf(centerGroup)]
  const fit = (
    mode: Parameters<typeof solveBinocularMapping>[2],
    centerAxes = false
  ) => {
    const solve = (
      training: BinocularSample[],
      alignmentSamples: BinocularSample[]
    ) => {
      if (!centerAxes) {
        const transform = align(alignmentSamples)
        return transform && solveBinocularMapping(training, transform, mode)
      }
      // When the center is withheld, estimate the reference using only the
      // remaining readings so the cross-validation stays independent.
      const mean = (eye: "feature" | "secondEye"): Point =>
        [0, 1].map((axis) =>
          training.reduce((sum, sample) => sum + sample[eye]![axis], 0) /
          training.length
        ) as Point
      const anchor = training.includes(center) ? center : undefined
      const reference: BinocularReference = {
        first: anchor?.feature ?? mean("feature"),
        second: anchor?.secondEye ?? mean("secondEye"),
      }
      const centered = training.map(({ feature, secondEye, target }) => {
        const first = centerGaze(feature, reference.first)
        const second = centerGaze(secondEye!, reference.second)
        return first && second && { feature: first, secondEye: second, target }
      })
      if (!centered.every((sample) => sample !== null)) {
        return null
      }
      const transform = align(centered)
      const mapping =
        transform && solveBinocularMapping(centered, transform, mode)
      return mapping && { ...mapping, reference }
    }
    const mapping = solve([...samples, ...extraSamples], near)
    if (!mapping) {
      return null
    }
    const training = errors(mapping, samples)
    const heldOut = locations.flatMap((group) => {
      const fold = solve(
        [
          ...samples.filter((_, i) => groups[i] !== group),
          ...(group === centerGroup ? [] : extraSamples),
        ],
        near.filter((_, i) => groups[i] !== group)
      )
      return errors(
        fold,
        samples.filter((_, i) => groups[i] === group)
      )
    })
    const validationRms = rms(heldOut)
    if (!Number.isFinite(validationRms) || !training.every(Number.isFinite)) {
      return null
    }
    return {
      mapping,
      training,
      heldOut,
      validationRms,
      trainingRms: rms(training),
    }
  }
  if (fixedDistance) {
    const affine = fit("fixed-distance")
    const centered = fit("fixed-distance", true)
    return centered &&
      (!affine || centered.validationRms < affine.validationRms * 0.9 - 0.001)
      ? centered
      : affine
  }
  const affine = fit("affine")
  const perspective = fit("projective")
  return perspective &&
    (!affine || perspective.validationRms < affine.validationRms * 0.9 - 0.001)
    ? perspective
    : affine
}
/** Fit a small affine mapping using centered, scaled QR least squares. */
export function fitAffineMapping(
  samples: MappingSample[]
): AffineCoefficients | null {
  if (samples.length < 4) {
    return null
  }
  if (
    samples.some(
      (sample) => ![...sample.feature, ...sample.target].every(Number.isFinite)
    )
  ) {
    return null
  }
  const count = samples.length
  const mean: Point = [0, 0]
  const scale: Point = [0, 0]
  for (let axis = 0; axis < 2; axis++) {
    mean[axis] =
      samples.reduce((sum, sample) => sum + sample.feature[axis], 0) / count
    scale[axis] = Math.sqrt(
      samples.reduce(
        (sum, sample) => sum + (sample.feature[axis] - mean[axis]) ** 2,
        0
      ) / count
    )
  }
  if (scale.some((value) => value < 0.002)) {
    return null
  }
  const rows = samples.map((sample) => [
    1,
    (sample.feature[0] - mean[0]) / scale[0],
    (sample.feature[1] - mean[1]) / scale[1],
  ])
  const solution = fitScreenCoordinates(
    rows,
    samples.map((sample) => sample.target)
  )
  if (!solution) {
    return null
  }
  const coefficients: AffineCoefficients = [[], []]
  for (let axis = 0; axis < 2; axis++) {
    const values = solution[axis]
    coefficients[axis] = [
      values[0] -
        (values[1] * mean[0]) / scale[0] -
        (values[2] * mean[1]) / scale[1],
      values[1] / scale[0],
      values[2] / scale[1],
    ]
  }
  return coefficients
}
export function applyAffineMapping(
  coefficients: AffineCoefficients,
  feature: Point
): Point | null {
  const point: Point = [0, 0]
  for (let axis = 0; axis < 2; axis++) {
    const row = coefficients[axis]
    point[axis] = row[0] + row[1] * feature[0] + row[2] * feature[1]
  }
  if (!point.every(Number.isFinite)) {
    return null
  }
  return point
}
function fitAffinePrediction(
  samples: MappingSample[]
): MappingPrediction | null {
  const coefficients = fitAffineMapping(samples)
  if (!coefficients) {
    return null
  }
  return (feature) => applyAffineMapping(coefficients, feature)
}
/** Hold out each whole target, rather than adjacent frames of the same fixation. */
export function mappingValidationError(
  samples: MappingSample[],
  fit: MappingFitter = fitAffinePrediction
): number | null {
  const targets = new Set(samples.map((sample) => sample.target.join(",")))
  let squaredError = 0
  for (const target of targets) {
    const training = samples.filter(
      (sample) => sample.target.join(",") !== target
    )
    const heldOut = samples.filter(
      (sample) => sample.target.join(",") === target
    )
    const predict = fit(training)
    if (!predict) {
      return null
    }
    let targetError = 0
    for (const sample of heldOut) {
      const point = predict(sample.feature)
      if (!point) {
        return null
      }
      targetError +=
        (point[0] - sample.target[0]) ** 2 + (point[1] - sample.target[1]) ** 2
    }
    squaredError += targetError / heldOut.length
  }
  const error = Math.sqrt(squaredError / targets.size)
  if (!Number.isFinite(error)) {
    return null
  }
  return error
}
