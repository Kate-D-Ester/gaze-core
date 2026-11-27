var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// scripts/binocular-web-entry.ts
var exports_binocular_web_entry = {};
__export(exports_binocular_web_entry, {
  BINOCULAR_CALIBRATION_TARGETS: () => BINOCULAR_CALIBRATION_TARGETS,
  BinocularFrameSynchronizer: () => BinocularFrameSynchronizer,
  CALIBRATION_TARGETS: () => CALIBRATION_TARGETS,
  FIVE_POINT_CALIBRATION_TARGETS: () => FIVE_POINT_CALIBRATION_TARGETS,
  MAX_CALIBRATION_POINT_ERROR: () => MAX_CALIBRATION_POINT_ERROR,
  MAX_CALIBRATION_RMS: () => MAX_CALIBRATION_RMS,
  MAX_EYE_MOVEMENT_RAD: () => MAX_EYE_MOVEMENT_RAD,
  MAX_FRAME_AGE_MS: () => MAX_FRAME_AGE_MS,
  MAX_HAND_GAP_MS: () => MAX_HAND_GAP_MS,
  MAX_HAND_RECOVERY_MS: () => MAX_HAND_RECOVERY_MS,
  MAX_PAIR_SKEW_MS: () => MAX_PAIR_SKEW_MS,
  MIN_EYE_CONFIDENCE: () => MIN_EYE_CONFIDENCE,
  SceneSession: () => SceneSession,
  VALIDATION_TARGETS: () => VALIDATION_TARGETS,
  canUseSceneCalibration: () => canUseSceneCalibration,
  collectPair: () => collectPair,
  compactSceneCalibration: () => compactSceneCalibration,
  createCollector: () => createCollector,
  eyeEvidenceIssue: () => eyeEvidenceIssue,
  fingertipReferenceDistance: () => fingertipReferenceDistance,
  fitAutomaticBinocularSceneGeometry: () => fitAutomaticBinocularSceneGeometry,
  fitBinocularSceneGeometry: () => fitBinocularSceneGeometry,
  fitSceneCalibration: () => fitSceneCalibration,
  gazeAngle: () => gazeAngle,
  inspectPairObservation: () => inspectPairObservation,
  inspectReferenceObservation: () => inspectReferenceObservation,
  inspectSceneCalibration: () => inspectSceneCalibration,
  isSceneCalibrationProfile: () => isSceneCalibrationProfile,
  lockCalibrationPoint: () => lockCalibrationPoint,
  mapSceneGaze: () => mapSceneGaze,
  pairObservation: () => pairObservation,
  pairedEyeMovement: () => pairedEyeMovement,
  projectBinocularSceneGeometry: () => projectBinocularSceneGeometry,
  repeatCollectedPoint: () => repeatCollectedPoint,
  sceneRegion: () => sceneRegion,
  sceneRegionLabel: () => sceneRegionLabel,
  validateSceneCalibration: () => validateSceneCalibration
});
module.exports = __toCommonJS(exports_binocular_web_entry);

// ../frontend/apps/web/src/features/eye-tracking/camera-transform.ts
var DEFAULT_CAMERA_TRANSFORM = {
  rotation: 0,
  mirrorX: false,
  mirrorY: false
};
function normalizeCameraTransform(value) {
  return {
    rotation: Number.isFinite(value.rotation) ? (value.rotation % 360 + 360) % 360 : 0,
    mirrorX: !!value.mirrorX,
    mirrorY: !!value.mirrorY
  };
}

// ../frontend/apps/web/src/lib/tracking-math.ts
function pointDistance(first, second) {
  return Math.hypot(first[0] - second[0], first[1] - second[1]);
}

// ../frontend/apps/web/src/features/eye-tracking/geometry.ts
var dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
var finite = (values) => values.every(Number.isFinite);
function normalize(v) {
  const length = Math.hypot(...v);
  return finite(v) && length > 0.0000000001 ? v.map((x) => x / length) : null;
}
function transformRay(ray, pose) {
  if (!finite([
    ...ray.origin,
    ...ray.direction,
    ...pose.rotation,
    ...pose.translation
  ])) {
    return null;
  }
  const r = pose.rotation;
  const rows = [r.slice(0, 3), r.slice(3, 6), r.slice(6, 9)];
  if (rows.some((row, i) => rows.some((other, j) => Math.abs(dot(row, other) - (i === j ? 1 : 0)) > 0.0001))) {
    return null;
  }
  const determinant = r[0] * (r[4] * r[8] - r[5] * r[7]) - r[1] * (r[3] * r[8] - r[5] * r[6]) + r[2] * (r[3] * r[7] - r[4] * r[6]);
  if (Math.abs(determinant - 1) > 0.0001) {
    return null;
  }
  const origin = rows.map((row, i) => dot(row, ray.origin) + pose.translation[i]);
  const direction = normalize(rows.map((row) => dot(row, ray.direction)));
  return direction ? { origin, direction } : null;
}
function intersectBinocularRays(first, second) {
  if (!finite([...first.origin, ...second.origin])) {
    return null;
  }
  const a = normalize(first.direction);
  const b = normalize(second.direction);
  if (!a || !b) {
    return null;
  }
  const cosine = Math.max(-1, Math.min(1, dot(a, b)));
  const denominator = 1 - cosine * cosine;
  if (denominator < Math.sin(Math.PI / 720) ** 2 || cosine <= 0) {
    return null;
  }
  const delta = first.origin.map((value, i) => value - second.origin[i]);
  const da = dot(a, delta);
  const db = dot(b, delta);
  const t = (cosine * db - da) / denominator;
  const u = (db - cosine * da) / denominator;
  if (t <= 0 || u <= 0 || !finite([t, u])) {
    return null;
  }
  const p = first.origin.map((value, i) => value + t * a[i]);
  const q = second.origin.map((value, i) => value + u * b[i]);
  return {
    point: p.map((value, i) => (value + q[i]) / 2),
    separation: Math.hypot(...p.map((value, i) => value - q[i])),
    angleDegrees: Math.acos(cosine) * 180 / Math.PI
  };
}

// ../frontend/apps/web/src/features/eye-tracking/head-tracking/head-geometry.ts
function rotateHeadVector(vector, rotation) {
  const [pitch, yaw, roll] = rotation;
  const pitchY = Math.cos(pitch) * vector[1] - Math.sin(pitch) * vector[2];
  const pitchZ = Math.sin(pitch) * vector[1] + Math.cos(pitch) * vector[2];
  const yawX = Math.cos(yaw) * vector[0] + Math.sin(yaw) * pitchZ;
  const yawZ = -Math.sin(yaw) * vector[0] + Math.cos(yaw) * pitchZ;
  return [
    Math.cos(roll) * yawX - Math.sin(roll) * pitchY,
    Math.sin(roll) * yawX + Math.cos(roll) * pitchY,
    yawZ
  ];
}

// ../frontend/apps/web/src/features/eye-tracking/head-tracking/nonlinear-fit.ts
function squaredNorm(values) {
  return values.reduce((sum, value) => sum + value * value, 0);
}
function solveSystem(matrix, right) {
  const rows = matrix.map((row, index) => [...row, right[index]]);
  const size = right.length;
  for (let column = 0;column < size; column++) {
    let pivot = column;
    for (let row = column + 1;row < size; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(rows[pivot][column]) < 0.00000000000001) {
      return null;
    }
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = column + 1;row < size; row++) {
      const multiplier = rows[row][column] / rows[column][column];
      for (let entry = column;entry <= size; entry++) {
        rows[row][entry] -= multiplier * rows[column][entry];
      }
    }
  }
  const solution = Array(size).fill(0);
  for (let row = size - 1;row >= 0; row--) {
    let value = rows[row][size];
    for (let column = row + 1;column < size; column++) {
      value -= rows[row][column] * solution[column];
    }
    solution[row] = value / rows[row][row];
  }
  return solution.every(Number.isFinite) ? solution : null;
}
function derivatives(parameters, residual, evaluate) {
  const columns = [];
  for (let axis = 0;axis < parameters.length; axis++) {
    const step = 0.00001 * Math.max(1, Math.abs(parameters[axis]));
    const shifted = parameters.slice();
    shifted[axis] += step;
    const values = evaluate(shifted);
    if (!values || values.length !== residual.length) {
      return null;
    }
    columns.push(values.map((value, row) => (value - residual[row]) / step));
  }
  return columns;
}
function numericalRank(columns) {
  const remaining = columns.map((column) => column.slice());
  const maximumNorm = Math.max(...remaining.map((column) => Math.sqrt(squaredNorm(column))));
  if (!Number.isFinite(maximumNorm) || maximumNorm < 0.000000000001) {
    return 0;
  }
  let rank = 0;
  while (remaining.length > 0) {
    let pivot = 0;
    for (let index = 1;index < remaining.length; index++) {
      if (squaredNorm(remaining[index]) > squaredNorm(remaining[pivot])) {
        pivot = index;
      }
    }
    const [column] = remaining.splice(pivot, 1);
    const norm = Math.sqrt(squaredNorm(column));
    if (norm < maximumNorm * 0.00001) {
      break;
    }
    const unit = column.map((value) => value / norm);
    for (const next of remaining) {
      for (let pass = 0;pass < 2; pass++) {
        const projection = next.reduce((sum, value, row) => sum + value * unit[row], 0);
        for (let row = 0;row < next.length; row++) {
          next[row] -= projection * unit[row];
        }
      }
    }
    rank++;
  }
  return rank;
}
function fitNonlinearModel(initial, bounds, evaluate, maxIterations = 140) {
  let parameters = initial.slice();
  let residual = evaluate(parameters);
  if (!residual || !residual.every(Number.isFinite)) {
    return null;
  }
  let cost = squaredNorm(residual);
  let damping = 0.001;
  for (let iteration = 0;iteration < maxIterations; iteration++) {
    const columns = derivatives(parameters, residual, evaluate);
    if (!columns) {
      return null;
    }
    const matrix = columns.map((left) => columns.map((right) => left.reduce((sum, value, row) => sum + value * right[row], 0)));
    const gradient = columns.map((column) => -column.reduce((sum, value, row) => sum + value * residual[row], 0));
    for (let axis = 0;axis < parameters.length; axis++) {
      matrix[axis][axis] += damping * Math.max(matrix[axis][axis], 0.0001);
    }
    const change = solveSystem(matrix, gradient);
    if (!change) {
      return null;
    }
    const candidate = parameters.map((value, axis) => Math.max(bounds.minimum[axis], Math.min(bounds.maximum[axis], value + change[axis])));
    const candidateResidual = evaluate(candidate);
    let candidateCost = Infinity;
    if (candidateResidual?.every(Number.isFinite)) {
      candidateCost = squaredNorm(candidateResidual);
    }
    if (candidateCost < cost) {
      const improvement = cost - candidateCost;
      parameters = candidate;
      residual = candidateResidual;
      cost = candidateCost;
      damping = Math.max(0.000000001, damping / 3);
      if (improvement < 0.0000000000001 || cost < 0.00000000000001) {
        break;
      }
    } else {
      damping *= 5;
      if (damping > 10000000000) {
        break;
      }
    }
  }
  const columns = derivatives(parameters, residual, evaluate);
  if (!columns) {
    return null;
  }
  return {
    parameters,
    error: Math.sqrt(cost / residual.length),
    rank: numericalRank(columns)
  };
}

// ../frontend/apps/web/src/features/eye-tracking/calibration-least-squares.ts
function fitScreenCoordinates(rows, targets) {
  const count = rows.length;
  const columns = rows[0]?.length ?? 0;
  if (columns === 0 || count < columns || targets.length !== count) {
    return null;
  }
  const orthogonal = [];
  const triangular = Array.from({ length: columns }, () => Array(columns).fill(0));
  for (let column = 0;column < columns; column++) {
    const values = rows.map((row) => row[column]);
    for (let pass = 0;pass < 2; pass++) {
      for (let previous = 0;previous < column; previous++) {
        let projection = 0;
        for (let row = 0;row < count; row++) {
          projection += orthogonal[previous][row] * values[row];
        }
        triangular[previous][column] += projection;
        for (let row = 0;row < count; row++) {
          values[row] -= projection * orthogonal[previous][row];
        }
      }
    }
    const length = Math.hypot(...values);
    if (!Number.isFinite(length) || length < 0.001 * Math.sqrt(count)) {
      return null;
    }
    triangular[column][column] = length;
    orthogonal.push(values.map((value) => value / length));
  }
  const coefficients = [[], []];
  for (let axis = 0;axis < 2; axis++) {
    const values = orthogonal.map((column) => column.reduce((sum, value, row) => sum + value * targets[row][axis], 0));
    for (let row = columns - 1;row >= 0; row--) {
      for (let column = row + 1;column < columns; column++) {
        values[row] -= triangular[row][column] * values[column];
      }
      values[row] /= triangular[row][row];
    }
    if (!values.every(Number.isFinite)) {
      return null;
    }
    coefficients[axis] = values;
  }
  return coefficients;
}

