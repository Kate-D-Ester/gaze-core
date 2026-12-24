import { fixationCenter } from "./base-point-calibration";
import {
  fitSpatialMapping,
  predictBasePointSpatial,
} from "./base-point-spatial";
import {
  CALIBRATION_TARGETS,
  VALIDATION_TARGETS,
  fitPersonalizedCalibration,
  predictRemoteGaze,
  projectRemoteMapping,
  remoteFeatureVersion,
  trainRemoteMapping,
  validObservation,
} from "./calibration";
import { personalizedFeatures } from "./personalized-features";
import { SCREEN_FIXATION_HOLD } from "../../../../frontend/apps/web/src/features/tracking-calibration/screen-calibration-protocol";
import { evaluateValidation } from "../../../../frontend/apps/web/src/features/tracking-calibration/validation-metrics";
import type {
  ValidationReading,
  ValidationViewport,
} from "../../../../frontend/apps/web/src/features/tracking-calibration/validation-metrics.types";
import type {
  CalibrationComparisonOptions,
  CalibrationComparisonScore,
  IrPostureRefinementResult,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration-comparison.types";
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function fallbackObservation(
  observation: RemoteObservation,
  eyes: CalibrationComparisonOptions["landmarkFallbackEyes"],
): RemoteObservation {
  if (!eyes || !observation.irisRefinement || !observation.feature) {
    return observation;
  }
  const offsets = [...observation.irisRefinement.offsets] as [
    number,
    number,
    number,
    number,
  ];
  for (const eye of eyes) {
    offsets[eye * 2] = observation.feature[2 + eye * 2]!;
    offsets[eye * 2 + 1] = observation.feature[3 + eye * 2]!;
  }
  return {
    ...observation,
    irisRefinement: { ...observation.irisRefinement, offsets },
  };
}

/** Refit frozen hyperparameters with a complete target withheld; normalization uses training only. */
export function scoreCalibrationCandidate(
  model: RemoteCalibration,
  samples: CalibrationSample[],
  options: CalibrationComparisonOptions = {},
): CalibrationComparisonScore | null {
  const groups = new Map<string, CalibrationSample[]>();
  for (const sample of samples) {
    const key = sample.target.join(",");
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }
  const targets: CalibrationComparisonScore["targets"] = [];
  for (const [key, heldOut] of groups) {
    const trainingGroups = [...groups]
      .filter(([target]) => target !== key)
      .map(([, group]) => group);
    let predictions: (Point | null)[];
    let states = 1;
    if (model.inputKind === "base-point") {
      const fitted = fitSpatialMapping(
        trainingGroups.map(fixationCenter),
        trainingGroups.map((group) => group[0]!.target),
        model.spatialBasis ?? "affine",
        model.regularization,
      );
      if (!fitted) {
        return null;
      }
      predictions = heldOut.map((sample) =>
        predictBasePointSpatial(fitted, sample.observation.basePoint!),
      );
    } else {
      const inputKind = model.inputKind;
      const transformed = trainingGroups.flat().map((sample) => ({
        ...sample,
        observation: {
          ...sample.observation,
          feature: inputKind
            ? personalizedFeatures(sample.observation, inputKind)
            : sample.observation.feature,
        },
      }));
      if (transformed.some((sample) => !sample.observation.feature)) {
        return null;
      }
      const fitted = trainRemoteMapping(
        transformed,
        model.regularization,
        options.compactRgb,
      );
      if (!fitted) {
        return null;
      }
      const predict = (observation: RemoteObservation): Point | null => {
        const feature = inputKind
          ? personalizedFeatures(observation, inputKind)
          : observation.feature;
        return feature ? projectRemoteMapping(fitted, feature) : null;
      };
      if (options.landmarkFallbackEyes?.length) {
        states = 2;
      }
      predictions = heldOut.flatMap((sample) => {
        const original = predict(sample.observation);
        if (states === 1) {
          return [original];
        }
        const fallback = fallbackObservation(
          sample.observation,
          options.landmarkFallbackEyes,
        );
        return [original, predict(fallback)];
      });
    }
    if (predictions.some((point) => !point || !point.every(Number.isFinite))) {
      return null;
    }
    const points = predictions as Point[];
    const center: Point = [0, 0];
    for (const point of points) {
      center[0] += point[0] / points.length;
      center[1] += point[1] / points.length;
    }
    const target = heldOut[0]!.target;
    const errors = Array<number>(states).fill(0);
    for (const [index, point] of points.entries()) {
      errors[index % states]! +=
        (point[0] - target[0]) ** 2 + (point[1] - target[1]) ** 2;
    }
    // Keep the worse state's error, but measure jitter across BOTH states.
    // Otherwise two steady estimates at different positions hide dropout jumps.
    const rms = Math.sqrt(Math.max(...errors) / heldOut.length);
    const jitter = Math.sqrt(
      points.reduce(
        (sum, point) =>
          sum + (point[0] - center[0]) ** 2 + (point[1] - center[1]) ** 2,
        0,
      ) / points.length,
    );
    targets.push({ key, rms, jitter });
  }
  if (!targets.length) {
    return null;
  }
  return {
    rms: Math.sqrt(
      targets.reduce((sum, target) => sum + target.rms ** 2, 0) /
        targets.length,
    ),
    targets,
  };
}

/** Product guardrails, not published accuracy thresholds: no average can hide a harmed corner. */
export function improvesCalibration(
  candidate: CalibrationComparisonScore,
  baseline: CalibrationComparisonScore,
): boolean {
  if (
    !Number.isFinite(candidate.rms) ||
    candidate.rms >= baseline.rms * 0.8 ||
    !preservesTargetQuality(candidate, baseline)
  ) {
    return false;
  }
  return true;
}

export function preservesTargetQuality(
  candidate: CalibrationComparisonScore,
  baseline: CalibrationComparisonScore,
): boolean {
  if (
    !Number.isFinite(candidate.rms) ||
    candidate.targets.length !== baseline.targets.length
  ) {
    return false;
  }
  return baseline.targets.every((target) => {
    const comparison = candidate.targets.find(
      (other) => other.key === target.key,
    );
    return (
      comparison !== undefined &&
      comparison.rms <= target.rms * 1.15 + 0.01 &&
      comparison.jitter <= target.jitter * 1.1 + 0.005
    );
  });
}

const IR_POSTURE_INPUT = "binocular-perspective";
const MAX_REFINEMENT_READINGS_PER_TARGET = 36;

function compatibleIrPostureSamples(
  samples: CalibrationSample[],
  first: RemoteObservation,
  timestamps: Set<number>,
): boolean {
  const featureVersion = remoteFeatureVersion(first);
  for (const { observation, target } of samples) {
    if (
      !Number.isFinite(observation.timestamp) ||
      timestamps.has(observation.timestamp) ||
      observation.width !== first.width ||
      observation.height !== first.height ||
      observation.source !== first.source ||
      observation.source === "video" ||
      remoteFeatureVersion(observation) !== featureVersion ||
      !validObservation(observation, first.feature?.length) ||
      !personalizedFeatures(observation, IR_POSTURE_INPUT) ||
      target.length !== 2 ||
      !target.every(
        (value) => Number.isFinite(value) && value >= 0 && value <= 1,
      )
    ) {
      return false;
    }
    timestamps.add(observation.timestamp);
  }
  return true;
}

export function canRefineIrPosture(
  baseline: RemoteCalibration,
  spatial: CalibrationSample[],
): boolean {
  const first = spatial[0]?.observation;
  if (
    baseline.mode !== "ir" ||
    baseline.poseKind !== "face" ||
    baseline.inputKind !== IR_POSTURE_INPUT ||
    baseline.sphereModel ||
    baseline.motionFit ||
    baseline.headCorrection ||
    !first ||
    first.width <= 0 ||
    first.height <= 0 ||
    !Number.isFinite(first.width + first.height) ||
    remoteFeatureVersion(first) !== baseline.featureVersion ||
    !compatibleIrPostureSamples(spatial, first, new Set())
  ) {
    return false;
  }
  const counts = new Map<string, number>();
  for (const { target } of spatial) {
    const key = target.join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return CALIBRATION_TARGETS.every(
    (target) =>
      (counts.get(target.join(",")) ?? 0) >=
      SCREEN_FIXATION_HOLD.minimumSamples,
  );
}

function chronological(samples: CalibrationSample[]): CalibrationSample[] {
  return samples.sort(
    (a, b) => a.observation.timestamp - b.observation.timestamp,
  );
}

function refinementTraining(samples: CalibrationSample[]): CalibrationSample[] {
  const groups = new Map<string, CalibrationSample[]>();
  for (const sample of samples) {
    const key = sample.target.join(",");
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }
  return chronological(
    [...groups.values()].flatMap((group) =>
      chronological(group).slice(-MAX_REFINEMENT_READINGS_PER_TARGET),
    ),
  );
}

function refinementScore(
  readings: ValidationReading[],
  viewport: ValidationViewport,
): CalibrationComparisonScore | null {
  const metrics = evaluateValidation(readings, viewport);
  const diagonal = Math.hypot(viewport.width, viewport.height);
  if (
    metrics.sampleCount !== readings.length ||
    metrics.targetCount !== VALIDATION_TARGETS.length ||
    metrics.rmsPixels === null ||
    !Number.isFinite(metrics.rmsPixels)
  ) {
    return null;
  }
  const targets: CalibrationComparisonScore["targets"] = [];
  for (const target of metrics.targets) {
    if (
      target.rmsPixels === null ||
      target.jitterPixels === null ||
      !Number.isFinite(target.rmsPixels) ||
      !Number.isFinite(target.jitterPixels)
    ) {
      return null;
    }
    targets.push({
      key: target.target.join(","),
      rms: target.rmsPixels / diagonal,
      jitter: target.jitterPixels / diagonal,
    });
  }
  return { rms: metrics.rmsPixels / diagonal, targets };
}

/** Compare a fresh posture's five training holds before an independent check. */
export function fitIrPostureRefinement(
  baseline: RemoteCalibration,
  spatial: CalibrationSample[],
  refinement: CalibrationSample[],
  viewport: ValidationViewport,
): IrPostureRefinementResult {
  const rejected: IrPostureRefinementResult = {
    model: baseline,
    samples: spatial,
    accepted: false,
    baselineScore: null,
    candidateScore: null,
  };
  if (
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    !Number.isFinite(Math.hypot(viewport.width, viewport.height)) ||
    !canRefineIrPosture(baseline, spatial) ||
    !compatibleIrPostureSamples(
      refinement,
      spatial[0]!.observation,
      new Set(spatial.map(({ observation }) => observation.timestamp)),
    )
  ) {
    return rejected;
  }
  const lastSpatialTimestamp = spatial.reduce(
    (last, sample) => Math.max(last, sample.observation.timestamp),
    -Infinity,
  );
  const groups = new Map<string, CalibrationSample[]>(
    VALIDATION_TARGETS.map((target) => [target.join(","), []]),
  );
  for (const sample of refinement) {
    const group = groups.get(sample.target.join(","));
    if (!group || sample.observation.timestamp <= lastSpatialTimestamp) {
      return rejected;
    }
    group.push(sample);
  }
  if (
    [...groups.values()].some(
      (group) => group.length < SCREEN_FIXATION_HOLD.minimumSamples,
    )
  ) {
    return rejected;
  }

  const baselineReadings: ValidationReading[] = [];
  const candidateReadings: ValidationReading[] = [];
  for (const [key, heldOut] of groups) {
    const training = refinementTraining([
      ...spatial,
      ...refinement.filter((sample) => sample.target.join(",") !== key),
    ]);
    const fitted = fitPersonalizedCalibration("ir", training, IR_POSTURE_INPUT);
    if (!fitted) {
      return rejected;
    }
    for (const { target, observation } of heldOut) {
      const reading = {
        timestamp: observation.timestamp,
        targetId: key,
        target,
      };
      baselineReadings.push({
        ...reading,
        point: predictRemoteGaze(baseline, observation),
      });
      candidateReadings.push({
        ...reading,
        point: predictRemoteGaze(fitted, observation),
      });
    }
  }
  const byTimestamp = (a: ValidationReading, b: ValidationReading) =>
    a.timestamp - b.timestamp;
  const baselineScore = refinementScore(
    baselineReadings.sort(byTimestamp),
    viewport,
  );
  const candidateScore = refinementScore(
    candidateReadings.sort(byTimestamp),
    viewport,
  );
  const comparison = { ...rejected, baselineScore, candidateScore };
  if (
    !baselineScore ||
    !candidateScore ||
    !improvesCalibration(candidateScore, baselineScore)
  ) {
    return comparison;
  }
  const samples = refinementTraining([...spatial, ...refinement]);
  const model = fitPersonalizedCalibration("ir", samples, IR_POSTURE_INPUT);
  return model ? { ...comparison, model, samples, accepted: true } : comparison;
}
