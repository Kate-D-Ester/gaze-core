import { isRgbMode } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { fitScreenCoordinates } from "../../../../frontend/apps/web/src/features/eye-tracking/calibration-least-squares";
import { pointDistance } from "../../../../frontend/apps/web/src/lib/tracking-math";
import {
  fitBasePointSpatial,
  predictBasePointSpatial,
} from "./base-point-spatial";
import type {
  BasePointSpatialFit,
  BasePointSpatialModel,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-spatial.types";
import { hasRgbBasePoint } from "./base-point-input";
import {
  MAX_WEBCAM_PITCH_GAIN,
  pitchBalancedY,
  webcamGeometryPoint,
} from "./face-perspective";
import {
  fixationMedian,
  median,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
import {
  createRemotePoseSupport,
  MAX_SPATIAL_FIT_ERROR,
  predictRemoteGaze,
  projectRemoteMapping,
  remoteFeatureVersion,
} from "./calibration";
import type {
  BasePointFitIssue,
  BasePointFitResult,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-calibration.types";
import {
  RGB_BASE_MODEL_VERSION,
  WEBCAM_DIRECTION_VERSION,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/rgb-model-version";
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  RemoteMode,
  RemoteObservation,
  WebcamFixation,
  WebcamReadout,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { PERSONAL_TARGETS } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-calibration";
export * from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-calibration";

/** A median fixation center resists isolated detections without hiding live-frame jitter. */
export function fixationCenter(group: CalibrationSample[]): Point {
  return fixationMedian(group.map(({ observation }) => observation.basePoint!));
}

function fitWebcamReadout(
  groups: CalibrationSample[][],
  targets: Point[],
  read: (observation: RemoteObservation) => Point | null | undefined,
  maxHeldOutError: number,
): WebcamReadout | undefined {
  const frames = groups.map((group) =>
    group.flatMap(({ observation }) => {
      const point = read(observation);
      return point?.every(Number.isFinite) ? [point] : [];
    }),
  );
  if (frames.some((group) => group.length < 12)) {
    return undefined;
  }
  const centers = frames.map(fixationMedian);
  const fit = fitBasePointSpatial(centers, targets, frames);
  if (
    !fit ||
    fit.heldOutModels.some((model, index) => {
      const point = predictBasePointSpatial(model, centers[index]!);
      const target = targets[index]!;
      return (
        !point ||
        Math.hypot(point[0] - target[0], point[1] - target[1]) > maxHeldOutError
      );
    })
  ) {
    return fitIndependentAxes(centers, targets, maxHeldOutError);
  }
  const { featureMean, featureScale, coefficients } = fit.model;
  return { featureMean, featureScale, coefficients };
}

function fitScreenAxis(
  centers: Point[],
  targets: Point[],
  axis: number,
  exclude: number,
) {
  const rows = centers.flatMap((p, i) =>
    i === exclude ? [] : [[1, p[axis]!]],
  );
  return fitScreenCoordinates(
    rows,
    targets.filter((_, i) => i !== exclude),
  )?.[axis];
}

function fitPitchBalance(
  groups: CalibrationSample[][],
  targets: Point[],
  mode: RemoteMode,
  appearance: BasePointSpatialFit,
): Point | undefined {
  const frames = groups.map((group) =>
    group.flatMap(({ observation }) => {
      const projected = webcamGeometryPoint(observation, mode);
      return projected ? [{ projected, base: observation.basePoint! }] : [];
    }),
  );
  if (frames.some((group) => group.length < 12)) {
    return;
  }
  const centers = frames.map((group) =>
    fixationMedian(group.map(({ projected }) => projected)),
  );
  const fit = (exclude: number): Point | undefined => {
    const row = fitScreenAxis(centers, targets, 1, exclude);
    if (row && row[1]! > 0 && row[1]! <= MAX_WEBCAM_PITCH_GAIN) {
      return [row[0]!, row[1]!];
    }
  };
  for (const [index, group] of frames.entries()) {
    const axis = fit(index);
    if (!axis) {
      return;
    }
    let squared = 0;
    for (const { base, projected } of group) {
      const point = predictBasePointSpatial(
        appearance.heldOutModels[index]!,
        base,
      );
      if (!point) {
        return;
      }
      const vertical = pitchBalancedY(point[1], projected[1], axis);
      squared += (vertical - targets[index]![1]) ** 2;
    }
    if (!(squared / group.length <= MAX_SPATIAL_FIT_ERROR ** 2)) {
      return;
    }
  }
  return fit(-1);
}

function axisMapping(x?: number[], y?: number[]): BasePointSpatialModel {
  return {
    featureMean: [0, 0],
    featureScale: [1, 1],
    coefficients: [
      x ? [x[0]!, x[1]!, 0] : [0, 0, 0],
      y ? [y[0]!, 0, y[1]!] : [0, 0, 0],
    ],
  };
}

/** A bad vertical eye signal need not discard a separately verified horizontal signal. */
function fitIndependentAxes(
  centers: Point[],
  targets: Point[],
  maxError: number,
): WebcamReadout | undefined {
  const errors = centers.map((p, i) =>
    [0, 1].map((axis) => {
      const row = fitScreenAxis(centers, targets, axis, i);
      return row
        ? Math.abs(row[0]! + row[1]! * p[axis]! - targets[i]![axis]!)
        : Infinity;
    }),
  );
  const both = errors.every((e) => Math.hypot(e[0]!, e[1]!) <= maxError);
  // Reserve an equal share of the squared 2D error budget for each independent axis.
  const accepted = [0, 1].map(
    (axis) => both || errors.every((e) => e[axis]! <= maxError / Math.SQRT2),
  );
  const x = accepted[0] ? fitScreenAxis(centers, targets, 0, -1) : undefined;
  const y = accepted[1] ? fitScreenAxis(centers, targets, 1, -1) : undefined;
  if (!x && !y) {
    return undefined;
  }
  let axis: WebcamReadout["axis"] = "both";
  if (!x || !y) {
    axis = x ? "horizontal" : "vertical";
  }
  return { axis, ...axisMapping(x, y) };
}

/** BlazeGaze already supplies screen X and Y. With five dots a coupled fit can
 * mistake different corner responses for shear. Check a scale and offset per axis. */
function fitAxisAlignedBase(
  centers: Point[],
  targets: Point[],
): BasePointSpatialFit | null {
  function fit(exclude: number): BasePointSpatialModel | null {
    const x = fitScreenAxis(centers, targets, 0, exclude);
    const y = fitScreenAxis(centers, targets, 1, exclude);
    if (!x || !y || x[1]! <= 0 || y[1]! <= 0) {
      return null;
    }
    return { ...axisMapping(x, y), spatialBasis: "affine" };
  }
  const model = fit(-1);
  const heldOutModels: BasePointSpatialModel[] = [];
  for (let i = 0; i < targets.length; i++) {
    const fold = fit(i);
    if (!fold) {
      return null;
    }
    heldOutModels.push(fold);
  }
  return model && { model, heldOutModels, regularization: 0 };
}

function scoreHeldOutDots(
  fit: BasePointSpatialFit,
  centers: Point[],
  frames: Point[][],
  targets: Point[],
) {
  const retryTargets: Point[] = [];
  let centerSquared = 0;
  let frameSquared = 0;
  for (const [i, target] of targets.entries()) {
    const squaredError = (point: Point) => {
      const estimate = predictBasePointSpatial(fit.heldOutModels[i]!, point);
      return estimate
        ? (estimate[0] - target[0]) ** 2 + (estimate[1] - target[1]) ** 2
        : Infinity;
    };
    const center = squaredError(centers[i]!);
    const group = frames[i]!;
    const mean =
      group.reduce((sum, point) => sum + squaredError(point), 0) / group.length;
    if (Math.max(center, mean) > MAX_SPATIAL_FIT_ERROR ** 2) {
      retryTargets.push(target);
    }
    centerSquared += center;
    frameSquared += mean;
  }
  return {
    centerRms: Math.sqrt(centerSquared / targets.length),
    frameRms: Math.sqrt(frameSquared / targets.length),
    retryTargets,
  };
}

function fitWebcamFixations(
  model: RemoteCalibration,
  groups: CalibrationSample[][],
): WebcamFixation[] | undefined {
  const { webcamGeometry, webcamDirection } = model;
  if (
    !webcamGeometry ||
    webcamGeometry.axis === "vertical" ||
    !webcamDirection ||
    webcamDirection.axis === "horizontal"
  ) {
    return;
  }

  const centers: Omit<WebcamFixation, "radius">[] = [];
  for (const group of groups) {
    const cues: Point[] = [];
    const estimates: Point[] = [];
    for (const { observation } of group) {
      const geometry = webcamGeometryPoint(observation, model.mode);
      const direction = observation.webcamDirection;
      if (
        !geometry ||
        direction?.length !== 2 ||
        !direction.every(Number.isFinite)
      ) {
        continue;
      }
      const cue: Point = [
        projectRemoteMapping(webcamGeometry, geometry)[0],
        projectRemoteMapping(webcamDirection, direction)[1],
      ];
      const point = predictRemoteGaze(model, observation);
      if (point && cue.every(Number.isFinite)) {
        cues.push(cue);
        estimates.push(point);
      }
    }
    if (cues.length < 12) {
      return;
    }
    const cue = fixationMedian(cues);
    centers.push({
      target: group[0]!.target,
      cue,
      baseline: fixationMedian(estimates),
      spread: Math.max(
        0.001,
        3 * median(cues.map((point) => pointDistance(point, cue))),
      ),
    });
  }
  // The supports cannot overlap, even if two measured dots are closer than intended.
  const anchors = centers.map((anchor, index) => {
    const neighbors = centers.filter((_, i) => i !== index);
    const radius =
      0.5 *
      Math.min(
        ...neighbors.map((other) =>
          Math.min(
            pointDistance(other.cue, anchor.cue),
            pointDistance(other.target, anchor.target),
          ),
        ),
      );
    return {
      ...anchor,
      radius,
      spread: Math.min(radius, anchor.spread),
    };
  });
  return anchors.every(({ radius }) => radius > 0) ? anchors : undefined;
}

function failedFit(
  issue: BasePointFitIssue,
  retryTargets = PERSONAL_TARGETS,
): BasePointFitResult {
  return { model: null, issue, retryTargets };
}

/** Personalize the existing RGB estimate; keep failure reasons separate from accuracy. */
export function analyzeBasePointCalibration(
  mode: RemoteMode,
  input: CalibrationSample[],
  targets = PERSONAL_TARGETS,
): BasePointFitResult {
  if (mode === "ir") {
    return failedFit("incompatible-readings", targets);
  }
  const samples = input.filter(
    (sample) =>
      hasRgbBasePoint(sample.observation) &&
      targets.some(
        (target) =>
          target[0] === sample.target[0] && target[1] === sample.target[1],
      ),
  );
  const versions = new Set(
    samples.map((sample) => remoteFeatureVersion(sample.observation)),
  );
  if (versions.size > 1) {
    return failedFit("incompatible-readings", targets);
  }
  const groups = targets.map((target) =>
    samples.filter(
      (sample) =>
        sample.target[0] === target[0] && sample.target[1] === target[1],
    ),
  );
  const missingTargets = targets.filter(
    (_, index) => groups[index]!.length < 18,
  );
  if (missingTargets.length > 0) {
    return failedFit("missing-readings", missingTargets);
  }
  const points = groups.map(fixationCenter);
  const frameGroups = groups.map((group) =>
    group.map((sample) => sample.observation.basePoint!),
  );
  const fiveDotWebcam = isRgbMode(mode) && targets.length === 5;
  let fitted = fitBasePointSpatial(points, targets, frameGroups);
  if (!fitted) {
    return failedFit("insufficient-response", targets);
  }
  let score = scoreHeldOutDots(fitted, points, frameGroups, targets);
  if (
    !Number.isFinite(score.frameRms) ||
    !(score.centerRms <= MAX_SPATIAL_FIT_ERROR)
  ) {
    const alternate = fiveDotWebcam && fitAxisAlignedBase(points, targets);
    if (!alternate) {
      return failedFit("insufficient-response", targets);
    }
    score = scoreHeldOutDots(alternate, points, frameGroups, targets);
    // Recovery must also pass on individual frames so a noisy hold cannot gain acceptance from its median alone.
    if (!(Math.max(score.centerRms, score.frameRms) <= MAX_SPATIAL_FIT_ERROR)) {
      return failedFit(
        "insufficient-response",
        score.retryTargets.length ? score.retryTargets : targets,
      );
    }
    fitted = alternate;
  }
  const geometry = fiveDotWebcam
    ? fitWebcamReadout(
        groups,
        targets,
        (observation) => webcamGeometryPoint(observation, mode),
        0.35,
      )
    : undefined;
  const direction = fiveDotWebcam
    ? fitWebcamReadout(
        groups,
        targets,
        (reading) => reading.webcamDirection,
        0.3,
      )
    : undefined;
  const pitch = geometry && fitPitchBalance(groups, targets, mode, fitted);
  const singleEye: NonNullable<RemoteCalibration["webcamSingleEye"]> = {};
  if (fiveDotWebcam) {
    for (const eye of ["leftEye", "rightEye"] as const) {
      const readout = fitWebcamReadout(
        groups,
        targets,
        (observation) => webcamGeometryPoint(observation, mode, eye),
        0.25,
      );
      if (readout && (readout.axis === undefined || readout.axis === "both")) {
        singleEye[eye] = { ...readout, version: "webcam-geometry-v1" };
      }
    }
  }
  const model: RemoteCalibration = {
    mode,
    inputKind: "base-point",
    baseModelVersion: RGB_BASE_MODEL_VERSION,
    featureVersion: remoteFeatureVersion(samples[0]!.observation),
    ...fitted.model,
    regularization: fitted.regularization,
    crossValidationError: score.frameRms,
    poseKind: "face",
    ...createRemotePoseSupport(samples),
    targetCount: groups.length,
    sampleCount: samples.length,
    ...(geometry && {
      webcamGeometry: { ...geometry, version: "webcam-geometry-v1" },
    }),
    ...(pitch && { webcamPitch: pitch }),
    ...((singleEye.leftEye || singleEye.rightEye) && {
      webcamSingleEye: singleEye,
    }),
    ...(direction && {
      webcamDirection: { ...direction, version: WEBCAM_DIRECTION_VERSION },
    }),
  };
  const fixations = fitWebcamFixations(model, groups);
  if (fixations) {
    model.webcamFixations = fixations;
  }
  return { model, issue: null, retryTargets: [] };
}

export function fitBasePointCalibration(
  mode: RemoteMode,
  input: CalibrationSample[],
): RemoteCalibration | null {
  return analyzeBasePointCalibration(mode, input).model;
}