// ../frontend/apps/web/src/features/eye-tracking/calibration-mapping.ts
function binocularFeatures(first, second) {
  return [
    (first[0] + second[0]) / 2,
    (first[1] + second[1]) / 2,
    first[0] - second[0],
    first[1] - second[1]
  ];
}
function centerGaze(feature, reference) {
  const [x, y] = feature;
  const [centerX, centerY] = reference;
  const horizontal = Math.hypot(centerX, 1);
  const length = Math.hypot(centerX, centerY, 1);
  const xz = x * centerX + 1;
  const forward = (xz + y * centerY) / length;
  if (!Number.isFinite(forward) || forward <= 0.05) {
    return null;
  }
  return [
    (x - centerX) / (horizontal * forward),
    (horizontal * y - centerY * xz / horizontal) / (length * forward)
  ];
}
function mapBinocularGaze(model, first, second) {
  if (!second) {
    return null;
  }
  const left = model.reference ? centerGaze(first, model.reference.first) : first;
  const right = model.reference ? centerGaze(second, model.reference.second) : second;
  const aligned = right && applyAffineMapping(model.secondEyeAlignment, right);
  if (!left || !aligned) {
    return null;
  }
  const features = binocularFeatures(left, aligned).map((value, axis) => (value - model.mean[axis]) / model.scale[axis]);
  const row = [1, ...features];
  const divisor = model.denominator ? 1 + model.denominator[0] * features[2] + model.denominator[1] * features[3] : 1;
  if (!Number.isFinite(divisor) || divisor < 0.25) {
    return null;
  }
  const result = [0, 1].map((axis) => model.coefficients[axis].reduce((sum, value, i) => sum + value * row[i], 0) / divisor);
  return result.every(Number.isFinite) ? result : null;
}
function solveBinocularMapping(samples, secondEyeAlignment, mode) {
  const features = samples.map(({ feature, secondEye }) => {
    const aligned = applyAffineMapping(secondEyeAlignment, secondEye);
    return aligned && binocularFeatures(feature, aligned);
  });
  if (!features.every((feature) => feature !== null)) {
    return null;
  }
  const mean = features[0].map((_, axis) => features.reduce((sum, row) => sum + row[axis], 0) / features.length);
  const scale = mean.map((center, axis) => Math.max(0.03, Math.sqrt(features.reduce((sum, row) => sum + (row[axis] - center) ** 2, 0) / features.length)));
  const rows = features.map((feature) => [
    1,
    ...feature.map((value, axis) => (value - mean[axis]) / scale[axis])
  ]);
  const targets = samples.map(({ target }) => target);
  if (mode === "fixed-distance") {
    const fit = fitScreenCoordinates(rows.map((row) => row.slice(0, 3)), targets);
    if (!fit) {
      return null;
    }
    return {
      coefficients: [[...fit[0], 0, 0], [...fit[1], 0, 0]],
      mean,
      scale,
      secondEyeAlignment
    };
  }
  const penalty = Math.sqrt(samples.length) * 0.005;
  if (mode === "affine") {
    for (const index of [1, 2, 3, 4]) {
      rows.push(Array.from({ length: 5 }, (_, axis) => axis === index ? penalty : 0));
      targets.push([0, 0]);
    }
    const coefficients = fitScreenCoordinates(rows, targets);
    return coefficients && { coefficients, mean, scale, secondEyeAlignment };
  }
  const equations = [];
  const values = [];
  for (const [i, row] of rows.entries()) {
    for (const axis of [0, 1]) {
      const target = targets[i][axis];
      equations.push([
        ...axis === 0 ? row : [0, 0, 0, 0, 0],
        ...axis === 1 ? row : [0, 0, 0, 0, 0],
        -target * row[3],
        -target * row[4]
      ]);
      values.push([target, 0]);
    }
  }
  for (const index of [1, 2, 3, 4, 6, 7, 8, 9, 10, 11]) {
    equations.push(Array.from({ length: 12 }, (_, axis) => axis === index ? penalty : 0));
    values.push([0, 0]);
  }
  const solution = fitScreenCoordinates(equations, values)?.[0];
  if (!solution) {
    return null;
  }
  return {
    mean,
    scale,
    secondEyeAlignment,
    coefficients: [solution.slice(0, 5), solution.slice(5, 10)],
    denominator: [solution[10], solution[11]]
  };
}
function fitBinocularMapping(samples, groups, {
  fixedDistance = false,
  requireDepthVariation = false,
  extraSamples = [],
  centerGroup = ""
} = {}) {
  const gridSize = fixedDistance ? 5 : 9;
  const locations = [...new Set(groups)];
  if (samples.length !== groups.length || locations.length !== gridSize || samples.length !== gridSize && (fixedDistance || samples.length !== 2 * gridSize) || new Set(groups.slice(0, gridSize)).size !== gridSize || samples.length === 2 * gridSize && new Set(groups.slice(gridSize)).size !== gridSize || [...samples, ...extraSamples].some(({ feature, secondEye, target }) => !secondEye || ![...feature, ...secondEye, ...target].every(Number.isFinite)) || !fitAffineMapping(samples)) {
    return null;
  }
  const near = samples.slice(0, gridSize);
  const align = (nearSamples) => fitAffineMapping(nearSamples.map(({ secondEye, feature }) => ({
    feature: secondEye,
    target: feature
  })));
  const alignment = align(near);
  if (!alignment) {
    return null;
  }
  if (requireDepthVariation && samples.length === gridSize) {
    const residuals = [...samples, ...extraSamples].map(({ feature, secondEye }) => {
      const aligned = applyAffineMapping(alignment, secondEye);
      return aligned ? Math.hypot(feature[0] - aligned[0], feature[1] - aligned[1]) : 0;
    });
    if (Math.max(...residuals) < 0.004) {
      return null;
    }
  }
  const disparity = [0, 0];
  for (const { feature, secondEye } of samples.slice(gridSize)) {
    const aligned = applyAffineMapping(alignment, secondEye);
    if (!aligned) {
      return null;
    }
    disparity[0] += (feature[0] - aligned[0]) / gridSize;
    disparity[1] += (feature[1] - aligned[1]) / gridSize;
  }
  if (samples.length === 2 * gridSize && Math.hypot(...disparity) < 0.004) {
    return null;
  }
  const errors = (model, heldOut) => heldOut.map(({ feature, secondEye, target }) => {
    const point = model && mapBinocularGaze(model, feature, secondEye);
    return point ? Math.hypot(point[0] - target[0], point[1] - target[1]) : Infinity;
  });
  const rms = (errors) => Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length);
  const center = samples[groups.indexOf(centerGroup)];
  const fit = (mode, centerAxes = false) => {
    const solve = (training, alignmentSamples) => {
      if (!centerAxes) {
        const transform = align(alignmentSamples);
        return transform && solveBinocularMapping(training, transform, mode);
      }
      const mean = (eye) => [0, 1].map((axis) => training.reduce((sum, sample) => sum + sample[eye][axis], 0) / training.length);
      const anchor = training.includes(center) ? center : undefined;
      const reference = {
        first: anchor?.feature ?? mean("feature"),
        second: anchor?.secondEye ?? mean("secondEye")
      };
      const centered = training.map(({ feature, secondEye, target }) => {
        const first = centerGaze(feature, reference.first);
        const second = centerGaze(secondEye, reference.second);
        return first && second && { feature: first, secondEye: second, target };
      });
      if (!centered.every((sample) => sample !== null)) {
        return null;
      }
      const transform = align(centered);
      const mapping = transform && solveBinocularMapping(centered, transform, mode);
      return mapping && { ...mapping, reference };
    };
    const mapping = solve([...samples, ...extraSamples], near);
    if (!mapping) {
      return null;
    }
    const training = errors(mapping, samples);
    const heldOut = locations.flatMap((group) => {
      const fold = solve([
        ...samples.filter((_, i) => groups[i] !== group),
        ...group === centerGroup ? [] : extraSamples
      ], near.filter((_, i) => groups[i] !== group));
      return errors(fold, samples.filter((_, i) => groups[i] === group));
    });
    const validationRms = rms(heldOut);
    if (!Number.isFinite(validationRms) || !training.every(Number.isFinite)) {
      return null;
    }
    return {
      mapping,
      training,
      heldOut,
      validationRms,
      trainingRms: rms(training)
    };
  };
  if (fixedDistance) {
    const affine = fit("fixed-distance");
    const centered = fit("fixed-distance", true);
    return centered && (!affine || centered.validationRms < affine.validationRms * 0.9 - 0.001) ? centered : affine;
  }
  const affine = fit("affine");
  const perspective = fit("projective");
  return perspective && (!affine || perspective.validationRms < affine.validationRms * 0.9 - 0.001) ? perspective : affine;
}
function fitAffineMapping(samples) {
  if (samples.length < 4) {
    return null;
  }
  if (samples.some((sample) => ![...sample.feature, ...sample.target].every(Number.isFinite))) {
    return null;
  }
  const count = samples.length;
  const mean = [0, 0];
  const scale = [0, 0];
  for (let axis = 0;axis < 2; axis++) {
    mean[axis] = samples.reduce((sum, sample) => sum + sample.feature[axis], 0) / count;
    scale[axis] = Math.sqrt(samples.reduce((sum, sample) => sum + (sample.feature[axis] - mean[axis]) ** 2, 0) / count);
  }
  if (scale.some((value) => value < 0.002)) {
    return null;
  }
  const rows = samples.map((sample) => [
    1,
    (sample.feature[0] - mean[0]) / scale[0],
    (sample.feature[1] - mean[1]) / scale[1]
  ]);
  const solution = fitScreenCoordinates(rows, samples.map((sample) => sample.target));
  if (!solution) {
    return null;
  }
  const coefficients = [[], []];
  for (let axis = 0;axis < 2; axis++) {
    const values = solution[axis];
    coefficients[axis] = [
      values[0] - values[1] * mean[0] / scale[0] - values[2] * mean[1] / scale[1],
      values[1] / scale[0],
      values[2] / scale[1]
    ];
  }
  return coefficients;
}
function applyAffineMapping(coefficients, feature) {
  const point = [0, 0];
  for (let axis = 0;axis < 2; axis++) {
    const row = coefficients[axis];
    point[axis] = row[0] + row[1] * feature[0] + row[2] * feature[1];
  }
  if (!point.every(Number.isFinite)) {
    return null;
  }
  return point;
}

