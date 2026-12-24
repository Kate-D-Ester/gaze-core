import type {
  RemoteFeatureMapping,
  RemoteFeatureFitOptions,
  RemoteFeatureNormalization,
  RemoteFeatureReading,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/feature-regression.types";

const REWEIGHTING_STEPS = 10;
const MIN_HUBER_RADIUS = 0.005;
const OUTLIER_RADIUS_MULTIPLIER = 4;
const MIN_OUTLIER_RADIUS = 0.02;
const WEIGHT_CONVERGENCE = 0.001;

/** Pivoted elimination of a regularized normal system; never form its inverse. */
function solve(matrix: number[][], rhs: number[]): number[] | null {
  const augmented = matrix.map((row, index) => [...row, rhs[index]!]);
  for (let column = 0; column < rhs.length; column++) {
    let pivot = column;
    for (let row = column + 1; row < augmented.length; row++) {
      if (
        Math.abs(augmented[row]![column]!) >
        Math.abs(augmented[pivot]![column]!)
      ) {
        pivot = row;
      }
    }
    if (Math.abs(augmented[pivot]![column]!) < 1e-12) {
      return null;
    }
    [augmented[column], augmented[pivot]] = [
      augmented[pivot]!,
      augmented[column]!,
    ];
    const divisor = augmented[column]![column]!;
    for (let entry = column; entry <= rhs.length; entry++) {
      augmented[column]![entry] = augmented[column]![entry]! / divisor;
    }
    for (let row = 0; row < augmented.length; row++) {
      if (row === column) {
        continue;
      }
      const factor = augmented[row]![column]!;
      for (let entry = column; entry <= rhs.length; entry++) {
        augmented[row]![entry] -= factor * augmented[column]![entry]!;
      }
    }
  }
  const result = augmented.map((row) => row[rhs.length]!);
  return result.every(Number.isFinite) ? result : null;
}

/** Each target retains one unit of evidence, regardless of its duration or frame rate. */
function balanceTargets(
  readings: RemoteFeatureReading[],
  weights: number[],
): number[] {
  const totals = new Map<string, number>();
  for (const [index, reading] of readings.entries()) {
    totals.set(
      reading.group,
      (totals.get(reading.group) ?? 0) + weights[index]!,
    );
  }
  return readings.map(
    (reading, index) => weights[index]! / totals.get(reading.group)!,
  );
}

function featureNormalization(
  readings: RemoteFeatureReading[],
  weights: number[],
  minimumScale?: readonly number[],
): RemoteFeatureNormalization | null {
  const dimension = readings[0]!.feature.length;
  const total = weights.reduce((sum, value) => sum + value, 0);
  const mean = Array<number>(dimension).fill(0);
  for (const [index, reading] of readings.entries()) {
    for (let column = 0; column < dimension; column++) {
      mean[column] += (weights[index]! * reading.feature[column]!) / total;
    }
  }
  const variance = Array<number>(dimension).fill(0);
  for (const [index, reading] of readings.entries()) {
    for (let column = 0; column < dimension; column++) {
      variance[column] +=
        (weights[index]! * (reading.feature[column]! - mean[column]!) ** 2) /
        total;
    }
  }
  if (variance.every((value) => value < 1e-12)) {
    return null;
  }
  const scale = variance.map((value, column) =>
    Math.max(Math.sqrt(value), minimumScale?.[column] ?? 0.001),
  );
  return { featureMean: mean, featureScale: scale };
}

function fitWeightedRidge(
  readings: RemoteFeatureReading[],
  weights: number[],
  regularization: number,
  normalization: RemoteFeatureNormalization,
): RemoteFeatureMapping | null {
  const { featureMean: mean, featureScale: scale } = normalization;
  const dimension = mean.length;
  const columns = dimension + 1;
  const matrix = Array.from({ length: columns }, () =>
    Array<number>(columns).fill(0),
  );
  const rhs = [Array<number>(columns).fill(0), Array<number>(columns).fill(0)];
  for (const [index, reading] of readings.entries()) {
    const row = [
      1,
      ...reading.feature.map(
        (value, column) => (value - mean[column]!) / scale[column]!,
      ),
    ];
    const weight = weights[index]!;
    for (let left = 0; left < columns; left++) {
      for (let right = 0; right < columns; right++) {
        matrix[left]![right] += weight * row[left]! * row[right]!;
      }
      rhs[0]![left] += weight * row[left]! * reading.target[0];
      rhs[1]![left] += weight * row[left]! * reading.target[1];
    }
  }
  for (let column = 1; column < columns; column++) {
    matrix[column]![column] += regularization;
  }
  const x = solve(matrix, rhs[0]!);
  const y = solve(matrix, rhs[1]!);
  if (!x || !y) {
    return null;
  }
  return { featureMean: mean, featureScale: scale, coefficients: [x, y] };
}

function residualDistance(
  model: RemoteFeatureMapping,
  reading: RemoteFeatureReading,
): number {
  const row = [
    1,
    ...reading.feature.map(
      (value, column) =>
        (value - model.featureMean[column]!) / model.featureScale[column]!,
    ),
  ];
  const predicted = model.coefficients.map((coefficients) =>
    coefficients.reduce((sum, value, column) => sum + value * row[column]!, 0),
  );
  return Math.hypot(
    predicted[0]! - reading.target[0],
    predicted[1]! - reading.target[1],
  );
}

function weightedMedian(values: number[], weights: number[]): number {
  const indices = values
    .map((_, index) => index)
    .sort((left, right) => values[left]! - values[right]!);
  const middle = weights.reduce((sum, value) => sum + value, 0) / 2;
  let cumulative = 0;
  for (const index of indices) {
    cumulative += weights[index]!;
    if (cumulative >= middle) {
      return values[index]!;
    }
  }
  return values[indices.at(-1)!]!;
}

function hasWithinTargetOutliers(
  readings: RemoteFeatureReading[],
  residuals: number[],
): boolean {
  const groups = new Map<string, number[]>();
  for (const [index, reading] of readings.entries()) {
    const group = groups.get(reading.group) ?? [];
    group.push(index);
    groups.set(reading.group, group);
  }
  for (const indices of groups.values()) {
    const errors = indices.map((index) => residuals[index]!);
    const weights = errors.map(() => 1);
    const center = weightedMedian(errors, weights);
    const deviations = errors.map((error) => Math.abs(error - center));
    const radius = Math.max(
      MIN_OUTLIER_RADIUS,
      OUTLIER_RADIUS_MULTIPLIER * weightedMedian(deviations, weights),
    );
    if (deviations.some((deviation) => deviation > radius)) {
      return true;
    }
  }
  return false;
}

/**
 * Target-balanced Huber IRLS. Quality is a relative detector hint, not a calibrated
 * probability. All original frames remain available to independent scoring.
 */
export function fitRemoteFeatures(
  readings: RemoteFeatureReading[],
  regularization: number,
  options: RemoteFeatureFitOptions = {},
): RemoteFeatureMapping | null {
  const dimension = readings[0]?.feature.length ?? 0;
  if (
    dimension === 0 ||
    dimension > 64 ||
    !Number.isFinite(regularization) ||
    regularization <= 0 ||
    (options.minimumFeatureScale !== undefined &&
      (options.minimumFeatureScale.length !== dimension ||
        options.minimumFeatureScale.some(
          (value) => !Number.isFinite(value) || value <= 0,
        ))) ||
    readings.some(
      (reading) =>
        reading.feature.length !== dimension ||
        ![...reading.feature, ...reading.target, reading.quality].every(
          Number.isFinite,
        ) ||
        reading.quality <= 0 ||
        reading.quality > 1,
    )
  ) {
    return null;
  }
  const qualities = readings.map((reading) => reading.quality ** 2);
  const baseWeights = balanceTargets(readings, qualities);
  const normalization = featureNormalization(
    readings,
    baseWeights,
    options.minimumFeatureScale,
  );
  if (!normalization) {
    return null;
  }
  let model = fitWeightedRidge(
    readings,
    baseWeights,
    regularization,
    normalization,
  );
  if (!model) {
    return null;
  }
  const initialResiduals = readings.map((reading) =>
    residualDistance(model!, reading),
  );
  // Do not repeatedly refit an ordinary noise distribution. Besides wasting
  // calibration time, treating every residual tail as corruption can overfit it.
  // Test spread within each fixation: a biased initial fit can inflate the global
  // residual median and otherwise mask precisely the contamination we must fix.
  if (!hasWithinTargetOutliers(readings, initialResiduals)) {
    return model;
  }
  let previousWeights = baseWeights;
  for (let step = 0; model && step < REWEIGHTING_STEPS; step++) {
    const residuals = readings.map((reading) =>
      residualDistance(model!, reading),
    );
    const radius = Math.max(
      MIN_HUBER_RADIUS,
      1.5 * weightedMedian(residuals, baseWeights),
    );
    if (residuals.every((residual) => residual <= radius)) {
      break;
    }
    const weights = balanceTargets(
      readings,
      residuals.map(
        (residual, index) =>
          qualities[index]! *
          Math.min(1, radius / Math.max(residual, MIN_HUBER_RADIUS)),
      ),
    );
    if (
      weights.every(
        (weight, index) =>
          Math.abs(weight - previousWeights[index]!) <=
          WEIGHT_CONVERGENCE * baseWeights[index]!,
      )
    ) {
      break;
    }
    // Freeze feature units so every iteration optimizes the same ridge penalty.
    model = fitWeightedRidge(readings, weights, regularization, normalization);
    previousWeights = weights;
  }
  return model;
}
