import { pointDistance } from "../../../../frontend/apps/web/src/lib/tracking-math";
import type { SessionAlignment } from "../../../../frontend/apps/web/src/features/tracking-calibration/session-alignment.types";
import { hasRgbBasePoint, predictBasePointCandidate } from "./base-point-input";
import { RGB_FEATURE_COUNT } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/rgb-features";
import { RGB_EMBEDDING_SIZE } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/rgb-model-version";
import { fitRemoteFeatures } from "./feature-regression";
import {
  IR_PERSPECTIVE_VERSION,
  IR_PERSPECTIVE_MIN_SCALES,
  inferIrSphereObservation,
} from "./ir-perspective";
import { applyRemoteHeadCorrection } from "./head-motion-calibration";
import {
  pitchBalancedY,
  webcamDepthTravel,
  webcamFocalLength,
  webcamGeometryPoint,
} from "./face-perspective";
import {
  personalizedFeatures,
  personalizedFeatureVersion,
  isBinocularInput,
} from "./personalized-features";
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  RemoteMode,
  RemoteObservation,
  PersonalizedInputKind,
  ValidationResult,
  WebcamFixation,
  ViewportProjection,
  WebcamPredictionFrame,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { isRgbMode } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import {
  VALIDATION_POSE_MARGINS,
  poseVector,
  validObservation,
  remoteFeatureVersion,
  createRemotePoseSupport,
  webcamTurn,
  nearestPoseDistance,
  NEAR_FRONTAL_RAD,
  evaluateCapturedPoints,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration";
export * from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration";

const MAX_AUTOMATIC_WEBCAM_CORRECTION = 0.35;
const WEBCAM_HORIZONTAL_AGREEMENT = 0.18;
const LARGE_ROTATION_RAD = 0.2;
// Normalized screen distance, used only for fitting support, never as verified accuracy.
export const MAX_SPATIAL_FIT_ERROR = 0.24;
function targetKey(target: Point): string {
  return target.join(",");
}
function groupSamples(
  samples: CalibrationSample[],
): Map<string, CalibrationSample[]> {
  const groups = new Map<string, CalibrationSample[]>();
  for (const sample of samples) {
    const key = targetKey(sample.target);
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }
  return groups;
}

/** Reject a compact IR fit driven only by pose, or by a single ocular axis. */
function hasBinocularOcularCoverage(
  groups: Map<string, CalibrationSample[]>,
): boolean {
  const ocularPoints: Point[] = [];
  for (const group of groups.values()) {
    let x = 0;
    let y = 0;
    for (const sample of group) {
      const feature = sample.observation.feature!;
      if (feature.length < 4) {
        return false;
      }
      // Use eye-local offsets: rolling a constant offset must not invent eye-motion coverage.
      x += (feature[0]! + feature[2]!) / 2;
      y += (feature[1]! + feature[3]!) / 2;
    }
    ocularPoints.push([x / group.length, y / group.length]);
  }
  // Units are fractions of canthus span. This is a degeneracy guard, not an accuracy score.
  const minimumOcularSpan = 0.005;
  for (const axis of [0, 1]) {
    const values = ocularPoints.map((point) => point[axis]!);
    if (Math.max(...values) - Math.min(...values) < minimumOcularSpan) {
      return false;
    }
  }
  const meanX =
    ocularPoints.reduce((sum, point) => sum + point[0], 0) /
    ocularPoints.length;
  const meanY =
    ocularPoints.reduce((sum, point) => sum + point[1], 0) /
    ocularPoints.length;
  let varianceX = 0;
  let varianceY = 0;
  let covariance = 0;
  for (const [x, y] of ocularPoints) {
    const dx = x - meanX;
    const dy = y - meanY;
    varianceX += dx * dx;
    varianceY += dy * dy;
    covariance += dx * dy;
  }
  const varianceProduct = varianceX * varianceY;
  const normalizedDeterminant =
    (varianceProduct - covariance * covariance) / varianceProduct;
  return Number.isFinite(normalizedDeterminant) && normalizedDeterminant > 0.01;
}
/**
 * A still-head grid cannot separate incidental head pose from gaze direction.
 * Appearance fits may learn individual pose axes that vary within many holds.
 */
function rgbSpatialColumns(samples: CalibrationSample[]): number[] | undefined {
  const dimension = samples[0]?.observation.feature?.length;
  if (dimension === RGB_FEATURE_COUNT) {
    return [0, 1, 2, 3, 4, 5];
  }
  const gazeColumns = RGB_EMBEDDING_SIZE + 4;
  if (dimension !== gazeColumns + VALIDATION_POSE_MARGINS.length) {
    return undefined;
  }
  const columns = Array.from({ length: gazeColumns }, (_, index) => index);
  const poses = [...groupSamples(samples).values()].map((group) =>
    group.flatMap(({ observation }) =>
      observation.pose ? [poseVector(observation.pose)] : [],
    ),
  );
  for (const [axis, minimumSpan] of VALIDATION_POSE_MARGINS.entries()) {
    const movingHolds = poses.filter((hold) => {
      if (hold.length < 3) {
        return false;
      }
      const values = hold.map((pose) => pose[axis]!).sort((a, b) => a - b);
      const trim = Math.floor(values.length * 0.1);
      return values[values.length - 1 - trim]! - values[trim]! >= minimumSpan;
    });
    if (movingHolds.length > poses.length / 2) {
      columns.push(gazeColumns + axis);
    }
  }
  return columns;
}

export function trainRemoteMapping(
  samples: CalibrationSample[],
  regularization: number,
  compactRgb = false,
) {
  const activeColumns = compactRgb ? rgbSpatialColumns(samples) : undefined;
  const model = fitRemoteFeatures(
    samples.map((sample) => ({
      feature: activeColumns
        ? activeColumns.map(
            (column) => sample.observation.feature?.[column] ?? NaN,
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
    },
  );
  if (!model || !activeColumns) {
    return model;
  }
  // Existing profiles and inference use the full bank. An untrained axis has
  // exactly zero weight, regardless of the observed pose or feature magnitude.
  const dimension = samples[0]!.observation.feature!.length;
  const expand = (values: number[], fill: number): number[] => {
    const full = Array<number>(dimension).fill(fill);
    for (const [index, column] of activeColumns.entries()) {
      full[column] = values[index]!;
    }
    return full;
  };
  const [x, y] = model.coefficients;
  return {
    featureMean: expand(model.featureMean, 0),
    featureScale: expand(model.featureScale, 1),
    coefficients: [
      [x[0]!, ...expand(x.slice(1), 0)],
      [y[0]!, ...expand(y.slice(1), 0)],
    ] as [number[], number[]],
  };
}
export function projectRemoteMapping(
  model: Pick<
    RemoteCalibration,
    "featureMean" | "featureScale" | "coefficients"
  >,
  feature: number[],
): Point {
  const row = [
    1,
    ...feature.map(
      (f, j) => (f - model.featureMean[j]!) / model.featureScale[j]!,
    ),
  ];
  return model.coefficients.map((coefficient) =>
    coefficient.reduce((sum, c, i) => sum + c * row[i]!, 0),
  ) as Point;
}
export function fitRemoteCalibration(
  mode: RemoteMode,
  input: CalibrationSample[],
  compactRgb = false,
): RemoteCalibration | null {
  const dimension = input.find((s) => validObservation(s.observation))
    ?.observation.feature?.length;
  if (!dimension || dimension > 64) {
    return null;
  }
  const samples = input.filter(
    (s) =>
      validObservation(s.observation, dimension) &&
      s.target.every((t) => Number.isFinite(t) && t >= 0 && t <= 1),
  );
  const versionedRgb = samples.some(
    (sample) => sample.observation.baseModelVersion !== undefined,
  );
  if (
    versionedRgb &&
    (mode === "ir" ||
      dimension !== RGB_FEATURE_COUNT ||
      samples.some((sample) => !hasRgbBasePoint(sample.observation)))
  ) {
    return null;
  }
  if (
    new Set(samples.map((sample) => remoteFeatureVersion(sample.observation)))
      .size !== 1
  ) {
    return null;
  }
  const groups = groupSamples(samples);
  if (
    groups.size < 9 ||
    samples.length < 27 ||
    [...groups.values()].some((group) => group.length < 3)
  ) {
    return null;
  }
  if (
    ["ir-camera-axes-v1", "ir-camera-axes-v2"].includes(
      remoteFeatureVersion(samples[0]!.observation),
    ) &&
    !hasBinocularOcularCoverage(groups)
  ) {
    return null;
  }
  const targets = [...groups.values()].map((group) => group[0]!.target);
  if (
    [0, 1].some(
      (axis) =>
        Math.max(...targets.map((t) => t[axis]!)) -
          Math.min(...targets.map((t) => t[axis]!)) <
        0.5,
    )
  ) {
    return null;
  }
  if (
    samples.some(
      (s) => s.observation.pose!.kind !== samples[0]!.observation.pose!.kind,
    )
  ) {
    return null;
  }
  let best = { regularization: 0, error: Infinity, squaredError: Infinity };
  // Whole target groups stay together: nearby frames and repeated pose passes must never leak into validation.
  for (const regularization of [0.001, 0.01, 0.1, 1, 10]) {
    let error = 0;
    let squaredError = 0;
    for (const [key, heldOut] of groups) {
      const model = trainRemoteMapping(
        samples.filter((s) => targetKey(s.target) !== key),
        regularization,
        compactRgb,
      );
      if (!model) {
        error = Infinity;
        break;
      }
      for (const sample of heldOut) {
        const point = projectRemoteMapping(model, sample.observation.feature!);
        const distance = Math.hypot(
          point[0] - sample.target[0],
          point[1] - sample.target[1],
        );
        error += distance / heldOut.length;
        squaredError += (distance * distance) / heldOut.length;
      }
    }
    error /= groups.size;
    if (error < best.error) {
      best = {
        regularization,
        error,
        squaredError: squaredError / groups.size,
      };
    }
  }
  if (!Number.isFinite(best.error) || best.error > MAX_SPATIAL_FIT_ERROR) {
    return null;
  }
  const model = trainRemoteMapping(samples, best.regularization, compactRgb);
  if (!model) {
    return null;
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
  };
}

export function personalizedReadings(
  samples: CalibrationSample[],
  kind: PersonalizedInputKind | null,
  purpose: "spatial" | "motion",
): CalibrationSample[] | null {
  if (kind === null) {
    return samples;
  }
  const transformed: CalibrationSample[] = [];
  for (const sample of samples) {
    const feature = personalizedFeatures(sample.observation, kind);
    if (!feature) {
      return null;
    }
    transformed.push({
      ...sample,
      observation: {
        ...sample.observation,
        feature,
        ...(purpose === "spatial" ? { baseModelVersion: undefined } : {}),
        featureVersion: personalizedFeatureVersion(kind),
      },
    });
  }
  return transformed;
}

/** Transform a complete reading set, never improve a score by dropping difficult frames. */
export function fitPersonalizedCalibration(
  mode: RemoteMode,
  samples: CalibrationSample[],
  kind: PersonalizedInputKind,
  compactRgb = false,
): RemoteCalibration | null {
  if (!isBinocularInput(kind) && mode === "ir") {
    return null;
  }
  if (isBinocularInput(kind) && mode !== "ir") {
    return null;
  }
  if (
    !samples.length ||
    samples.some(
      (sample) =>
        !validObservation(sample.observation) ||
        sample.observation.source === "video",
    )
  ) {
    return null;
  }
  if (
    new Set(samples.map((sample) => remoteFeatureVersion(sample.observation)))
      .size !== 1
  ) {
    return null;
  }
  if (
    !isBinocularInput(kind) &&
    samples.some((sample) => !hasRgbBasePoint(sample.observation))
  ) {
    return null;
  }
  if (
    isBinocularInput(kind) &&
    !hasBinocularOcularCoverage(groupSamples(samples))
  ) {
    return null;
  }
  const transformed = personalizedReadings(samples, kind, "spatial");
  if (!transformed) {
    return null;
  }
  const fitted = fitRemoteCalibration(mode, transformed, compactRgb);
  if (!fitted) {
    return null;
  }
  return {
    ...fitted,
    inputKind: kind,
    representationVersion: personalizedFeatureVersion(kind),
    featureVersion: remoteFeatureVersion(samples[0]!.observation),
    baseModelVersion: samples[0]!.observation.baseModelVersion,
  };
}
/** Evaluate the frozen spatial mapping, including at new valid head poses. */
export function predictRemoteGazeWithoutHeadCorrection(
  calibration: RemoteCalibration,
  observation: RemoteObservation,
): Point | null {
  if (calibration.sphereModel) {
    if (
      calibration.mode !== "ir" ||
      calibration.poseKind !== "face" ||
      calibration.headCorrection ||
      calibration.inputKind !== "binocular-perspective" ||
      calibration.representationVersion !== IR_PERSPECTIVE_VERSION
    ) {
      return null;
    }
    return (
      inferIrSphereObservation(calibration.sphereModel, observation)?.point ??
      null
    );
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
        : calibration.featureMean.length,
    ) ||
    observation.pose?.kind !== calibration.poseKind
  ) {
    return null;
  }
  if (calibration.inputKind === "base-point") {
    return predictBasePointCandidate(calibration, observation);
  }
  let feature = observation.feature!;
  if (calibration.inputKind) {
    if (
      calibration.representationVersion !==
      personalizedFeatureVersion(calibration.inputKind)
    ) {
      return null;
    }
    const personalized = personalizedFeatures(
      observation,
      calibration.inputKind,
    );
    if (
      !personalized ||
      personalized.length !== calibration.featureMean.length
    ) {
      return null;
    }
    feature = personalized;
  }
  const point = projectRemoteMapping(calibration, feature);
  return point.every(Number.isFinite) ? point : null;
}

export function predictRemoteGaze(
  calibration: RemoteCalibration,
  observation: RemoteObservation,
): Point | null {
  return applyMovementAdjustment(
    predictUnadjustedGaze(calibration, observation),
    calibration,
    observation,
  );
}

// Movement checks measure residual error on the currently active predictor.
export function applyMovementAdjustment(
  point: Point | null,
  calibration: RemoteCalibration,
  observation: RemoteObservation,
): Point | null {
  const drift = calibration.webcamDrift;
  const pose = observation.pose;
  if (!point || !pose || observation.singleRgbEye) {
    return point;
  }
  if (calibration.webcamTurnGain !== undefined) {
    const turn = webcamTurn(pose, calibration.poseBounds);
    return [
      point[0],
      point[1] + turnAdjustment(calibration.webcamTurnGain, turn),
    ];
  }
  if (!drift) {
    return point;
  }
  const value =
    drift.axis === "scale" ? Math.log(pose.scale) : pose[drift.axis];
  if (value === null || !Number.isFinite(value)) {
    return point;
  }
  return applyWebcamDrift(point, value, drift);
}

function supportedEdgeReach(distance: number, yaw: number, evidence: number) {
  const direction = Math.sign(yaw);
  const reach = direction * distance;
  const remaining = 0.5 - reach;
  const irisSupport = direction * evidence;
  return Math.max(0, Math.min(reach, remaining / 2, irisSupport * 0.7));
}

function outsideDistance(value: number) {
  return Math.max(0, -value, value - 1);
}

export function dampAddedOvershoot(original: number, corrected: number) {
  const added = outsideDistance(corrected) - outsideDistance(original);
  if (added <= 0) {
    return corrected;
  }
  const reduction = Math.min(added / 2, MAX_AUTOMATIC_WEBCAM_CORRECTION);
  return corrected - Math.sign(corrected - original) * reduction;
}

export function compensateWebcamTurn(
  point: Point,
  geometryX: number,
  verticalCue: number,
  yaw: number,
  rotation: number,
  disagreement: number,
): Point {
  const turn = Math.abs(yaw);
  const oblique = Math.min(1, Math.max(0, (turn - 0.4) / 0.2));
  const compression = Math.min(1, Math.max(0, (turn - 0.1) / 0.25));
  const distance = point[0] - 0.5;
  const margin = Math.min(1, Math.max(0, (0.5 - Math.abs(distance)) / 0.2));
  const expansion = distance * 0.4 * compression * margin ** 2;
  const evidence = geometryX - point[0];
  const recovery = evidence * yaw > 0 ? 0.3 * evidence : 0;
  const blended = expansion * (1 - oblique) + recovery * oblique;
  const reach = supportedEdgeReach(distance, yaw, evidence) * compression;
  const horizontal =
    reach > Math.abs(blended) ? Math.sign(yaw) * reach : blended;
  const limit = Math.min(0.12, disagreement);
  const tilt = Math.min(1, Math.max(0, (rotation - 0.12) / 0.2));
  const vertical =
    tilt * 0.6 * Math.max(0, Math.min(0.2, verticalCue - point[1]));
  return [
    point[0] + Math.max(-limit, Math.min(limit, horizontal)),
    point[1] + vertical,
  ];
}

function predictUnadjustedGaze(
  calibration: RemoteCalibration,
  observation: RemoteObservation,
): Point | null {
  const eye = observation.singleRgbEye;
  if (
    eye &&
    isRgbMode(calibration.mode) &&
    calibration.inputKind === "base-point"
  ) {
    const mapping = calibration.webcamSingleEye?.[eye];
    if (
      !mapping ||
      !validObservation(observation) ||
      observation.source === "video"
    ) {
      return null;
    }
    const ray = webcamGeometryPoint(observation, calibration.mode, eye);
    const projected = ray && projectRemoteMapping(mapping, ray);
    return projected?.every(Number.isFinite) ? projected : null;
  }
  const point = predictRemoteGazeWithoutHeadCorrection(
    calibration,
    observation,
  );
  if (!point) {
    return point;
  }
  if (calibration.motionFit?.movingReadout) {
    return applyWebcamMovingReadout(
      point,
      observation,
      calibration.poseSamples,
      calibration.motionFit.movingReadout,
    );
  }
  if (!calibration.headCorrection) {
    const { webcamGeometry, webcamDirection, webcamFixations, webcamPitch } =
      calibration;
    if ((!webcamGeometry && !webcamDirection) || !observation.pose) {
      return point;
    }
    const pose = poseVector(observation.pose);
    const distance = nearestPoseDistance(pose, calibration.poseSamples);
    const movement = Math.min(1, Math.max(0, (distance - 1.5) / 1.5));
    const { min, max } = calibration.poseBounds;
    const excursion = (axis: number) =>
      pose[axis]! - Math.max(min[axis]!, Math.min(pose[axis]!, max[axis]!));
    const rotation = Math.hypot(excursion(0), excursion(2));
    const nearFrontal = Math.max(
      0,
      Math.min(1, 2 - rotation / NEAR_FRONTAL_RAD),
    );
    let corrected = point;
    let geometricPoint: Point | null = null;
    const projected =
      webcamGeometry && webcamGeometryPoint(observation, calibration.mode);
    if (webcamGeometry && projected) {
      geometricPoint = projectRemoteMapping(webcamGeometry, projected);
      corrected = blendScreenPoints(
        point,
        geometricPoint,
        webcamGeometry.axis ? 0.45 : 0.45 * movement,
        MAX_AUTOMATIC_WEBCAM_CORRECTION,
        webcamGeometry.axis,
      );
    }
    if (
      webcamDirection &&
      observation.webcamDirection?.length === 2 &&
      observation.webcamDirection.every(Number.isFinite)
    ) {
      const travel = webcamDepthTravel(
        observation.pose,
        calibration.poseSamples,
      );
      const angle = Math.max(Math.abs(pose[0]!), Math.abs(pose[1]!));
      const rayWeight = Math.max(0, 1 - Math.max(0, angle - 0.18) / 0.12);
      const factor = 1 + travel * rayWeight;
      const x = observation.webcamDirection[0] * factor;
      const y = observation.webcamDirection[1] * factor;
      const focal = webcamFocalLength(observation, calibration.mode);
      // Use only displacement beyond the observed setup range. The network
      // already accounts for part of the motion of the eye origin.
      const originShift = (index: number, pixels: number) => {
        const delta = (0.5 * movement * excursion(index) * pixels) / focal;
        return Number.isFinite(delta)
          ? Math.max(-0.15, Math.min(0.15, delta))
          : 0;
      };
      const shift = originShift(3, observation.width);
      const measured = projectRemoteMapping(webcamDirection, [x, y]);
      let directionalPoint = measured;
      if (shift !== 0) {
        const translated = projectRemoteMapping(webcamDirection, [
          x + shift,
          y,
        ]);
        const geometryX =
          webcamGeometry?.axis === "vertical" ? undefined : geometricPoint?.[0];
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
            Math.abs(directionalPoint[0] - geometryX);
        if (!preserveAgreement) {
          directionalPoint = translated;
        }
      }
      const vertical = originShift(4, observation.height);
      if (vertical !== 0 && webcamDirection.axis !== "horizontal") {
        const translated = projectRemoteMapping(webcamDirection, [
          x,
          y + vertical,
        ]);
        directionalPoint = [
          directionalPoint[0],
          directionalPoint[1] + (translated[1] - measured[1]),
        ];
      }
      // When all three screen estimates agree, translating the directional
      // estimate again would undo a real gaze shift. Limit the extra change
      // on each supported axis to the disagreement observed on this frame.
      if (geometricPoint && directionalPoint !== measured) {
        for (const axis of [0, 1] as const) {
          if (
            webcamGeometry?.axis === (axis === 0 ? "vertical" : "horizontal")
          ) {
            continue;
          }
          const delta = directionalPoint[axis] - measured[axis];
          const disagreement = Math.max(
            Math.abs(point[axis] - measured[axis]),
            Math.abs(geometricPoint[axis] - measured[axis]),
          );
          directionalPoint[axis] =
            measured[axis] +
            Math.sign(delta) * Math.min(Math.abs(delta), disagreement);
        }
      }
      const directionWeight = webcamDirection.axis
        ? 0.5 + 0.25 * movement
        : 0.25 + 0.5 * movement;
      corrected = blendScreenPoints(
        corrected,
        directionalPoint,
        directionWeight,
        MAX_AUTOMATIC_WEBCAM_CORRECTION,
        webcamDirection.axis,
      );
      if (
        geometricPoint &&
        rotation > LARGE_ROTATION_RAD &&
        !webcamGeometry?.axis &&
        !webcamDirection.axis
      ) {
        corrected = blendScreenPoints(
          corrected,
          medianScreenPoint(point, geometricPoint, measured),
          0.5 * Math.min(1, rotation / LARGE_ROTATION_RAD - 1),
          MAX_AUTOMATIC_WEBCAM_CORRECTION,
        );
      } else if (
        geometricPoint &&
        nearFrontal > 0 &&
        webcamGeometry?.axis !== "vertical" &&
        webcamDirection.axis !== "vertical"
      ) {
        corrected = horizontalConsensus(
          corrected,
          point[0],
          geometricPoint[0],
          directionalPoint[0],
          nearFrontal,
        );
      }
      if (webcamFixations && geometricPoint && movement < 1) {
        corrected = correctWebcamFixation(
          corrected,
          [geometricPoint[0], measured[1]],
          webcamFixations,
          1 - movement,
          Boolean(webcamGeometry?.axis),
        );
      }
      if (
        webcamGeometry?.axis !== "vertical" &&
        webcamDirection.axis !== "vertical" &&
        geometricPoint
      ) {
        const overshoot =
          outsideDistance(corrected[0]) - outsideDistance(directionalPoint[0]);
        const trust = Math.max(0, Math.min(0.5, overshoot * 5));
        corrected = blendScreenPoints(
          corrected,
          directionalPoint,
          trust,
          0.12,
          "horizontal",
        );
      }
      if (
        calibration.mode === "webcam" &&
        geometricPoint &&
        webcamGeometry?.axis !== "vertical" &&
        webcamDirection.axis !== "vertical"
      ) {
        if (travel !== 0) {
          const residualTravel = travel * (1 - rayWeight * directionWeight);
          const shiftX = Math.max(
            -0.05,
            Math.min(0.05, (corrected[0] - 0.5) * residualTravel * 0.5),
          );
          corrected = [corrected[0] + shiftX, corrected[1]];
        }
        if (calibration.inputKind === "base-point") {
          const verticalCue =
            webcamDirection.axis === "horizontal"
              ? corrected[1]
              : (point[1] + measured[1]) / 2;
          corrected = compensateWebcamTurn(
            corrected,
            geometricPoint[0],
            verticalCue,
            excursion(0),
            rotation,
            Math.max(
              Math.abs(point[0] - measured[0]),
              Math.abs(geometricPoint[0] - measured[0]),
            ),
          );
          corrected = [
            dampAddedOvershoot(point[0], corrected[0]),
            dampAddedOvershoot(point[1], corrected[1]),
          ];
        }
      }
    }
    if (webcamPitch && projected && nearFrontal > 0) {
      return correctPitch(
        corrected,
        point[1],
        pitchBalancedY(point[1], projected[1], webcamPitch),
        excursion(1),
        nearFrontal,
      );
    }
    return corrected;
  }
  return applyRemoteHeadCorrection(
    calibration.headCorrection,
    observation.pose!,
    point,
  );
}

function horizontalConsensus(
  point: Point,
  appearance: number,
  iris: number,
  direction: number,
  support: number,
): Point {
  const consensus = (iris + direction) / 2;
  const agreement = Math.max(
    0,
    1 - Math.abs(iris - direction) / WEBCAM_HORIZONTAL_AGREEMENT,
  );
  const conflict = Math.min(1, Math.abs(appearance - consensus) / 0.1);
  return blendScreenPoints(
    point,
    [consensus, point[1]],
    support * agreement * conflict,
    MAX_AUTOMATIC_WEBCAM_CORRECTION,
  );
}

function correctPitch(
  point: Point,
  appearance: number,
  balanced: number,
  excursion: number,
  support: number,
): Point {
  const evidence = Math.sign(excursion) * (balanced - appearance);
  if (!(evidence > 0)) {
    return point;
  }
  const weight = Math.min(1, Math.abs(excursion) / 0.1, evidence / 0.04);
  return blendScreenPoints(point, [point[0], balanced], support * weight, 0.15);
}

function medianScreenPoint(
  appearance: Point,
  iris: Point,
  direction: Point,
): Point {
  const median = (axis: 0 | 1) => {
    const lower = Math.min(appearance[axis], iris[axis]);
    const upper = Math.max(appearance[axis], iris[axis]);
    return Math.max(lower, Math.min(direction[axis], upper));
  };
  return [median(0), median(1)];
}

function blendScreenPoints(
  point: Point,
  candidate: Point,
  weight: number,
  maximumCorrection: number,
  axis?: "horizontal" | "vertical" | "both",
): Point {
  const dx = axis === "vertical" ? 0 : candidate[0] - point[0];
  const dy = axis === "horizontal" ? 0 : candidate[1] - point[1];
  const correction = Math.hypot(dx, dy);
  if (!Number.isFinite(correction)) {
    return point;
  }
  const blend = Math.min(weight, maximumCorrection / correction);
  return [point[0] + blend * dx, point[1] + blend * dy];
}

/** Keep the estimator change smaller when an eye is briefly obscured. */
export class WebcamPrediction {
  private binocular: WebcamPredictionFrame | null = null;
  private epoch = 0;

  constructor(private readonly calibration: RemoteCalibration) {}

  predict(observation: RemoteObservation | null, epoch = 0): Point | null {
    if (epoch !== this.epoch) {
      this.binocular = null;
      this.epoch = epoch;
    }
    if (!observation) {
      this.binocular = null;
      return null;
    }
    const current = predictRemoteGaze(this.calibration, observation);
    if (!current) {
      this.binocular = null;
      return null;
    }
    const eye = observation.singleRgbEye;
    if (!eye) {
      if (
        this.calibration.webcamSingleEye &&
        observation.vectors?.leftEye &&
        observation.vectors?.rightEye
      ) {
        this.binocular = { observation, point: current };
      } else {
        this.binocular = null;
      }
      return current;
    }
    const anchor = this.binocular;
    const elapsed =
      observation.timestamp - (anchor?.observation.timestamp ?? -Infinity);
    if (
      !anchor ||
      !(elapsed > 0 && elapsed < 500) ||
      observation.width !== anchor.observation.width ||
      observation.height !== anchor.observation.height
    ) {
      this.binocular = null;
      return current;
    }
    const sameEye = predictRemoteGaze(this.calibration, {
      ...anchor.observation,
      singleRgbEye: eye,
    });
    if (!sameEye) {
      return current;
    }
    const [dx, dy]: Point = [
      anchor.point[0] - sameEye[0],
      anchor.point[1] - sameEye[1],
    ];
    const difference = Math.hypot(dx, dy);
    if (!difference) {
      return current;
    }
    // Preserve eye movement from the current frame. Fade only the bias from
    // switching models as the gaze moves away or the binocular frame ages.
    const proximity = Math.max(0, 1 - pointDistance(current, sameEye) / 0.5);
    const lifetime = Math.min(1, (500 - elapsed) / 350);
    const weight = Math.min(lifetime, proximity, 0.25 / difference);
    return [current[0] + dx * weight, current[1] + dy * weight];
  }
}

function fixationWeight(distance: number, radius: number): number {
  const t = Math.max(0, 1 - distance / radius);
  return t * t * (3 - 2 * t);
}

/** Correct local gain only where the current eyes and pose have calibration support. */
function correctWebcamFixation(
  point: Point,
  cue: Point,
  fixations: WebcamFixation[],
  poseWeight: number,
  independentHorizontal: boolean,
): Point {
  for (const anchor of fixations) {
    const distance = pointDistance(cue, anchor.cue);
    if (!(distance < anchor.radius)) {
      continue;
    }
    const support = fixationWeight(distance, anchor.radius);
    const screenSupport = fixationWeight(
      pointDistance(point, anchor.baseline),
      anchor.radius,
    );
    const { baseline, target } = anchor;
    const measuredBias = Math.max(
      Math.abs(baseline[1] - target[1]),
      Math.abs(anchor.cue[1] - target[1]),
    );
    // Limit gain reduction to the vertical bias actually measured at this dot.
    const reduceOvershoot = (y: number) =>
      y - Math.sign(y - 0.5) * Math.min(measuredBias, 0.1 * Math.abs(y - 0.5));
    const candidate: Point = [
      (point[0] + cue[0] + support * (target[0] - anchor.cue[0])) / 2,
      (reduceOvershoot(point[1]) +
        cue[1] +
        support * (target[1] - anchor.cue[1])) /
        2,
    ];
    // A coupled iris fit supplies location, but only independent iris X can revise X at rest.
    return blendScreenPoints(
      point,
      candidate,
      poseWeight * screenSupport * Math.min(1, 2 * support),
      MAX_AUTOMATIC_WEBCAM_CORRECTION,
      independentHorizontal ? "both" : "vertical",
    );
  }
  return point;
}

/** Weight the moving readout from this frame's pose, without temporal state. */
export function applyWebcamMovingReadout(
  point: Point,
  observation: RemoteObservation,
  restingPoses: number[][],
  mapping: NonNullable<
    NonNullable<RemoteCalibration["motionFit"]>["movingReadout"]
  >,
): Point {
  if (!observation.pose || observation.feature?.length !== RGB_FEATURE_COUNT) {
    return point;
  }
  const pose = poseVector(observation.pose);
  const distance = nearestPoseDistance(pose, restingPoses);
  if (distance <= 1.5) {
    return point;
  }
  const support = nearestPoseDistance(pose, mapping.poseSamples);
  const weight = Math.max(
    0,
    Math.min(1, (distance - 1.5) / 1.5, (4.5 - support) / 1.5),
  );
  if (!(weight > 0)) {
    return point;
  }
  return blendScreenPoints(
    point,
    projectRemoteMapping(mapping, observation.feature),
    weight,
    0.5,
  );
}

export function evaluateRemoteValidation(
  calibration: RemoteCalibration,
  samples: CalibrationSample[],
  width: number,
  height: number,
  offset: Point = [0, 0],
  alignment: SessionAlignment | null = null,
  projection?: ViewportProjection | null,
): ValidationResult | null {
  let tracker = new WebcamPrediction(calibration);
  let lastTarget: number | undefined;
  return evaluateCapturedPoints(
    calibration,
    samples,
    width,
    height,
    offset,
    alignment,
    projection,
    (sample) => {
      if (sample.targetId !== lastTarget) {
        tracker = new WebcamPrediction(calibration);
        lastTarget = sample.targetId;
      }
      return tracker.predict(sample.observation);
    },
  );
}

export function turnAdjustment(gain: number, turn: number) {
  return Math.max(-0.15, Math.min(0.15, gain * turn));
}

export function applyWebcamDrift(
  point: Point,
  value: number,
  drift: NonNullable<RemoteCalibration["webcamDrift"]>,
): Point {
  const fraction = Math.max(
    0,
    Math.min(1, (value - drift.reference) / drift.travel),
  );
  return [
    point[0] + fraction * drift.correction[0],
    point[1] + fraction * drift.correction[1],
  ];
}