// ../frontend/apps/web/src/features/scene-eye-tracking/calibration.ts
var MAX_FRAME_AGE_MS = 250;
var MAX_PAIR_SKEW_MS = 100;
var MAX_HAND_GAP_MS = 350;
var MAX_HAND_RECOVERY_MS = 3000;
var MIN_EYE_CONFIDENCE = 0.7;
var MAX_EYE_MOVEMENT_RAD = 0.03;
var MAX_EYE_SCATTER_RAD = 0.01;
var MAX_FINGERTIP_SCATTER = 0.012;
var MAX_FINGERTIP_MOVEMENT = 0.025;
var MIN_HOLD_SAMPLES = 20;
var MIN_HOLD_DURATION_MS = 800;
var UNSTEADY_HOLD_PROGRESS_LIMIT = 0.85;
var MIN_HOLD_INLIER_FRACTION = 2 / 3;
var MAX_HOLD_WINDOW_MS = 8000;
var MAX_HOLD_WINDOW_SAMPLES = 120;
var MAX_BRIEF_HOLD_GAP_MS = 100;
var MAX_HOLD_RESUME_CREDIT_MS = 50;
var HOLD_SETTLE_MS = 300;
var MAX_CALIBRATION_RMS = 0.025;
var MAX_CALIBRATION_POINT_ERROR = 0.05;
var REGION_NAMES = [
  "Top left",
  "Top center",
  "Top right",
  "Left",
  "Center",
  "Right",
  "Bottom left",
  "Bottom center",
  "Bottom right"
];
function sceneRegionLabel(region) {
  return REGION_NAMES[region] ?? "Point";
}
var CALIBRATION_TARGETS = [
  [0.5, 0.5],
  [0.15, 0.15],
  [0.5, 0.15],
  [0.85, 0.15],
  [0.85, 0.5],
  [0.85, 0.85],
  [0.5, 0.85],
  [0.15, 0.85],
  [0.15, 0.5]
];
var BINOCULAR_CALIBRATION_TARGETS = [
  0,
  1,
  2,
  4,
  3,
  6,
  5,
  8,
  7
].map((index) => CALIBRATION_TARGETS[index]);
var FIVE_POINT_CALIBRATION_TARGETS = [
  0,
  1,
  3,
  5,
  7
].map((index) => CALIBRATION_TARGETS[index]);
var VALIDATION_TARGETS = [
  [0.3, 0.3],
  [0.7, 0.3],
  [0.5, 0.42],
  [0.3, 0.7],
  [0.7, 0.7]
];
var finite2 = (values) => values.every(Number.isFinite);
function fitAutomaticBinocularSceneGeometry(samples, horizontalFov) {
  return fitBinocularSceneGeometry(samples, undefined, horizontalFov);
}
function fitBinocularSceneGeometry(samples, rig, knownFov) {
  const automatic = !rig;
  const fitFov = automatic && knownFov === undefined;
  if (samples.length < 8 || knownFov !== undefined && (!Number.isFinite(knownFov) || knownFov <= 5 || knownFov >= 150) || rig && (!finite2([rig.horizontalFov, ...rig.firstEye, ...rig.secondEye]) || rig.horizontalFov <= 5 || rig.horizontalFov >= 150 || Math.hypot(...rig.firstEye.map((v, i) => v - rig.secondEye[i])) < 20) || samples.some((s) => !s.rays || !finite2([
    ...s.target,
    s.width,
    s.height,
    ...s.rays.first.origin,
    ...s.rays.first.direction,
    ...s.rays.second.origin,
    ...s.rays.second.direction
  ]) || s.width <= 0 || s.height <= 0)) {
    return null;
  }
  const assumedSpacing = 63;
  let depthOffset = 6;
  if (automatic) {
    depthOffset = fitFov ? 10 : 9;
  }
  const centersFor = (p) => {
    if (rig) {
      return [rig.firstEye, rig.secondEye];
    }
    const right = [
      p[6] * assumedSpacing,
      p[7] * assumedSpacing,
      p[8] * assumedSpacing
    ];
    return [[right[0] - assumedSpacing, right[1], right[2]], right];
  };
  const tangentFor = (p) => rig || knownFov !== undefined ? Math.tan((rig?.horizontalFov ?? knownFov) * Math.PI / 360) : Math.exp(p[9]);
  const eyeNames = ["first", "second"];
  const localOrigins = eyeNames.map((name) => [0, 1, 2].map((axis) => median(samples.map((sample) => sample.rays[name].origin[axis]))));
  const directions = samples.map((sample) => eyeNames.map((name) => normalize(sample.rays[name].direction)));
  if (directions.some((pair) => pair.some((direction) => !direction))) {
    return null;
  }
  const evaluate = (p) => {
    const residual = [];
    const centers = centersFor(p);
    const tangent = tangentFor(p);
    for (let i = 0;i < samples.length; i++) {
      const sample = samples[i];
      const sceneRay = normalize([
        (sample.target[0] - 0.5) * 2 * tangent,
        (sample.target[1] - 0.5) * 2 * tangent * sample.height / sample.width,
        1
      ]);
      const depth = Math.exp(p[depthOffset + i]);
      for (let eye = 0;eye < 2; eye++) {
        const rotation = p.slice(eye * 3, eye * 3 + 3);
        const originDelta = samples[i].rays[eyeNames[eye]].origin.map((v, axis) => v - localOrigins[eye][axis]);
        const shifted = rotateHeadVector(originDelta, rotation);
        const expected = normalize(sceneRay.map((v, axis) => v * depth - centers[eye][axis] - shifted[axis]));
        if (!expected) {
          return null;
        }
        const actual = rotateHeadVector(directions[i][eye], rotation);
        residual.push(...actual.map((v, axis) => v - expected[axis]));
      }
    }
    return residual;
  };
  const bounds = {
    minimum: [
      ...Array(6).fill(-2 * Math.PI),
      ...automatic ? [-2.5, -2.5, -2.5] : [],
      ...fitFov ? [Math.log(Math.tan(15 * Math.PI / 180))] : [],
      ...samples.map(() => Math.log(100))
    ],
    maximum: [
      ...Array(6).fill(2 * Math.PI),
      ...automatic ? [2.5, 2.5, 2.5] : [],
      ...fitFov ? [Math.log(Math.tan(65 * Math.PI / 180))] : [],
      ...samples.map(() => Math.log(20000))
    ]
  };
  let best = null;
  for (const start of [
    [0, Math.PI, 0],
    [Math.PI, 0, 0],
    [0, Math.PI, Math.PI / 2],
    [0, Math.PI, -Math.PI / 2]
  ]) {
    const fit = fitNonlinearModel([
      ...start,
      ...start,
      ...automatic ? [-15 / assumedSpacing, 0, -15 / assumedSpacing] : [],
      ...fitFov ? [Math.log(Math.tan(35 * Math.PI / 180))] : [],
      ...samples.map(() => Math.log(600))
    ], bounds, evaluate, automatic ? 1000 : 140);
    if (fit && fit.rank === fit.parameters.length && (!best || fit.error < best.error)) {
      best = fit;
      if (best.error < 0.00001) {
        break;
      }
    }
  }
  if (!best || best.error > 0.025) {
    return null;
  }
  const centers = centersFor(best.parameters);
  const pose = (eye) => {
    const rotation = best.parameters.slice(eye * 3, eye * 3 + 3);
    const columns = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1]
    ].map((v) => rotateHeadVector(v, rotation));
    const matrix = [0, 1, 2].flatMap((row) => columns.map((column) => column[row]));
    const origin = rotateHeadVector(localOrigins[eye], rotation);
    return {
      rotation: matrix,
      translation: centers[eye].map((v, axis) => v - origin[axis])
    };
  };
  return {
    first: pose(0),
    second: pose(1),
    horizontalFov: rig?.horizontalFov ?? 2 * Math.atan(tangentFor(best.parameters)) * 180 / Math.PI,
    ...automatic ? { assumedEyeSpacingMm: assumedSpacing } : {}
  };
}
function projectBinocularSceneGeometry(model, rays, width, height) {
  if (!finite2([width, height, model.horizontalFov]) || width <= 0 || height <= 0 || model.horizontalFov <= 5 || model.horizontalFov >= 150) {
    return null;
  }
  const first = transformRay(rays.first, model.first);
  const second = transformRay(rays.second, model.second);
  const intersection = first && second && intersectBinocularRays(first, second);
  if (!first || !second || !intersection || intersection.point[2] <= 0 || intersection.separation > 25) {
    return null;
  }
  const tangent = Math.tan(model.horizontalFov * Math.PI / 360);
  const position = [
    0.5 + intersection.point[0] / intersection.point[2] / (2 * tangent),
    0.5 + intersection.point[1] / intersection.point[2] / (2 * tangent * height / width)
  ];
  return finite2(position) ? {
    position,
    point: intersection.point,
    separation: intersection.separation,
    vergenceDegrees: intersection.angleDegrees,
    eyeDistance: Math.hypot(...intersection.point.map((value, axis) => value - (first.origin[axis] + second.origin[axis]) / 2))
  } : null;
}
function fingertipReferenceDistance(model, hold) {
  const distances = hold.pairs.flatMap((pair) => {
    if (!pair.rays) {
      return [];
    }
    const point = projectBinocularSceneGeometry(model, pair.rays, pair.width, pair.height);
    return point && Number.isFinite(point.eyeDistance) && point.eyeDistance > 0.000001 ? [point.eyeDistance] : [];
  });
  if (distances.length < 3 || distances.length * 2 < hold.pairs.length) {
    return null;
  }
  return median(distances);
}
function gazeAngle(a, b) {
  if (!finite2([...a, ...b])) {
    return Infinity;
  }
  const normA = Math.hypot(...a, 1);
  const normB = Math.hypot(...b, 1);
  const cosine = a[0] / normA * (b[0] / normB) + a[1] / normA * (b[1] / normB) + 1 / normA * (1 / normB);
  return Math.acos(Math.max(-1, Math.min(1, cosine)));
}
function eyeEvidenceIssue(eye) {
  if (!eye || !eye.valid || !eye.feature || !finite2([
    ...eye.feature,
    ...eye.secondEye ?? [],
    eye.timestamp,
    eye.confidence
  ]) || eye.confidence < 0 || eye.confidence > 1) {
    return { hint: eye?.reason || "Pupil unavailable.", canPause: false };
  }
  if (eye.confidence < MIN_EYE_CONFIDENCE) {
    return {
      hint: `Waiting for a clearer pupil (${Math.round(eye.confidence * 100)}%).`,
      canPause: true
    };
  }
  return null;
}
var sceneRegion = (p) => Math.min(2, Math.floor(p[1] * 3)) * 3 + Math.min(2, Math.floor(p[0] * 3));
function pairObservation(eyes, hand, delayMs, now) {
  return inspectPairObservation(eyes, hand, delayMs, now).pair;
}
function inspectPairObservation(eyes, hand, delayMs, now) {
  const reject = (hint) => ({
    pair: null,
    issue: { hint, canPause: false }
  });
  if (hand.landmarks.length !== 1) {
    return reject(hand.reason ?? "Waiting for a fresh scene frame and one hand.");
  }
  const joints = hand.landmarks[0];
  const tip = joints[8];
  if (joints.length !== 21 || !tip || joints.some((joint) => !finite2([joint.x, joint.y, joint.z]))) {
    return reject("Keep your fingertip inside the camera view.");
  }
  const result = inspectReferenceObservation(eyes, {
    scene: hand.scene,
    position: [tip.x, tip.y],
    kind: "hand",
    reason: hand.reason
  }, delayMs, now);
  if (result.pair) {
    result.pair.handedness = hand.handedness[0] ?? "Unknown";
  }
  return result;
}
function inspectReferenceObservation(eyes, reference, delayMs, now) {
  const reject = (hint) => ({
    pair: null,
    issue: { hint, canPause: false }
  });
  const { scene, position } = reference;
  if (!Number.isFinite(delayMs) || Math.abs(delayMs) > 500 || !Number.isFinite(now) || !finite2([scene.timestamp, scene.width, scene.height, scene.id]) || now - scene.timestamp < 0 || now - scene.timestamp > MAX_FRAME_AGE_MS + Math.max(0, -delayMs) || scene.width <= 0 || scene.height <= 0) {
    return reject(reference.reason ?? "Waiting for a fresh scene reference.");
  }
  if (!position || !finite2(position) || position.some((v) => v < 0 || v > 1)) {
    return reject(reference.reason ?? (reference.kind === "hand" ? "Keep your fingertip inside the camera view." : "Keep the marker inside the camera view."));
  }
  const targetTime = scene.timestamp - delayMs;
  const eye = eyes.reduce((best, value) => !best || Math.abs(value.timestamp - targetTime) < Math.abs(best.timestamp - targetTime) ? value : best, null);
  const issue = eyeEvidenceIssue(eye);
  if (issue) {
    return { pair: null, issue };
  }
  if (!eye?.feature) {
    return reject("Pupil unavailable.");
  }
  if (now - eye.timestamp < 0 || now - eye.timestamp > MAX_FRAME_AGE_MS + Math.abs(delayMs)) {
    return reject("Waiting for a fresh eye frame.");
  }
  if (Math.abs(eye.timestamp - targetTime) > MAX_PAIR_SKEW_MS) {
    return reject("Camera frames are out of sync.");
  }
  return {
    issue: null,
    pair: {
      eyeId: eye.id,
      sceneId: scene.id,
      eyeTimestamp: eye.timestamp,
      sceneTimestamp: scene.timestamp,
      feature: eye.feature,
      ...eye.secondEye ? { secondEye: eye.secondEye } : {},
      ...eye.rays ? { rays: eye.rays } : {},
      target: [...position],
      handedness: reference.kind,
      width: scene.width,
      height: scene.height
    }
  };
}
function createCollector(mode, targets) {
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
    movementSince: null
  };
}
function collectorTargets(c) {
  return c.targets ?? (c.mode === "calibration" ? CALIBRATION_TARGETS : VALIDATION_TARGETS);
}
function clearHold(c) {
  c.pending = [];
  c.settling = [];
  c.anchor = null;
  c.paused = false;
  c.pauseStartedAt = undefined;
  c.pausedAt = undefined;
  c.heldDurationMs = 0;
  c.recoveryLimitMs = MAX_HAND_GAP_MS;
  c.movementSince = null;
}
function lockCalibrationPoint(c) {
  c.armed = true;
  clearHold(c);
}
function repeatCollectedPoint(c, index) {
  const hold = c.holds[index];
  if (!hold) {
    return;
  }
  const targets = collectorTargets(c);
  c.holds = c.holds.filter((_, i) => i !== index);
  c.targetOverride = targets.find((p) => sceneRegion(p) === hold.region) ?? null;
  c.armed = false;
  c.candidate = null;
  clearHold(c);
}
var median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
function aggregate(pairs) {
  const feature = [0, 1].map((axis) => median(pairs.map((p) => p.feature[axis])));
  const target = [0, 1].map((axis) => median(pairs.map((p) => p.target[axis])));
  const secondEye = pairs.every((pair) => pair.secondEye) ? [0, 1].map((axis) => median(pairs.map((pair) => pair.secondEye[axis]))) : undefined;
  return {
    region: sceneRegion(target),
    feature,
    target,
    pairs: [...pairs],
    ...secondEye ? { secondEye } : {}
  };
}
function pairedEyeMovement(first, second) {
  return Math.max(gazeAngle(first.feature, second.feature), first.secondEye && second.secondEye ? gazeAngle(first.secondEye, second.secondEye) : 0);
}
function settleBinocularHold(c, pair) {
  c.settling = [...c.settling, pair].filter((sample) => pair.sceneTimestamp - sample.sceneTimestamp <= 2 * HOLD_SETTLE_MS).slice(-32);
  if (c.settling.length < 3 || pair.sceneTimestamp - c.settling[0].sceneTimestamp < HOLD_SETTLE_MS) {
    return null;
  }
  const center = aggregate(c.settling);
  const stable = c.settling.filter((sample) => pairedEyeMovement(sample, center) <= MAX_EYE_MOVEMENT_RAD && pointDistance(sample.target, center.target) <= MAX_FINGERTIP_MOVEMENT);
  if (stable.length < 3 || stable.length < MIN_HOLD_INLIER_FRACTION * c.settling.length || stable.at(-1) !== pair || pair.sceneTimestamp - stable[0].sceneTimestamp < HOLD_SETTLE_MS) {
    return null;
  }
  c.settling = [];
  return {
    ...stable[0],
    feature: center.feature,
    secondEye: center.secondEye,
    target: center.target
  };
}
function assessHold(window, observedMs, selectStablePairs, inlierRadius = 2) {
  const samples = window.map(({ pair }) => pair);
  const center = aggregate(samples);
  let pairs = samples;
  let hasConsensus = true;
  let latestIsStable = true;
  if (selectStablePairs) {
    pairs = [];
    observedMs = 0;
    let previousIsStable = false;
    for (const { pair, observedMs: interval } of window) {
      const stable = pairedEyeMovement(pair, center) <= inlierRadius * MAX_EYE_SCATTER_RAD && pointDistance(pair.target, center.target) <= inlierRadius * MAX_FINGERTIP_SCATTER;
      if (stable) {
        pairs.push(pair);
        if (previousIsStable) {
          observedMs += interval;
        }
      }
      previousIsStable = stable;
    }
    hasConsensus = pairs.length >= MIN_HOLD_INLIER_FRACTION * samples.length;
    latestIsStable = previousIsStable;
  }
  const hold = pairs.length > 0 && pairs.length < samples.length ? aggregate(pairs) : { ...center, pairs };
  const scatter = (error) => pairs.length ? Math.sqrt(pairs.reduce((sum, pair) => sum + error(pair) ** 2, 0) / pairs.length) : Infinity;
  return {
    hold,
    observedMs,
    hasConsensus,
    latestIsStable,
    fingerSteady: scatter((pair) => pointDistance(pair.target, hold.target)) <= MAX_FINGERTIP_SCATTER,
    gazeSteady: scatter((pair) => pairedEyeMovement(pair, hold)) <= MAX_EYE_SCATTER_RAD
  };
}
function recentHoldStart(samples) {
  let span = 0;
  for (let start = samples.length - 2;start >= 0; start--) {
    span += samples[start + 1].observedMs;
    if (samples.length - start >= MIN_HOLD_SAMPLES && span >= MIN_HOLD_DURATION_MS) {
      return start;
    }
  }
  return 0;
}
function isSteadyHold(stability) {
  return stability.hasConsensus && stability.gazeSteady && stability.fingerSteady;
}
function canSaveHold(stability) {
  return isSteadyHold(stability) && stability.latestIsStable && stability.hold.pairs.length >= MIN_HOLD_SAMPLES && stability.observedMs >= MIN_HOLD_DURATION_MS;
}
function collectPair(c, pair, missingTimestamp, evidenceHint, recoveryLimitMs = MAX_HAND_GAP_MS, referenceTimestamp) {
  let referenceInterval = 0;
  if (referenceTimestamp !== undefined && Number.isFinite(referenceTimestamp) && referenceTimestamp > (c.lastReferenceTimestamp ?? -Infinity)) {
    referenceInterval = referenceTimestamp - (c.lastReferenceTimestamp ?? referenceTimestamp);
    c.lastReferenceTimestamp = referenceTimestamp;
  }
  const targets = collectorTargets(c);
  const required = targets.length || 1;
  const target = c.targetOverride ?? targets[c.holds.length] ?? null;
  const limit = c.armed ? recoveryLimitMs : MAX_HAND_GAP_MS;
  const recovering = !!c.candidate && missingTimestamp !== undefined && missingTimestamp >= c.lastTimestamp - MAX_PAIR_SKEW_MS && missingTimestamp - c.lastTimestamp <= limit;
  const available = pair ?? (recovering ? c.candidate : null);
  const nearTarget = !!available && (c.freeTarget || !!target && (c.regionTarget ? sceneRegion(available.target) === sceneRegion(target) : Math.hypot((available.target[0] - target[0]) * available.width, (available.target[1] - target[1]) * available.height) <= Math.min(available.width, available.height) * 0.1));
  const regionHint = c.regionTarget ? "highlighted section" : "ring";
  const useRollingHold = c.binocular || c.regionTarget === true;
  let hint = c.armed ? "Hold steady." : `Place fingertip in the ${regionHint}.`;
  let saved = false;
  let addedSample = false;
  if (!pair) {
    if (recovering) {
      c.paused = true;
      c.pauseStartedAt = Math.min(c.pauseStartedAt ?? Infinity, missingTimestamp);
      c.pausedAt = Math.max(c.pausedAt ?? -Infinity, missingTimestamp, c.lastTimestamp);
      c.recoveryLimitMs = limit;
      hint = evidenceHint ?? "Reacquiring hand…";
    } else {
      clearHold(c);
      c.candidate = null;
      hint = evidenceHint ?? "Waiting for eye and hand.";
    }
  } else if (pair.eyeId > c.lastEyeId && pair.sceneId > c.lastSceneId) {
    const previousTimestamp = c.lastTimestamp;
    const gap = pair.sceneTimestamp - previousTimestamp;
    c.lastTimestamp = pair.sceneTimestamp;
    c.lastEyeId = pair.eyeId;
    c.lastSceneId = pair.sceneId;
    c.candidate = pair;
    if (c.automatic && nearTarget && !c.armed && c.holds.length < required) {
      lockCalibrationPoint(c);
    }
    if (!c.armed) {
      clearHold(c);
      hint = nearTarget ? "Look at your fingertip. Press Space to lock." : `Keep your fingertip in the ${regionHint}.`;
    } else {
      if (gap > (c.paused ? c.recoveryLimitMs : MAX_HAND_GAP_MS)) {
        clearHold(c);
      }
      const fingerMoved = !!c.anchor && pointDistance(c.anchor.target, pair.target) > MAX_FINGERTIP_MOVEMENT;
      const gazeMoved = !!c.anchor && pairedEyeMovement(c.anchor, pair) > MAX_EYE_MOVEMENT_RAD;
      if (!nearTarget || fingerMoved || gazeMoved) {
        if (!nearTarget) {
          c.settling = [];
        }
        c.movementSince ??= pair.sceneTimestamp;
        c.paused = true;
        hint = gazeMoved ? "Gaze readings shifted. Hold steady…" : "Fingertip readings shifted. Hold steady…";
        if (pair.sceneTimestamp - c.movementSince >= 200) {
          clearHold(c);
          if (nearTarget) {
            if (pair.secondEye) {
              c.settling = [pair];
            } else {
              c.anchor = pair;
            }
            hint = "Settling gaze and fingertip…";
          } else {
            c.paused = true;
            hint = `Keep your fingertip in the ${regionHint}.`;
          }
        }
      } else {
        c.movementSince = null;
        if (!c.anchor) {
          c.anchor = pair.secondEye ? settleBinocularHold(c, pair) : pair;
          hint = "Settling gaze and fingertip…";
        }
        if (c.anchor && pair.sceneTimestamp - c.anchor.sceneTimestamp >= HOLD_SETTLE_MS) {
          let observedMs = 0;
          if (c.pending.length) {
            if (!c.paused) {
              observedMs = gap;
            } else if (referenceInterval > 0) {
              let resumedInterval = referenceInterval < gap ? referenceInterval : 0;
              if (c.pausedAt !== undefined) {
                resumedInterval = pair.sceneTimestamp - c.pausedAt;
              }
              if (useRollingHold && gap <= MAX_BRIEF_HOLD_GAP_MS && c.pauseStartedAt !== undefined && c.pauseStartedAt < pair.sceneTimestamp) {
                const timeBeforePause = c.pauseStartedAt - previousTimestamp;
                resumedInterval = Math.max(resumedInterval, timeBeforePause);
              }
              observedMs = Math.max(0, Math.min(resumedInterval, referenceInterval, gap, MAX_HOLD_RESUME_CREDIT_MS));
            }
          }
          c.pending.push({ pair, observedMs });
          c.heldDurationMs += observedMs;
          addedSample = true;
          if (useRollingHold) {
            while (c.pending.length > MAX_HOLD_WINDOW_SAMPLES || pair.sceneTimestamp - c.pending[0].pair.sceneTimestamp > MAX_HOLD_WINDOW_MS) {
              c.heldDurationMs -= c.pending.shift().observedMs;
            }
            c.heldDurationMs -= c.pending[0].observedMs;
            c.pending[0].observedMs = 0;
          }
        }
        c.paused = false;
        c.pauseStartedAt = undefined;
        c.pausedAt = undefined;
      }
    }
  }
  let sampleCount = c.pending.length;
  let observedMs = c.heldDurationMs;
  let progressLimit = 0.99;
  const enoughRawEvidence = sampleCount >= MIN_HOLD_SAMPLES && observedMs >= MIN_HOLD_DURATION_MS;
  if (sampleCount && (useRollingHold || addedSample && enoughRawEvidence)) {
    let stability = assessHold(c.pending, observedMs, useRollingHold);
    if (addedSample && enoughRawEvidence && useRollingHold && c.mode === "calibration" && !canSaveHold(stability)) {
      const start = recentHoldStart(c.pending);
      if (start > 0) {
        const recent = assessHold(c.pending.slice(start), 0, true);
        if (canSaveHold(recent)) {
          stability = recent;
        }
      }
      if (stability.hasConsensus && stability.latestIsStable && (!stability.gazeSteady || !stability.fingerSteady)) {
        const tight = assessHold(c.pending, 0, true, 1);
        if (canSaveHold(tight)) {
          stability = tight;
        }
      }
    }
    sampleCount = stability.hold.pairs.length;
    observedMs = stability.observedMs;
    if (!isSteadyHold(stability) || !stability.latestIsStable) {
      progressLimit = UNSTEADY_HOLD_PROGRESS_LIMIT;
    }
    if (addedSample && enoughRawEvidence) {
      if (!isSteadyHold(stability)) {
        hint = stability.gazeSteady && stability.hasConsensus ? "Fingertip readings are unstable. Hold steady." : "Waiting for steadier eye and fingertip readings.";
        if (!useRollingHold) {
          clearHold(c);
          sampleCount = observedMs = 0;
        }
      } else if (canSaveHold(stability)) {
        c.holds.push(c.mode === "validation" && useRollingHold ? aggregate(c.pending.map(({ pair }) => pair)) : stability.hold);
        c.targetOverride = null;
        saved = true;
        c.armed = false;
        hint = "Point saved.";
        clearHold(c);
      } else if (sampleCount >= MIN_HOLD_SAMPLES && stability.latestIsStable) {
        hint = "Samples received. Keep holding for more steady tracking time.";
      } else {
        hint = "Collecting more steady readings…";
      }
    }
  }
  let status = "waiting";
  if (saved) {
    status = "saved";
  } else if (c.armed) {
    if (!pair || c.paused || !nearTarget) {
      status = "paused";
    } else {
      status = c.pending.length ? "capturing" : "settling";
    }
  }
  return {
    complete: c.holds.length >= required,
    progress: saved ? 1 : Math.min(progressLimit, sampleCount / MIN_HOLD_SAMPLES, observedMs / MIN_HOLD_DURATION_MS),
    hint,
    holds: c.holds,
    armed: c.armed,
    status,
    samples: saved ? c.holds.at(-1).pairs.length : sampleCount,
    canLock: !c.armed && c.holds.length < required && (c.allowEarlyLock === true || nearTarget && (c.freeTarget || target === (c.targetOverride ?? targets[c.holds.length]))),
    target: c.targetOverride ?? targets[c.holds.length] ?? null
  };
}
function terms(p, model) {
  const [x, y] = p;
  return model === "quadratic" ? [1, x, y, x * x, x * y, y * y] : [1, x, y];
}
function leastSquares(rows, values) {
  const n = rows.length;
  const columns = rows[0]?.length ?? 0;
  if (!columns || n < columns) {
    return null;
  }
  const q = [];
  const r = Array.from({ length: columns }, () => Array(columns).fill(0));
  for (let j = 0;j < columns; j++) {
    const v = rows.map((row) => row[j]);
    for (let pass = 0;pass < 2; pass++) {
      for (let i = 0;i < j; i++) {
        const projection = q[i].reduce((sum, x, k) => sum + x * v[k], 0);
        r[i][j] += projection;
        for (let k = 0;k < n; k++) {
          v[k] -= projection * q[i][k];
        }
      }
    }
    r[j][j] = Math.hypot(...v);
    if (r[j][j] < 0.000001 * Math.sqrt(n)) {
      return null;
    }
    q.push(v.map((x) => x / r[j][j]));
  }
  const coefficients = values.map((targets) => {
    const a = q.map((col) => col.reduce((sum, x, i) => sum + x * targets[i], 0));
    for (let i = columns - 1;i >= 0; i--) {
      for (let j = i + 1;j < columns; j++) {
        a[i] -= r[i][j] * a[j];
      }
      a[i] /= r[i][i];
    }
    return a;
  });
  return coefficients.every(finite2) ? coefficients : null;
}
function solve(holds, model) {
  const n = holds.length;
  const columns = model === "quadratic" ? 6 : 3;
  if (n <= columns || holds.some((h) => !finite2([...h.feature, ...h.target]))) {
    return null;
  }
  const mean = [0, 1].map((axis) => holds.reduce((sum, h) => sum + h.feature[axis], 0) / n);
  const scale = [0, 1].map((axis) => Math.sqrt(holds.reduce((sum, h) => sum + (h.feature[axis] - mean[axis]) ** 2, 0) / n));
  if (scale.some((s) => s < 0.002)) {
    return null;
  }
  const features = holds.map((h) => [
    (h.feature[0] - mean[0]) / scale[0],
    (h.feature[1] - mean[1]) / scale[1]
  ]);
  if (model === "projective") {
    const rows = features.flatMap(([x, y], i) => {
      const [u, v] = holds[i].target;
      return [
        [1, x, y, 0, 0, 0, -u * x, -u * y],
        [0, 0, 0, 1, x, y, -v * x, -v * y]
      ];
    });
    const solution = leastSquares(rows, [holds.flatMap((h) => h.target)])?.[0];
    if (!solution) {
      return null;
    }
    const denominator = [solution[6], solution[7]];
    const xs = features.map((p) => p[0]);
    const ys = features.map((p) => p[1]);
    for (const x of [Math.min(...xs), Math.max(...xs)]) {
      for (const y of [Math.min(...ys), Math.max(...ys)]) {
        if (1 + denominator[0] * x + denominator[1] * y < 0.05) {
          return null;
        }
      }
    }
    return {
      model,
      mean,
      scale,
      denominator,
      coefficients: [solution.slice(0, 3), solution.slice(3, 6)]
    };
  }
  const coefficients = leastSquares(features.map((p) => terms(p, model)), [0, 1].map((axis) => holds.map((h) => h.target[axis])));
  if (!coefficients) {
    return null;
  }
  return { model, mean, scale, coefficients };
}
function mapSceneGaze(calibration, feature, secondEye, rays, width, height) {
  if (calibration.geometry) {
    return rays && width && height ? projectBinocularSceneGeometry(calibration.geometry, rays, width, height)?.position ?? null : null;
  }
  if (calibration.binocular) {
    return mapBinocularGaze(calibration.binocular, feature, secondEye);
  }
  if (!finite2(feature)) {
    return null;
  }
  const normalized = [
    (feature[0] - calibration.mean[0]) / calibration.scale[0],
    (feature[1] - calibration.mean[1]) / calibration.scale[1]
  ];
  const row = terms(normalized, calibration.model);
  let divisor = 1;
  if (calibration.model === "projective") {
    if (!calibration.denominator || !finite2(calibration.denominator)) {
      return null;
    }
    divisor += calibration.denominator[0] * normalized[0] + calibration.denominator[1] * normalized[1];
    if (!Number.isFinite(divisor) || divisor < 0.000001) {
      return null;
    }
  }
  const p = calibration.coefficients.map((c) => c.reduce((sum, v, i) => sum + v * row[i], 0) / divisor);
  return finite2(p) ? p : null;
}
function summarizeErrors(errors) {
  return {
    rms: Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length),
    maximum: Math.max(...errors),
    errors
  };
}
function trainingError(holds, fit) {
  return summarizeErrors(holds.map((hold) => {
    const position = mapSceneGaze(fit, hold.feature);
    return position ? pointDistance(position, hold.target) : Infinity;
  }));
}
function crossValidate(holds, model) {
  return summarizeErrors(holds.map((hold, index) => {
    const fit = solve(holds.filter((_, i) => i !== index), model);
    const position = fit && mapSceneGaze(fit, hold.feature);
    return position ? pointDistance(position, hold.target) : Infinity;
  }));
}
function fitSceneCalibration(holds) {
  return inspectSceneCalibration(holds).calibration;
}
function inspectSceneCalibration(holds, sweep = [], rig, horizontalFov, { fixedDistance = false } = {}) {
  const failure = (reason) => ({
    calibration: null,
    reason,
    retryIndex: null,
    rms: null,
    maximum: null,
    pointErrors: []
  });
  if (holds.some((h) => !finite2([...h.target, ...h.feature]))) {
    return failure("Invalid camera or gaze coordinates. Reconnect the cameras.");
  }
  const binocular = holds.some((hold) => hold.secondEye);
  const required = fixedDistance ? FIVE_POINT_CALIBRATION_TARGETS.length : 9;
  const twoPasses = binocular && !fixedDistance && holds.length === 2 * required;
  const targetRegions = new Set(holds.slice(0, required).map((h) => h.region));
  if (holds.length !== required && !twoPasses || targetRegions.size !== required || twoPasses && new Set(holds.slice(required).map((h) => h.region)).size !== required || fixedDistance && (!binocular || !FIVE_POINT_CALIBRATION_TARGETS.every((target) => targetRegions.has(sceneRegion(target)))) || holds.some((h) => h.region !== sceneRegion(h.target))) {
    return failure(fixedDistance ? "Scene coverage is incomplete. Capture the center and all four corners." : "Scene coverage is incomplete. Follow all nine ring positions.");
  }
  const min = [0, 1].map((axis) => Math.min(...holds.map((h) => h.target[axis])));
  const max = [0, 1].map((axis) => Math.max(...holds.map((h) => h.target[axis])));
  if (max[0] - min[0] < 0.5 || max[1] - min[1] < 0.5) {
    return failure("Scene coverage is too small. Spread the points across the view.");
  }
  if (binocular) {
    const fit = fitBinocularMapping(holds, holds.map(({ region }) => String(region)), {
      fixedDistance,
      requireDepthVariation: !fixedDistance,
      extraSamples: fixedDistance ? [] : sweep,
      centerGroup: String(fixedDistance ? sceneRegion(FIVE_POINT_CALIBRATION_TARGETS[0]) : holds[0].region)
    });
    const coefficients = fitAffineMapping(holds);
    if (!fit || !coefficients) {
      return failure(fixedDistance ? "Could not fit both eyes. Check the eye models and spread the targets across the scene." : "Could not fit both eyes. Check the eye models and repeat at two distinct distances.");
    }
    const maximum = Math.max(...fit.training);
    const candidate = {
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
      maxValidationError: Math.max(...fit.heldOut)
    };
    if (holds.length === 9 && sweep.length >= 3 && holds.every((hold) => hold.pairs.length && hold.pairs.every((pair) => pair.rays)) && sweep.every((pair) => pair.rays)) {
      const representative = holds.map((hold) => {
        const ray = (name, field) => [0, 1, 2].map((axis) => median(hold.pairs.map((pair) => pair.rays[name][field][axis])));
        return {
          ...hold.pairs[0],
          target: hold.target,
          rays: {
            first: {
              origin: ray("first", "origin"),
              direction: ray("first", "direction")
            },
            second: {
              origin: ray("second", "origin"),
              direction: ray("second", "direction")
            }
          }
        };
      });
      const geometric = fitBinocularSceneGeometry([...representative, ...sweep], rig, horizontalFov);
      const training = geometric && representative.map((sample) => {
        const result = projectBinocularSceneGeometry(geometric, sample.rays, sample.width, sample.height);
        return result ? pointDistance(result.position, sample.target) : Infinity;
      });
      const sweepDepths = geometric && sweep.map((sample) => projectBinocularSceneGeometry(geometric, sample.rays, sample.width, sample.height)?.point[2] ?? NaN);
      const variedDepth = sweepDepths && sweepDepths.every(Number.isFinite) && Math.max(...sweepDepths) >= 1.15 * Math.min(...sweepDepths);
      if (geometric && training && variedDepth && Math.max(...training) <= MAX_CALIBRATION_POINT_ERROR) {
        const heldOut = representative.map((sample, index) => {
          const trainingSamples = representative.filter((_, i) => i !== index);
          const folded = fitBinocularSceneGeometry(holds[index].region === sceneRegion([0.5, 0.5]) ? trainingSamples : [...trainingSamples, ...sweep], rig, horizontalFov);
          const result = folded && projectBinocularSceneGeometry(folded, sample.rays, sample.width, sample.height);
          return result ? pointDistance(result.position, sample.target) : Infinity;
        });
        const rms = Math.sqrt(heldOut.reduce((sum, value) => sum + value ** 2, 0) / heldOut.length);
        if (Number.isFinite(rms) && rms <= MAX_CALIBRATION_RMS && rms <= fit.validationRms + 0.005 && Math.max(...heldOut) <= MAX_CALIBRATION_POINT_ERROR) {
          candidate.geometry = geometric;
          candidate.trainingRms = Math.sqrt(training.reduce((sum, value) => sum + value ** 2, 0) / training.length);
          candidate.maxTrainingError = Math.max(...training);
          candidate.crossValidationRms = rms;
          candidate.maxValidationError = Math.max(...heldOut);
        }
      }
    }
    if (maximum > MAX_CALIBRATION_POINT_ERROR) {
      const retryIndex = holds.length === required ? fit.training.indexOf(maximum) : null;
      const reason = retryIndex === null ? "The paired holds were inconsistent. Repeat calibration at two steady viewing distances." : `Refine ${sceneRegionLabel(holds[retryIndex].region).toLowerCase()}. The other ${required - 1} points are saved.`;
      return {
        ...failure(reason),
        previewCalibration: candidate,
        retryIndex,
        rms: fit.trainingRms,
        maximum,
        pointErrors: fit.training
      };
    }
    return {
      calibration: candidate,
      reason: "",
      retryIndex: null,
      rms: fit.validationRms,
      maximum: candidate.maxValidationError,
      pointErrors: fit.heldOut
    };
  }
  const candidates = ["affine", "projective", "quadratic"].flatMap((model) => {
    const fit = solve(holds, model);
    return fit ? [
      {
        fit,
        error: crossValidate(holds, model),
        training: trainingError(holds, fit)
      }
    ] : [];
  });
  const usable = candidates.filter((c) => Number.isFinite(c.training.rms));
  const acceptable = usable.filter((c) => c.training.rms <= MAX_CALIBRATION_RMS && c.training.maximum <= MAX_CALIBRATION_POINT_ERROR);
  const pool = acceptable.length ? acceptable : usable;
  let selected = pool[0];
  for (const candidate of pool.slice(1)) {
    if (selected.error.rms > 0.000001 && candidate.error.rms < selected.error.rms * 0.9) {
      selected = candidate;
    }
  }
  if (!selected) {
    return failure("Eye gaze did not span two directions. Rebuild the eye model.");
  }
  const { fit, error, training } = selected;
  const candidate = {
    ...fit,
    trainingRms: training.rms,
    maxTrainingError: training.maximum,
    crossValidationRms: error.rms,
    maxValidationError: error.maximum,
    bounds: { min, max },
    holds: [...holds]
  };
  if (training.maximum <= MAX_CALIBRATION_POINT_ERROR) {
    return {
      calibration: candidate,
      reason: "",
      retryIndex: null,
      rms: error.rms,
      maximum: error.maximum,
      pointErrors: error.errors
    };
  }
  const retryIndex = training.errors.indexOf(training.maximum);
  const retryLabel = sceneRegionLabel(holds[retryIndex].region).toLowerCase();
  return {
    calibration: null,
    previewCalibration: candidate,
    reason: `Refine ${retryLabel}. The other eight points are saved.`,
    retryIndex,
    rms: training.rms,
    maximum: training.maximum,
    pointErrors: training.errors
  };
}
function validateSceneCalibration(calibration, holds, offset = [0, 0], horizontalFov) {
  if (holds.length < 5 || !finite2(offset)) {
    return null;
  }
  let normalized = 0;
  let pixels = 0;
  let maxNormalizedError = 0;
  let maxPixelError = 0;
  let angularSquared = 0;
  let maxAngular = 0;
  const useAngular = typeof horizontalFov === "number" && Number.isFinite(horizontalFov) && horizontalFov > 0 && horizontalFov < 180;
  const points = [];
  const residuals = [];
  for (const [index, h] of holds.entries()) {
    if (!h.pairs.length) {
      return null;
    }
    let holdNormalized = 0;
    let holdPixels = 0;
    const delta = [0, 0];
    const pixelDelta = [0, 0];
    const target = [0, 0];
    for (const pair of h.pairs) {
      const mapped = mapSceneGaze(calibration, pair.feature, pair.secondEye, pair.rays, pair.width, pair.height);
      if (!mapped || !finite2(mapped) || !finite2(pair.target) || !finite2([pair.width, pair.height]) || pair.width <= 0 || pair.height <= 0) {
        return null;
      }
      const rawDelta = [
        mapped[0] + offset[0] - pair.target[0],
        mapped[1] + offset[1] - pair.target[1]
      ];
      const error = Math.hypot(...rawDelta);
      const pixelError = Math.hypot(rawDelta[0] * pair.width, rawDelta[1] * pair.height);
      const weight = 1 / h.pairs.length;
      if (useAngular) {
        const focal = 0.5 / Math.tan(horizontalFov * Math.PI / 360);
        const ray = (point) => [
          (point[0] - 0.5) / focal,
          (point[1] - 0.5) * (pair.height / pair.width) / focal,
          1
        ];
        const first = ray(pair.target);
        const second = ray([mapped[0] + offset[0], mapped[1] + offset[1]]);
        const cosine = (first[0] * second[0] + first[1] * second[1] + 1) / (Math.hypot(...first) * Math.hypot(...second));
        const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
        angularSquared += angle ** 2 * weight / holds.length;
        maxAngular = Math.max(maxAngular, angle);
      }
      holdNormalized += error ** 2 * weight;
      holdPixels += pixelError ** 2 * weight;
      maxNormalizedError = Math.max(maxNormalizedError, error);
      maxPixelError = Math.max(maxPixelError, pixelError);
      delta[0] += rawDelta[0] * weight;
      delta[1] += rawDelta[1] * weight;
      pixelDelta[0] += rawDelta[0] * pair.width * weight;
      pixelDelta[1] += rawDelta[1] * pair.height * weight;
      target[0] += pair.target[0] * weight;
      target[1] += pair.target[1] * weight;
      residuals.push({ delta: rawDelta, weight: weight / holds.length });
    }
    normalized += holdNormalized;
    pixels += holdPixels;
    points.push({
      index,
      target,
      position: [target[0] + delta[0], target[1] + delta[1]],
      delta,
      pixelDelta,
      normalizedError: Math.sqrt(holdNormalized),
      pixelError: Math.sqrt(holdPixels)
    });
  }
  const normalizedRms = Math.sqrt(normalized / holds.length);
  const passed = normalizedRms <= MAX_CALIBRATION_RMS && maxNormalizedError <= MAX_CALIBRATION_POINT_ERROR;
  let suggestedOffset = null;
  let retryIndex = null;
  if (!passed) {
    const bias = [0, 0];
    for (const point of points) {
      bias[0] += point.delta[0] / points.length;
      bias[1] += point.delta[1] / points.length;
    }
    const centeredErrors = residuals.map((point) => pointDistance(point.delta, bias));
    const centeredRms = Math.sqrt(centeredErrors.reduce((sum, e, index) => sum + e ** 2 * residuals[index].weight, 0));
    const candidate = [offset[0] - bias[0], offset[1] - bias[1]];
    if (centeredRms <= MAX_CALIBRATION_RMS && centeredRms <= normalizedRms * 0.5 && Math.max(...centeredErrors) <= MAX_CALIBRATION_POINT_ERROR && candidate.every((v) => Number.isFinite(v) && Math.abs(v) <= 1)) {
      suggestedOffset = candidate;
    } else {
      const worst = points.reduce((a, b) => a.normalizedError > b.normalizedError ? a : b);
      const remaining = points.filter((point) => point !== worst);
      const remainingRms = Math.sqrt(remaining.reduce((sum, point) => sum + point.normalizedError ** 2, 0) / remaining.length);
      if (remainingRms <= MAX_CALIBRATION_RMS && remaining.every((point) => point.normalizedError <= MAX_CALIBRATION_POINT_ERROR)) {
        retryIndex = worst.index;
      }
    }
  }
  return {
    ...useAngular ? {
      angularRmsDegrees: Math.sqrt(angularSquared),
      maxAngularDegrees: maxAngular
    } : {},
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
    retryIndex
  };
}

// ../frontend/apps/web/src/features/scene-eye-tracking/one-point-calibration.ts
function fitOnePointCalibration(hold, previous, gain, orientation = {
  eye: DEFAULT_CAMERA_TRANSFORM,
  scene: DEFAULT_CAMERA_TRANSFORM
}) {
  const pair = hold.pairs[0];
  if (!pair || pair.width <= 0 || pair.height <= 0 || [...hold.feature, ...hold.target, pair.width, pair.height].some((v) => !Number.isFinite(v))) {
    return null;
  }
  const gains = gain ?? [0.5, 0.5 * pair.width / pair.height];
  if (gains.some((v) => !Number.isFinite(v) || Math.abs(v) < 0.01 || Math.abs(v) > 4)) {
    return null;
  }
  const mapped = previous && mapSceneGaze(previous, hold.feature);
  if (previous && mapped) {
    return {
      calibration: {
        ...previous,
        method: "one-point",
        onePoint: { basis: "previous", gain: gains, orientation },
        holds: [hold]
      },
      offset: [hold.target[0] - mapped[0], hold.target[1] - mapped[1]]
    };
  }
  return {
    calibration: {
      model: "affine",
      method: "one-point",
      onePoint: { basis: "projection", gain: gains, orientation },
      mean: [...hold.feature],
      scale: [1, 1],
      coefficients: [
        [hold.target[0], -gains[0], 0],
        [hold.target[1], 0, gains[1]]
      ],
      crossValidationRms: null,
      maxValidationError: null,
      bounds: { min: [...hold.target], max: [...hold.target] },
      holds: [hold]
    },
    offset: [0, 0]
  };
}

// ../frontend/apps/web/src/features/scene-eye-tracking/scene-session.ts
function hasCurrentAccuracyCheck(state) {
  return !!state.validation?.passed && state.offset.every((value, index) => value === (state.validation?.offset?.[index] ?? 0));
}
function canUseSceneCalibration(state) {
  return !!state.calibration && (hasCurrentAccuracyCheck(state) || state.method === "one-point" || !!state.reusedCalibration);
}

class SceneSession {
  eyeLossRecoveryMs;
  options;
  horizontalFov;
  setHorizontalFov(value) {
    if (value === this.horizontalFov) {
      return;
    }
    this.horizontalFov = value;
    if (this.snapshot.calibration?.geometry) {
      this.invalidate("Scene camera field of view changed. Calibrate again.");
      return;
    }
    const validation = this.snapshot.validation;
    if (validation?.angularRmsDegrees !== undefined) {
      this.update({
        validation: {
          ...validation,
          angularRmsDegrees: undefined,
          maxAngularDegrees: undefined
        },
        notice: "Camera field of view changed. Check accuracy again for updated angles."
      });
    }
  }
  snapshot = {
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
    fitFailure: null
  };
  eyes = [];
  collector = null;
  listeners = new Set;
  lastHandId = -1;
  lastMeasuredEyeId = -1;
  continuityAfter = -Infinity;
  lastGoodEyeTimestamp = -Infinity;
  pendingHands = [];
  scenes = [];
  captureBaseline = null;
  previousMapping = null;
  nearHolds = [];
  depthSweepPairs = [];
  validDepthSweepPairs = null;
  depthSweepDone = false;
  eyeMovementSince = null;
  orientation = {
    eye: DEFAULT_CAMERA_TRANSFORM,
    scene: DEFAULT_CAMERA_TRANSFORM
  };
  constructor(method = "hand", eyeLossRecoveryMs = 0, options = {}) {
    this.eyeLossRecoveryMs = eyeLossRecoveryMs;
    this.options = options;
    this.snapshot.method = method;
  }
  getSnapshot = () => this.snapshot;
  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  update(next) {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach((fn) => fn());
  }
  canRecoverEyeAt(timestamp) {
    const limit = this.collector?.armed ? this.eyeLossRecoveryMs : Math.min(this.eyeLossRecoveryMs, MAX_HAND_GAP_MS);
    return !!this.collector && limit > 0 && timestamp - this.lastGoodEyeTimestamp <= limit;
  }
  addEye(eye, now = eye.timestamp) {
    if (this.eyes.at(-1)?.id === eye.id) {
      return;
    }
    this.eyes.push(eye);
    this.eyes = this.eyes.filter((value) => eye.timestamp - value.timestamp <= 3000).slice(-180);
    const issue = eyeEvidenceIssue(eye) ?? (this.snapshot.binocular && !eye.secondEye ? { hint: "Waiting for readings from both eyes.", canPause: true } : null);
    if (!issue) {
      this.lastGoodEyeTimestamp = Math.max(this.lastGoodEyeTimestamp, eye.timestamp);
    }
    const anchor = this.collector?.anchor;
    const moved = !!anchor && !issue && !!eye.feature && pairedEyeMovement({ feature: eye.feature, secondEye: eye.secondEye }, anchor) > MAX_EYE_MOVEMENT_RAD;
    if (!moved) {
      this.eyeMovementSince = null;
    }
    if (this.collector && issue?.canPause && eye.timestamp - this.lastGoodEyeTimestamp <= MAX_HAND_GAP_MS) {
      this.update({
        collection: collectPair(this.collector, null, eye.timestamp + this.snapshot.delayMs, issue.hint, MAX_HAND_RECOVERY_MS)
      });
    } else if (this.collector && issue) {
      const recovering = this.canRecoverEyeAt(eye.timestamp);
      this.continuityAfter = Math.max(this.continuityAfter, eye.timestamp);
      if (!recovering) {
        this.pendingHands = [];
      }
      this.update({
        collection: collectPair(this.collector, null, recovering ? eye.timestamp + this.snapshot.delayMs : undefined, issue.hint, this.eyeLossRecoveryMs)
      });
    } else if (this.collector && moved) {
      this.eyeMovementSince ??= eye.timestamp;
      const sustained = eye.timestamp - this.eyeMovementSince >= 200;
      if (sustained) {
        this.continuityAfter = Math.max(this.continuityAfter, eye.timestamp);
        this.pendingHands = [];
      }
      this.update({
        collection: collectPair(this.collector, null, sustained ? undefined : eye.timestamp + this.snapshot.delayMs, "Gaze readings shifted. Hold steady…", MAX_HAND_RECOVERY_MS)
      });
    }
    this.drainHands(now);
  }
  invalidate(reason = "Camera or eye setup changed. Load a saved profile or calibrate.") {
    const hadMapping = !!this.snapshot.calibration || !!this.snapshot.capture;
    this.collector = null;
    this.nearHolds = [];
    this.depthSweepPairs = [];
    this.validDepthSweepPairs = null;
    this.depthSweepDone = false;
    this.eyes = [];
    this.lastHandId = -1;
    this.lastMeasuredEyeId = -1;
    this.continuityAfter = -Infinity;
    this.lastGoodEyeTimestamp = -Infinity;
    this.pendingHands = [];
    this.scenes = [];
    this.previousMapping = null;
    this.captureBaseline = null;
    this.eyeMovementSince = null;
    this.update({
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
      reusedCalibration: false
    });
  }
  restoreCalibration(profile) {
    if (this.snapshot.capture || !!profile.calibration.binocular !== !!this.snapshot.binocular) {
      return;
    }
    this.invalidate("");
    this.horizontalFov = profile.setup?.rig?.horizontalFov ?? profile.calibration.geometry?.horizontalFov;
    this.update({
      calibration: JSON.parse(JSON.stringify(profile.calibration)),
      fixedDistance: !!profile.calibration.binocular && profile.calibration.holds.length === FIVE_POINT_CALIBRATION_TARGETS.length,
      method: profile.method,
      offset: [...profile.offset],
      delayMs: profile.delayMs,
      reusedCalibration: profile.unverified !== true,
      notice: ""
    });
  }
  setBinocular(binocular) {
    if (binocular === !!this.snapshot.binocular) {
      return;
    }
    this.invalidate();
    this.update({
      binocular,
      method: binocular && this.snapshot.method === "one-point" ? "hand" : this.snapshot.method
    });
  }
  setMethod(method) {
    if (!["hand", "marker", "one-point"].includes(method) || method === this.snapshot.method || this.snapshot.binocular && method === "one-point") {
      return;
    }
    const previous = method === "one-point" && this.snapshot.validation?.passed ? this.snapshot.calibration : null;
    this.invalidate("Calibration method changed.");
    this.previousMapping = previous;
    this.update({ method });
  }
  setCameraOrientation(orientation) {
    const next = {
      eye: normalizeCameraTransform(orientation.eye),
      scene: normalizeCameraTransform(orientation.scene)
    };
    if (JSON.stringify(next) === JSON.stringify(this.orientation)) {
      return;
    }
    this.orientation = next;
    this.invalidate();
  }
  setOnePointGain(gain) {
    const calibration = this.snapshot.calibration;
    if (!calibration?.onePoint || calibration.onePoint.basis !== "projection" || this.snapshot.capture) {
      return;
    }
    const fitted = fitOnePointCalibration(calibration.holds[0], null, gain, calibration.onePoint.orientation ?? this.orientation);
    if (!fitted) {
      return;
    }
    this.update({
      calibration: fitted.calibration,
      validation: null,
      measurement: null,
      trace: [],
      notice: ""
    });
  }
  setDelay(delayMs) {
    if (!Number.isFinite(delayMs) || Math.abs(delayMs) > 500 || delayMs === this.snapshot.delayMs) {
      return;
    }
    this.invalidate("Camera delay changed. Calibrate again.");
    this.update({ delayMs });
  }
  setOffset(offset) {
    if (!this.snapshot.calibration || this.snapshot.capture || offset.some((v) => !Number.isFinite(v) || Math.abs(v) > 1) || offset.every((v, i) => v === this.snapshot.offset[i])) {
      return;
    }
    this.update({
      offset: [...offset],
      reusedCalibration: !!this.snapshot.reusedCalibration || !!this.snapshot.validation?.passed,
      measurement: null,
      trace: [],
      notice: ""
    });
  }
  retryValidationPoint() {
    const index = this.snapshot.validation?.retryIndex;
    const holds = this.snapshot.collection?.holds;
    if (this.snapshot.capture || !this.snapshot.calibration || index == null || !holds?.[index] || this.snapshot.offset.some((value, i) => value !== (this.snapshot.validation?.offset?.[i] ?? 0))) {
      return;
    }
    this.collector = createCollector("validation");
    this.configureCollector("validation");
    this.collector.holds = [...holds];
    repeatCollectedPoint(this.collector, index);
    this.lastHandId = -1;
    this.pendingHands = [];
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity;
    this.update({
      capture: "validation",
      validation: null,
      collection: collectPair(this.collector, null),
      notice: `Repeat point ${index + 1}. Four checks kept.`
    });
  }
  previewFailedCandidate() {
    const candidate = this.snapshot.failedCandidate;
    if (this.snapshot.capture || !candidate) {
      return;
    }
    this.lastMeasuredEyeId = -1;
    this.update({
      ...candidate,
      reusedCalibration: false,
      measurement: null,
      trace: [],
      failedCandidate: null,
      notice: "Replacement preview · accuracy not verified."
    });
  }
  restoredMapping(baseline) {
    this.lastMeasuredEyeId = -1;
    return {
      calibration: baseline.calibration,
      validation: baseline.validation,
      offset: baseline.offset,
      reusedCalibration: baseline.reusedCalibration,
      fixedDistance: baseline.fixedDistance,
      measurement: null,
      trace: []
    };
  }
  previewCalibrationCandidate() {
    const candidate = this.snapshot.fitFailure?.previewCalibration;
    if (this.snapshot.capture || !candidate) {
      return;
    }
    this.captureBaseline = null;
    this.update({
      calibration: { ...candidate, method: this.snapshot.method },
      validation: null,
      offset: [0, 0],
      reusedCalibration: false,
      measurement: null,
      trace: [],
      notice: "Mapping preview · accuracy not measured."
    });
  }
  retryCalibrationPoint() {
    const failure = this.snapshot.fitFailure;
    if (this.snapshot.capture || !failure || failure.retryIndex == null) {
      return;
    }
    if (!this.captureBaseline && this.snapshot.calibration) {
      this.captureBaseline = this.snapshot;
    }
    this.collector = createCollector("calibration");
    this.configureCollector("calibration");
    this.collector.holds = [...failure.holds];
    repeatCollectedPoint(this.collector, failure.retryIndex);
    this.depthSweepPairs = [...failure.sweep ?? []];
    this.lastHandId = -1;
    this.pendingHands = [];
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity;
    this.update({
      capture: "calibration",
      collection: collectPair(this.collector, null),
      notice: failure.reason
    });
  }
  startCapture(mode, options = {}) {
    if (mode === "validation" && !this.snapshot.calibration) {
      return;
    }
    if (mode === "calibration" && this.snapshot.method === "one-point" && this.snapshot.validation?.passed) {
      this.previousMapping = this.snapshot.calibration;
    }
    if (!this.captureBaseline && this.snapshot.calibration) {
      this.captureBaseline = this.snapshot;
    }
    this.nearHolds = [];
    if (mode === "calibration") {
      this.depthSweepPairs = [];
      this.validDepthSweepPairs = null;
      this.depthSweepDone = false;
    }
    const fixedDistance = mode === "calibration" ? !!options.fixedDistance && !!this.snapshot.binocular && this.snapshot.method === "hand" : this.snapshot.fixedDistance;
    this.beginCapture(mode, null, fixedDistance);
  }
  continueAtFartherDistance() {
    if (this.snapshot.distancePass === "move-farther") {
      this.beginCapture("calibration", "far");
    }
  }
  continueAtWorkingDistance() {
    if (!this.snapshot.depthSweep || !this.collector) {
      return;
    }
    this.depthSweepPairs = [];
    this.validDepthSweepPairs = null;
    this.depthSweepDone = true;
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity;
    this.configureCollector("calibration", true);
    this.update({
      fixedDistance: true,
      depthSweep: null,
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      collection: collectPair(this.collector, null),
      notice: "Keep your fingertip at the same distance for the remaining points."
    });
  }
  startDepthSweep() {
    if (this.snapshot.depthSweep !== "ready") {
      return;
    }
    this.depthSweepPairs = [];
    this.validDepthSweepPairs = null;
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity;
    this.update({
      depthSweep: "recording",
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      notice: ""
    });
  }
  depthSweepReady(minimumSpanMs) {
    const pairs = this.depthSweepPairs;
    const observedMs = pairs.reduce((sum, pair, index) => index ? sum + Math.min(150, pair.sceneTimestamp - pairs[index - 1].sceneTimestamp) : sum, 0);
    if (pairs.length < 12 || observedMs < minimumSpanMs) {
      return false;
    }
    const median = (values) => {
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      return (values[middle] + values[Math.ceil(values.length / 2) - 1]) / 2;
    };
    const evidence = [0, 1].map((axis) => {
      const values = pairs.map((pair) => pair.feature[axis] - pair.secondEye[axis]);
      const centers = [];
      const residuals = [];
      for (let i = 0;i + 6 <= values.length; i += 6) {
        const window = values.slice(i, i + 6);
        const center = median([...window]);
        const span = pairs[i + 4].eyeTimestamp - pairs[i + 1].eyeTimestamp;
        const centerTime = (pairs[i + 2].eyeTimestamp + pairs[i + 3].eyeTimestamp) / 2;
        const slope = span > 0 ? (median(window.slice(3)) - median(window.slice(0, 3))) / span : 0;
        centers.push(center);
        residuals.push(...window.map((value, index) => Math.abs(value - center - slope * (pairs[i + index].eyeTimestamp - centerTime))));
      }
      residuals.sort((a, b) => a - b);
      return {
        spread: Math.max(...centers) - Math.min(...centers),
        noise: residuals[Math.floor(residuals.length * 0.9)]
      };
    });
    return Math.hypot(...evidence.map((axis) => axis.spread)) >= Math.max(0.006, 6 * Math.hypot(...evidence.map((axis) => axis.noise)));
  }
  finishDepthSweep() {
    if (this.snapshot.depthSweep !== "recording") {
      return;
    }
    const pairs = this.validDepthSweepPairs;
    if (pairs) {
      this.saveDepthSweep(pairs, this.snapshot.depthSweepSamples ?? 0);
      return;
    }
    if (!this.snapshot.depthSweepFinishRequested) {
      this.update({ depthSweepFinishRequested: true });
    }
  }
  saveDepthSweep(pairs, sampleCount) {
    this.depthSweepPairs = Array.from({ length: 6 }, (_, i) => pairs[Math.round(i * (pairs.length - 1) / 5)]);
    this.depthSweepDone = true;
    this.validDepthSweepPairs = null;
    this.continuityAfter = this.eyes.at(-1)?.timestamp ?? -Infinity;
    this.update({
      depthSweep: null,
      depthSweepSamples: sampleCount,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      notice: "Depth movement saved. Continue the nine points."
    });
  }
  beginCapture(mode, distancePass, fixedDistance = false) {
    this.collector = createCollector(mode);
    this.configureCollector(mode, fixedDistance);
    this.lastHandId = -1;
    this.pendingHands = [];
    this.continuityAfter = distancePass === "far" ? this.eyes.at(-1)?.timestamp ?? -Infinity : -Infinity;
    this.update({
      capture: mode,
      distancePass,
      fixedDistance,
      collection: collectPair(this.collector, null),
      notice: "",
      fitFailure: null
    });
  }
  configureCollector(mode, fixedDistance = this.snapshot.fixedDistance) {
    if (!this.collector) {
      return;
    }
    this.collector.automatic = this.snapshot.method === "marker" || !!(fixedDistance && mode === "calibration");
    this.collector.binocular = this.snapshot.binocular;
    this.collector.regionTarget = this.snapshot.method === "hand" && !!this.snapshot.binocular && !fixedDistance;
    this.collector.allowEarlyLock = this.collector.regionTarget && this.options.allowEarlyHandLock;
    if (mode === "calibration" && this.snapshot.binocular) {
      this.collector.targets = fixedDistance ? FIVE_POINT_CALIBRATION_TARGETS : BINOCULAR_CALIBRATION_TARGETS;
    }
    if (mode === "calibration" && this.snapshot.method === "one-point") {
      this.collector.targets = [[0.5, 0.5]];
      this.collector.freeTarget = true;
    }
  }
  lockPoint() {
    if (!this.collector || this.snapshot.depthSweep || !this.snapshot.collection?.canLock && !this.collector.freeTarget) {
      return;
    }
    this.armPoint(this.collector);
  }
  retryCurrentPoint() {
    if (this.collector?.armed && !this.snapshot.depthSweep) {
      this.armPoint(this.collector);
    }
  }
  armPoint(collector) {
    this.pendingHands = [];
    this.eyeMovementSince = null;
    this.continuityAfter = Math.max(this.lastGoodEyeTimestamp, this.eyes.at(-1)?.timestamp ?? -Infinity);
    lockCalibrationPoint(collector);
    this.update({
      collection: {
        ...this.snapshot.collection ?? collectPair(collector, null),
        armed: true,
        canLock: false,
        progress: 0,
        status: "settling",
        samples: 0,
        hint: "Hold steady."
      }
    });
  }
  cancelCapture() {
    const baseline = this.captureBaseline;
    this.captureBaseline = null;
    this.collector = null;
    this.nearHolds = [];
    this.depthSweepPairs = [];
    this.validDepthSweepPairs = null;
    this.depthSweepDone = false;
    this.pendingHands = [];
    this.update({
      capture: null,
      depthSweep: null,
      depthSweepSamples: 0,
      depthSweepReady: false,
      depthSweepFinishRequested: false,
      distancePass: null,
      collection: null,
      ...baseline ? this.restoredMapping(baseline) : {},
      notice: this.snapshot.fitFailure?.reason ?? "Collection cancelled."
    });
  }
  observeHand(hand, now) {
    if (this.snapshot.method === "marker") {
      return;
    }
    const joints = hand.landmarks.length === 1 ? hand.landmarks[0] : null;
    const tip = joints?.[8];
    const usable = joints?.length === 21 && tip && joints.every((p) => [p.x, p.y, p.z].every(Number.isFinite));
    this.observeReference({
      scene: hand.scene,
      position: usable ? [tip.x, tip.y] : null,
      kind: "hand",
      reason: hand.reason ?? (hand.landmarks.length > 1 ? "Show only one hand." : "Paused · reacquiring hand.")
    }, now);
  }
  observeReference(reference, now) {
    if (!this.collector || this.lastHandId === reference.scene.id || reference.kind !== (this.snapshot.method === "marker" ? "marker" : "hand")) {
      return;
    }
    this.lastHandId = reference.scene.id;
    if (!reference.position) {
      this.pendingHands = [];
      this.update({
        collection: collectPair(this.collector, null, reference.scene.timestamp, reference.reason ?? "Paused · reacquiring target.", MAX_HAND_RECOVERY_MS, this.eyeLossRecoveryMs > 0 ? reference.scene.timestamp : undefined)
      });
      return;
    }
    this.pendingHands.push(reference);
    this.pendingHands = this.pendingHands.slice(-90);
    this.drainHands(now);
  }
  drainHands(now) {
    while (this.collector && this.pendingHands.length) {
      const hand = this.pendingHands[0];
      const targetTime = hand.scene.timestamp - this.snapshot.delayMs;
      const maxAge = MAX_FRAME_AGE_MS + Math.max(0, -this.snapshot.delayMs);
      const waitForEye = this.snapshot.delayMs < 0 || this.snapshot.binocular && this.eyeLossRecoveryMs > 0 && (this.collector.armed || this.snapshot.depthSweep === "recording" || now - targetTime < MAX_PAIR_SKEW_MS);
      if (now - hand.scene.timestamp <= maxAge && waitForEye && (this.eyes.at(-1)?.timestamp ?? -Infinity) < targetTime) {
        return;
      }
      this.pendingHands.shift();
      this.collectHand(hand, now);
    }
    if (!this.collector) {
      this.pendingHands = [];
    }
  }
  collectHand(hand, now) {
    if (!this.collector) {
      return;
    }
    const result = inspectReferenceObservation(this.eyes, hand, this.snapshot.delayMs, now);
    let pair = result.pair;
    if (pair && (pair.eyeTimestamp <= this.continuityAfter || this.snapshot.binocular && !pair.secondEye)) {
      pair = null;
    }
    if (this.snapshot.depthSweep) {
      if (this.snapshot.depthSweep === "recording" && pair?.secondEye && Math.abs(pair.sceneTimestamp - this.snapshot.delayMs - pair.eyeTimestamp) <= 35) {
        const previous = this.depthSweepPairs.at(-1);
        if (!previous || pair.eyeId > previous.eyeId && pair.sceneId > previous.sceneId && pair.sceneTimestamp - previous.sceneTimestamp >= 70) {
          this.depthSweepPairs.push(pair);
          if (this.depthSweepPairs.length > 36) {
            this.depthSweepPairs.shift();
          }
          if (this.depthSweepReady(800)) {
            this.validDepthSweepPairs = [...this.depthSweepPairs];
          }
          const sampleCount = (this.snapshot.depthSweepSamples ?? 0) + 1;
          if (this.validDepthSweepPairs && this.snapshot.depthSweepFinishRequested) {
            this.saveDepthSweep(this.validDepthSweepPairs, sampleCount);
            return;
          }
          this.update({
            depthSweepSamples: sampleCount,
            depthSweepReady: this.validDepthSweepPairs !== null,
            ...this.validDepthSweepPairs && !this.snapshot.depthSweepReady ? {
              notice: "Ready to finish. Press Space or Finish depth sweep."
            } : {}
          });
        }
      }
      return;
    }
    if (pair && this.snapshot.method === "marker" && this.snapshot.capture === "calibration" && !this.collector.armed) {
      const covered = new Set(this.collector.holds.map((hold) => hold.region));
      const region = sceneRegion(pair.target);
      this.collector.targetOverride = covered.has(region) ? CALIBRATION_TARGETS.find((target) => !covered.has(sceneRegion(target))) ?? null : CALIBRATION_TARGETS.find((target) => sceneRegion(target) === region) ?? null;
    }
    const eyeTime = hand.scene.timestamp - this.snapshot.delayMs;
    const recoveringEye = !pair && this.canRecoverEyeAt(eyeTime);
    const collection = collectPair(this.collector, pair, recoveringEye || result.issue?.canPause && eyeTime - this.lastGoodEyeTimestamp <= MAX_HAND_GAP_MS ? hand.scene.timestamp : undefined, result.issue?.hint, recoveringEye ? this.eyeLossRecoveryMs : MAX_HAND_RECOVERY_MS, this.eyeLossRecoveryMs > 0 ? hand.scene.timestamp : undefined);
    if (!collection.complete) {
      if (collection.status === "saved" && collection.holds.length === 1 && this.snapshot.binocular && this.snapshot.method === "hand" && this.snapshot.capture === "calibration" && !this.snapshot.fixedDistance && !this.depthSweepDone) {
        this.update({ collection, depthSweep: "ready", depthSweepSamples: 0 });
      } else {
        this.update({ collection });
      }
      return;
    }
    this.update({ collection });
    if (this.snapshot.distancePass === "near") {
      this.nearHolds = [...collection.holds];
      this.collector = null;
      this.pendingHands = [];
      this.update({ distancePass: "move-farther" });
      return;
    }
    if (this.snapshot.capture === "validation" && this.snapshot.calibration) {
      const validation = validateSceneCalibration(this.snapshot.calibration, collection.holds, this.snapshot.offset, this.horizontalFov ?? this.snapshot.calibration.geometry?.horizontalFov);
      let notice = "Accuracy could not be measured. Check again.";
      if (validation) {
        notice = `${validation.pixelRms.toFixed(1)} px RMS · worst ${validation.maxPixelError.toFixed(1)} px. Not verified.`;
        if (validation.passed) {
          notice = `Accuracy checked · ${validation.pixelRms.toFixed(1)} px RMS · worst ${validation.maxPixelError.toFixed(1)} px. Check again at your working distance.`;
        }
        if (validation.angularRmsDegrees !== undefined && validation.maxAngularDegrees !== undefined) {
          notice += ` Estimated scene-camera angle: ${validation.angularRmsDegrees.toFixed(2)}° RMS · worst ${validation.maxAngularDegrees.toFixed(2)}°.`;
        }
      }
      const baseline = this.captureBaseline;
      const restoreAccepted = !validation?.passed && baseline && baseline.calibration !== this.snapshot.calibration && canUseSceneCalibration(baseline);
      if (restoreAccepted) {
        const failedCandidate = {
          calibration: this.snapshot.calibration,
          validation,
          offset: this.snapshot.offset,
          collection
        };
        this.update({
          ...this.restoredMapping(baseline),
          failedCandidate,
          capture: null,
          collection: null,
          notice: "Replacement accuracy check failed. Previous mapping restored."
        });
      } else {
        this.update({
          validation,
          reusedCalibration: false,
          capture: null,
          collection,
          notice
        });
      }
      this.captureBaseline = null;
    } else {
      if (this.snapshot.method === "one-point") {
        const fitted = fitOnePointCalibration(collection.holds[0], this.previousMapping, undefined, this.orientation);
        this.update({
          calibration: fitted?.calibration ?? this.snapshot.calibration,
          offset: fitted?.offset ?? this.snapshot.offset,
          validation: fitted ? null : this.snapshot.validation,
          capture: null,
          collection,
          notice: fitted ? "One-point estimate · accuracy not measured." : "Unable to estimate this point."
        });
        this.collector = null;
        this.captureBaseline = null;
        return;
      }
      const holds = [...this.nearHolds, ...collection.holds];
      const retryIndex = this.snapshot.fitFailure?.retryIndex;
      if (retryIndex != null && holds.length) {
        holds.splice(retryIndex, 0, holds.pop());
      }
      this.nearHolds = [];
      const { fixedDistance } = this.snapshot;
      const result = inspectSceneCalibration(holds, this.depthSweepPairs, undefined, this.horizontalFov, { fixedDistance });
      const { calibration } = result;
      const firstHold = holds.find((hold) => hold.region === sceneRegion(BINOCULAR_CALIBRATION_TARGETS[0]));
      if (calibration?.geometry && this.snapshot.method === "hand" && firstHold) {
        const reference = fingertipReferenceDistance(calibration.geometry, firstHold);
        if (reference !== null) {
          calibration.geometry.referenceDistance = reference;
        }
      }
      this.update({
        calibration: calibration ? { ...calibration, method: this.snapshot.method } : this.snapshot.calibration,
        validation: calibration ? null : this.snapshot.validation,
        offset: calibration ? [0, 0] : this.snapshot.offset,
        ...calibration ? { reusedCalibration: false, measurement: null, trace: [] } : {},
        capture: null,
        distancePass: null,
        collection,
        notice: calibration && fixedDistance ? "Five points saved. Unverified preview. Check accuracy at this distance." : result.reason,
        fitFailure: calibration ? null : { ...result, holds, sweep: [...this.depthSweepPairs] }
      });
      if (calibration && !fixedDistance) {
        this.startCapture("validation");
        let notice = "Check five fresh points.";
        if (this.snapshot.binocular && !calibration.geometry) {
          notice = "Using the 2D mapping. Check five fresh points at your working distance.";
        }
        this.update({ notice });
        return;
      }
    }
    this.collector = null;
    this.captureBaseline = null;
  }
  measure(latestScene, now) {
    if (latestScene && this.scenes.at(-1)?.id !== latestScene.id) {
      this.scenes.push(latestScene);
      this.scenes = this.scenes.filter((s) => now - s.timestamp <= 3000).slice(-180);
    }
    const calibration = this.snapshot.calibration;
    if (!calibration) {
      return;
    }
    const newestEye = this.eyes.at(-1);
    let scene = latestScene;
    if (this.snapshot.delayMs < 0 && newestEye) {
      const sceneTime = newestEye.timestamp + this.snapshot.delayMs;
      scene = this.scenes.reduce((best, value) => !best || Math.abs(value.timestamp - sceneTime) < Math.abs(best.timestamp - sceneTime) ? value : best, null);
    }
    const time = (scene?.timestamp ?? now) - this.snapshot.delayMs;
    const eye = this.eyes.reduce((best, e) => !best || Math.abs(e.timestamp - time) < Math.abs(best.timestamp - time) ? e : best, null);
    let reason = "";
    let position = null;
    let geometry3D;
    if (!latestScene || now - latestScene.timestamp > MAX_FRAME_AGE_MS || !scene || !Number.isFinite(scene.timestamp) || !Number.isFinite(scene.width) || !Number.isFinite(scene.height) || scene.width <= 0 || scene.height <= 0 || now < scene.timestamp || now - scene.timestamp > MAX_FRAME_AGE_MS + Math.max(0, -this.snapshot.delayMs)) {
      reason = "Scene frames stale or unavailable";
    } else if (!newestEye?.valid || !eye || !eye.valid || !eye.feature || calibration.binocular && !eye.secondEye || !Number.isFinite(eye.confidence) || !Number.isFinite(eye.timestamp) || now < eye.timestamp || eye.confidence < MIN_EYE_CONFIDENCE || now - eye.timestamp > MAX_FRAME_AGE_MS + Math.abs(this.snapshot.delayMs)) {
      reason = calibration.binocular ? "Waiting for fresh readings from both eyes" : "Fresh pupil evidence unavailable";
    } else if (Math.abs(eye.timestamp - time) > MAX_PAIR_SKEW_MS) {
      reason = "Camera frames could not be paired";
    } else {
      if (calibration.geometry && eye.rays) {
        const result = projectBinocularSceneGeometry(calibration.geometry, eye.rays, scene.width, scene.height);
        position = result?.position ?? null;
        if (result) {
          geometry3D = {
            distanceMm: Math.hypot(...result.point),
            vergenceDegrees: result.vergenceDegrees,
            separationMm: result.separation,
            ...calibration.geometry.referenceDistance ? {
              relativeDistance: result.eyeDistance / calibration.geometry.referenceDistance
            } : {}
          };
        }
      } else {
        position = mapSceneGaze(calibration, eye.feature, eye.secondEye, eye.rays, scene.width, scene.height);
      }
    }
    const mapped = position;
    if (position) {
      position = [
        position[0] + this.snapshot.offset[0],
        position[1] + this.snapshot.offset[1]
      ];
    }
    if (!position && !reason) {
      reason = "Invalid gaze feature";
    }
    if (position && eye?.id === this.lastMeasuredEyeId) {
      return;
    }
    if (position && eye) {
      this.lastMeasuredEyeId = eye.id;
    }
    const inFrame = !!position && position.every((v) => v >= 0 && v <= 1);
    if (position && !inFrame) {
      reason = "Gaze outside the scene camera view";
    }
    const verified = hasCurrentAccuracyCheck(this.snapshot);
    const estimated = !verified && (this.snapshot.method === "one-point" || !!this.snapshot.reusedCalibration);
    const preview = inFrame && !verified && !estimated && !this.snapshot.capture;
    if (inFrame && !verified) {
      reason = "Accuracy check required";
      if (this.snapshot.reusedCalibration) {
        reason = "Reused calibration · accuracy not rechecked";
      } else if (estimated) {
        reason = "One-point estimate · accuracy not measured";
      }
    }
    const extrapolated = !!mapped && mapped.some((v, i) => v < calibration.bounds.min[i] || v > calibration.bounds.max[i]);
    const measurement = {
      timestamp: now,
      eyeId: eye?.id ?? null,
      sceneId: scene?.id ?? null,
      eyeTimestamp: eye?.timestamp ?? null,
      sceneTimestamp: scene?.timestamp ?? null,
      confidence: eye?.confidence ?? 0,
      position,
      pixels: position && scene ? [position[0] * scene.width, position[1] * scene.height] : null,
      valid: inFrame && (verified || estimated) && !this.snapshot.capture,
      estimated,
      preview,
      reason,
      extrapolated,
      ...geometry3D && inFrame && verified && !this.snapshot.capture ? { geometry3D } : {}
    };
    const trace = [...this.snapshot.trace, measurement].filter((m) => now - m.timestamp <= 3000).slice(-120);
    this.update({ measurement, trace });
  }
  checkCaptureFreshness(now) {
    this.drainHands(now);
    const nextTargetTime = (this.pendingHands[0]?.scene.timestamp ?? Infinity) - this.snapshot.delayMs;
    if (this.pendingHands.length && nextTargetTime - this.lastGoodEyeTimestamp <= MAX_HAND_GAP_MS) {
      return;
    }
    if (this.collector && now - this.lastGoodEyeTimestamp > MAX_HAND_GAP_MS) {
      const recovering = this.canRecoverEyeAt(now);
      if (!recovering) {
        this.continuityAfter = Math.max(this.continuityAfter, this.lastGoodEyeTimestamp);
        this.pendingHands = [];
      }
      this.update({
        collection: collectPair(this.collector, null, recovering ? now : undefined, recovering ? eyeEvidenceIssue(this.eyes.at(-1))?.hint ?? "Paused · waiting for fresh pupil readings." : "Eye frames delayed.", this.eyeLossRecoveryMs)
      });
      return;
    }
    if (this.collector && this.collector.lastTimestamp < now - (MAX_HAND_GAP_MS + Math.abs(this.snapshot.delayMs))) {
      this.update({
        collection: collectPair(this.collector, null, now, eyeEvidenceIssue(this.eyes.at(-1))?.hint ?? "Paused · waiting for hand frames.", MAX_HAND_RECOVERY_MS)
      });
    }
  }
}
// ../frontend/apps/web/src/features/eye-tracking/head-tracking/head-ray-fit.ts
var PARAMETER_BOUNDS = {
  minimum: [
    ...Array(8).fill(-10),
    ...Array(3).fill(-0.3),
    -1,
    -1,
    -0.5,
    -Math.PI,
    -Math.PI,
    -Math.PI,
    Math.log(0.15)
  ],
  maximum: [
    ...Array(8).fill(10),
    ...Array(3).fill(0.3),
    1,
    1,
    0.5,
    Math.PI,
    Math.PI,
    Math.PI,
    Math.log(2)
  ]
};

// ../frontend/apps/web/src/features/eye-tracking/calibration.ts
function gazeFeature(direction) {
  return finite(direction) && direction[2] < -0.1 ? [direction[0] / -direction[2], direction[1] / -direction[2]] : null;
}
var MAX_EYE_PAIR_SKEW_MS = 65;
var MAX_EYE_PAIR_AGE_MS = 200;
function usableEyeFeature(frame, now) {
  const confidence = frame?.detection.ellipse?.confidence ?? 0;
  if (!frame?.gaze || !Number.isFinite(frame.timestamp) || !Number.isFinite(now) || now < frame.timestamp || now - frame.timestamp > MAX_EYE_PAIR_AGE_MS || frame.detection.tracking === "lost" || frame.detection.tracking === "reacquiring" || !Number.isFinite(confidence) || confidence < 0.5 || confidence > 1) {
    return null;
  }
  return gazeFeature(frame.gaze.direction);
}

class BinocularFrameSynchronizer {
  firstId = -1;
  secondId = -1;
  pair = null;
  read(first, second, now) {
    const feature = usableEyeFeature(first, now);
    const secondEye = usableEyeFeature(second, now);
    if (!first || !second || !feature || !secondEye) {
      this.pair = null;
      return null;
    }
    if (first.id > this.firstId && second.id > this.secondId && Math.abs(first.timestamp - second.timestamp) <= MAX_EYE_PAIR_SKEW_MS) {
      this.firstId = first.id;
      this.secondId = second.id;
      this.pair = {
        id: first.id,
        timestamp: Math.min(first.timestamp, second.timestamp),
        feature,
        secondEye,
        ...first.gaze?.origin && second.gaze?.origin && finite(first.gaze.origin) && finite(second.gaze.origin) ? {
          rays: {
            first: {
              origin: [...first.gaze.origin],
              direction: [...first.gaze.direction]
            },
            second: {
              origin: [...second.gaze.origin],
              direction: [...second.gaze.direction]
            }
          }
        } : {},
        confidence: Math.min(first.detection.ellipse.confidence, second.detection.ellipse.confidence)
      };
    }
    if (this.pair && now - this.pair.timestamp > MAX_EYE_PAIR_AGE_MS) {
      this.pair = null;
    }
    return this.pair;
  }
}
// ../frontend/apps/web/src/features/tracking-calibration/runtime-validation.ts
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1000000000000;
}
function isVector(value, length) {
  return Array.isArray(value) && value.length === length && value.every(isFiniteNumber);
}
function isMatrix(value, rows, columns) {
  return Array.isArray(value) && value.length === rows && value.every((row) => isVector(row, columns));
}
function hasOnlyKeys(value, keys) {
  return Object.keys(value).every((key) => keys.includes(key));
}

// ../frontend/apps/web/src/features/eye-tracking/calibration-profile-adapter.ts
function isBinocularMapping(value) {
  return isRecord(value) && hasOnlyKeys(value, [
    "coefficients",
    "mean",
    "scale",
    "denominator",
    "reference",
    "secondEyeAlignment"
  ]) && isMatrix(value.coefficients, 2, 5) && isMatrix(value.secondEyeAlignment, 2, 3) && isVector(value.mean, 4) && isVector(value.scale, 4) && value.scale.every((scale) => scale > 0) && (value.denominator === undefined || isVector(value.denominator, 2)) && (value.reference === undefined || isRecord(value.reference) && hasOnlyKeys(value.reference, ["first", "second"]) && isVector(value.reference.first, 2) && isVector(value.reference.second, 2));
}

// ../frontend/apps/web/src/features/eye-tracking/tracker-preferences.ts
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isDimension(value) {
  return Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 16384;
}
function isPoint(value) {
  return Array.isArray(value) && value.length === 2 && value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate) && Math.abs(coordinate) <= 16384);
}
function isValidSettings(format, value, dimensions) {
  const roi = value.roi;
  const corners = value.corners;
  const thresholdMode = value.thresholdMode;
  const threshold = value.threshold;
  const usesManualThreshold = format === "classic" || thresholdMode === "manual";
  const minimumThreshold = usesManualThreshold ? 0 : -50;
  const maximumThreshold = usesManualThreshold ? 255 : 80;
  if (!isRecord2(roi)) {
    return false;
  }
  const roiValues = [roi.x, roi.y, roi.width, roi.height];
  const validRoi = roiValues.every((coordinate) => typeof coordinate === "number" && Number.isSafeInteger(coordinate)) && Number(roi.x) >= 0 && Number(roi.y) >= 0 && Number(roi.width) > 0 && Number(roi.height) > 0 && Number(roi.x) + Number(roi.width) <= dimensions.width && Number(roi.y) + Number(roi.height) <= dimensions.height;
  const validCorners = corners === null || Array.isArray(corners) && corners.length === 2 && isPoint(corners[0]) && isPoint(corners[1]);
  return value.format === format && validRoi && validCorners && (thresholdMode === "auto" || thresholdMode === "manual") && typeof threshold === "number" && Number.isFinite(threshold) && threshold >= minimumThreshold && threshold <= maximumThreshold && typeof value.fov === "number" && Number.isFinite(value.fov) && value.fov >= 10 && value.fov <= 140 && typeof value.radiusMm === "number" && Number.isFinite(value.radiusMm) && value.radiusMm >= 8 && value.radiusMm <= 16;
}
function parseSavedPreferences(format, value) {
  if (!isRecord2(value) || !isRecord2(value.frameDimensions)) {
    return null;
  }
  const width = value.frameDimensions.width;
  const height = value.frameDimensions.height;
  if (!isDimension(width) || !isDimension(height) || !isRecord2(value.settings)) {
    return null;
  }
  const frameDimensions = { width, height };
  if (!isValidSettings(format, value.settings, frameDimensions)) {
    return null;
  }
  const settings = {
    format,
    roi: {
      x: Number(value.settings.roi.x),
      y: Number(value.settings.roi.y),
      width: Number(value.settings.roi.width),
      height: Number(value.settings.roi.height)
    },
    threshold: Number(value.settings.threshold),
    thresholdMode: value.settings.thresholdMode,
    fov: Number(value.settings.fov),
    radiusMm: Number(value.settings.radiusMm),
    corners: value.settings.corners === null ? null : [
      [
        Number(value.settings.corners[0][0]),
        Number(value.settings.corners[0][1])
      ],
      [
        Number(value.settings.corners[1][0]),
        Number(value.settings.corners[1][1])
      ]
    ]
  };
  return { frameDimensions, settings };
}

// ../frontend/apps/web/src/features/scene-eye-tracking/calibration-profile-validation.ts
function isRecord3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1000000000000;
}
function isPoint2(value) {
  return Array.isArray(value) && value.length === 2 && value.every(isNumber);
}
function isErrorMetric(value) {
  return value === null || isNumber(value) && value >= 0;
}
function isTransform(value) {
  return isRecord3(value) && isNumber(value.rotation) && value.rotation >= 0 && value.rotation < 360 && typeof value.mirrorX === "boolean" && typeof value.mirrorY === "boolean";
}
function isOrientation(value) {
  return isRecord3(value) && isTransform(value.eye) && isTransform(value.scene);
}
function isSavedCamera(value) {
  return isRecord3(value) && typeof value.sourceKey === "string" && /^[a-f0-9]{64}$/.test(value.sourceKey) && isTransform(value.transform) && isRecord3(value.captureSize) && [value.captureSize.width, value.captureSize.height].every((n) => isNumber(n) && Number.isInteger(n) && n > 0 && n <= 16384);
}
function isSavedEye(value, format) {
  if (!isSavedCamera(value)) {
    return false;
  }
  const prefs = parseSavedPreferences(format, value);
  const model = value.model;
  return !!prefs && isRecord3(model) && model.ready === true && isPoint2(model.center) && model.center[0] >= 0 && model.center[1] >= 0 && model.center[0] <= prefs.frameDimensions.width && model.center[1] <= prefs.frameDimensions.height && isNumber(model.radius) && model.radius > 0 && model.radius <= Math.max(prefs.frameDimensions.width, prefs.frameDimensions.height) && isNumber(model.residual) && model.residual >= 0 && isNumber(model.samples) && Number.isInteger(model.samples) && model.samples >= 0 && isNumber(model.coverage) && model.coverage >= 0 && model.coverage <= 1;
}
function isSetup(value) {
  return isRecord3(value) && (value.trackerFormat === "classic" || value.trackerFormat === "spatial") && (value.binocular === undefined || typeof value.binocular === "boolean") && (!value.binocular || typeof value.fingerprint === "string") && isOrientation(value.orientation) && (value.rig === undefined || isRecord3(value.rig) && typeof value.fingerprint === "string" && (value.rig.horizontalFov === undefined || isNumber(value.rig.horizontalFov) && value.rig.horizontalFov > 5 && value.rig.horizontalFov < 150) && isSavedCamera(value.rig.scene) && isSavedEye(value.rig.eye, value.trackerFormat) && (value.binocular ? isSavedEye(value.rig.secondEye, value.trackerFormat) : value.rig.secondEye === undefined)) && (value.fingerprint === undefined || typeof value.fingerprint === "string" && value.fingerprint.length > 0 && value.fingerprint.length <= 20000);
}
function isHold(value, binocular) {
  if (!isRecord3(value) || !Number.isInteger(value.region) || !isPoint2(value.feature) || binocular && !isPoint2(value.secondEye) || !isPoint2(value.target)) {
    return false;
  }
  if (!Array.isArray(value.pairs) || value.pairs.length !== 1) {
    return false;
  }
  const pair = value.pairs[0];
  if (!isRecord3(pair) || !isPoint2(pair.feature) || !isPoint2(pair.target) || binocular && !isPoint2(pair.secondEye)) {
    return false;
  }
  return [pair.eyeId, pair.sceneId, pair.eyeTimestamp, pair.sceneTimestamp].every(isNumber) && isNumber(pair.width) && pair.width > 0 && pair.width <= 16384 && isNumber(pair.height) && pair.height > 0 && pair.height <= 16384 && typeof pair.handedness === "string";
}
function isCalibration(value) {
  if (!isRecord3(value) || !["affine", "quadratic", "projective"].includes(String(value.model))) {
    return false;
  }
  const coefficientCount = value.model === "quadratic" ? 6 : 3;
  const binocular = value.binocular !== undefined;
  if (value.geometry !== undefined) {
    if (!binocular || !isRecord3(value.geometry) || !isNumber(value.geometry.horizontalFov) || value.geometry.horizontalFov <= 5 || value.geometry.horizontalFov >= 150) {
      return false;
    }
    if (value.geometry.assumedEyeSpacingMm !== undefined && (!isNumber(value.geometry.assumedEyeSpacingMm) || value.geometry.assumedEyeSpacingMm < 20 || value.geometry.assumedEyeSpacingMm > 100)) {
      return false;
    }
    if (value.geometry.referenceDistance !== undefined && (!isNumber(value.geometry.referenceDistance) || value.geometry.referenceDistance <= 0.000001)) {
      return false;
    }
    const validPose = (pose) => {
      if (!isRecord3(pose) || !Array.isArray(pose.rotation) || pose.rotation.length !== 9 || !pose.rotation.every(isNumber) || !Array.isArray(pose.translation) || pose.translation.length !== 3 || !pose.translation.every(isNumber)) {
        return false;
      }
      return !!transformRay({ origin: [0, 0, 0], direction: [0, 0, 1] }, pose);
    };
    if (!validPose(value.geometry.first) || !validPose(value.geometry.second)) {
      return false;
    }
  }
  if (binocular && (!isBinocularMapping(value.binocular) || value.onePoint !== undefined)) {
    return false;
  }
  if (!Array.isArray(value.coefficients) || value.coefficients.length !== 2 || !value.coefficients.every((row) => Array.isArray(row) && row.length === coefficientCount && row.every(isNumber))) {
    return false;
  }
  if (!isPoint2(value.mean) || !isPoint2(value.scale) || value.scale.some((scale) => scale <= 0)) {
    return false;
  }
  if (value.model === "projective" && !isPoint2(value.denominator)) {
    return false;
  }
  if (!isRecord3(value.bounds) || !isPoint2(value.bounds.min) || !isPoint2(value.bounds.max)) {
    return false;
  }
  if (!isErrorMetric(value.crossValidationRms) || !isErrorMetric(value.maxValidationError)) {
    return false;
  }
  if (value.trainingRms !== undefined && !isErrorMetric(value.trainingRms)) {
    return false;
  }
  if (value.maxTrainingError !== undefined && !isErrorMetric(value.maxTrainingError)) {
    return false;
  }
  if (!Array.isArray(value.holds) || value.holds.length < 1 || (binocular ? ![5, 9, 18].includes(value.holds.length) || value.holds.length === 5 && value.geometry !== undefined : value.holds.length > 9) || !value.holds.every((hold) => isHold(hold, binocular))) {
    return false;
  }
  if (value.onePoint !== undefined) {
    if (!isRecord3(value.onePoint) || !["previous", "projection"].includes(String(value.onePoint.basis)) || !isPoint2(value.onePoint.gain)) {
      return false;
    }
    if (value.onePoint.gain.some((gain) => Math.abs(gain) < 0.01 || Math.abs(gain) > 4)) {
      return false;
    }
    if (value.onePoint.orientation !== undefined && !isOrientation(value.onePoint.orientation)) {
      return false;
    }
  }
  return true;
}
function isSceneCalibrationProfile(value) {
  return isRecord3(value) && typeof value.id === "string" && value.id.length > 0 && value.id.length <= 80 && typeof value.name === "string" && value.name.trim().length > 0 && value.name.length <= 60 && typeof value.updatedAt === "string" && Number.isFinite(Date.parse(value.updatedAt)) && ["hand", "marker", "one-point"].includes(String(value.method)) && (value.unverified === undefined || typeof value.unverified === "boolean") && isCalibration(value.calibration) && isSetup(value.setup) && !!value.calibration.binocular === !!value.setup.binocular && isPoint2(value.offset) && value.offset.every((coordinate) => Math.abs(coordinate) <= 1) && isNumber(value.delayMs) && Math.abs(value.delayMs) <= 500;
}
// ../frontend/apps/web/src/features/scene-eye-tracking/calibration-profiles.ts
function compactSceneCalibration(calibration) {
  return {
    ...calibration,
    holds: calibration.holds.map((hold) => ({
      ...hold,
      pairs: hold.pairs.slice(0, 1).map((pair) => {
        const summary = {
          ...pair,
          feature: [...hold.feature],
          ...hold.secondEye ? { secondEye: hold.secondEye } : {},
          target: [...hold.target]
        };
        delete summary.rays;
        return summary;
      })
    }))
  };
}
