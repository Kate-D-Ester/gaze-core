import { isRgbMode } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import {
  analyzeBasePointCalibration,
  PERSONAL_TARGETS,
} from "./base-point-calibration";
import type { BasePointFitResult } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-calibration.types";
import { hasRgbBasePoint } from "./base-point-input";
import { isFaceClipped } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/observation-status";
import {
  fitRemoteCalibration,
  fitPersonalizedCalibration,
  remoteFeatureVersion,
  validObservation,
  VALIDATION_TARGETS,
} from "./calibration";
import {
  fitRemoteHeadCorrection,
  isCompleteRemoteHeadCapture,
} from "./head-motion-calibration";
import {
  fitJointRemoteMotion,
  fitWebcamMovingReadout,
  hasRemoteHeadCompensation,
} from "./joint-motion-calibration";
import { RGB_FEATURE_COUNT } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/rgb-features";
import { RGB_BASE_MODEL_VERSION } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/rgb-model-version";
import {
  canRefineIrPosture,
  improvesCalibration,
  preservesTargetQuality,
  scoreCalibrationCandidate,
  fitIrPostureRefinement,
} from "./calibration-comparison";
import type { CalibrationComparisonOptions } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration-comparison.types";
import type {
  AdaptiveCalibrationState,
  HeadCaptureInterval,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/adaptive-calibration.types";
import type { CaptureViewport } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration-overlay.types";
import type { IrSphereCalibrationDiagnostic } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-face-features.types";
import type {
  CalibrationSample,
  PersonalizedInputKind,
  RemoteCalibration,
  RemoteMode,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { SCREEN_FIXATION_HOLD } from "../../../../frontend/apps/web/src/features/tracking-calibration/screen-calibration-protocol";
import {
  WEBCAM_QUICK_TARGETS,
  REMOTE_HEAD_HOLD,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/adaptive-calibration";
export * from "../../../../frontend/apps/web/src/features/remote-eye-tracking/adaptive-calibration";

export { PERSONAL_TARGETS } from "./base-point-calibration";

/** Recollect only a missing hold; never discard the other completed locations. */
function replaceRecapturedHolds(
  previous: CalibrationSample[],
  collected: CalibrationSample[],
  preserveTargetIds = false,
): CalibrationSample[] {
  const targets = new Set(collected.map((sample) => sample.target.join(",")));
  const retained = previous.filter(
    (sample) => !targets.has(sample.target.join(",")),
  );
  if (!preserveTargetIds || previous.length === 0) {
    return [...retained, ...collected];
  }
  // The overlay numbers a partial retry from zero. Preserve the original dot IDs in exports.
  const originalIds = new Map(
    previous.map((s) => [s.target.join(","), s.targetId]),
  );
  const replacements = collected.map((sample) => {
    const id = originalIds.get(sample.target.join(","));
    return id !== undefined && id !== sample.targetId
      ? { ...sample, targetId: id }
      : sample;
  });
  return [...retained, ...replacements];
}

function fitFeatureCalibration(
  mode: RemoteMode,
  training: CalibrationSample[],
  kind?: PersonalizedInputKind,
  compactRgb = false,
): BasePointFitResult {
  const usable = training.filter(
    (sample) =>
      validObservation(sample.observation) &&
      sample.observation.source !== "video",
  );
  const versions = new Set(
    usable.map((sample) => remoteFeatureVersion(sample.observation)),
  );
  if (versions.size > 1) {
    return {
      model: null,
      issue: "incompatible-readings",
      retryTargets: PERSONAL_TARGETS,
    };
  }
  const missing = PERSONAL_TARGETS.filter((target) => {
    const readings = usable.filter(
      (sample) =>
        sample.target[0] === target[0] && sample.target[1] === target[1],
    );
    return readings.length < 18;
  });
  if (missing.length > 0) {
    return { model: null, issue: "missing-readings", retryTargets: missing };
  }
  let model: RemoteCalibration | null;
  if (kind) {
    model = fitPersonalizedCalibration(mode, usable, kind, compactRgb);
  } else {
    model = fitRemoteCalibration(mode, usable, compactRgb);
  }
  if (!model) {
    return {
      model: null,
      issue: "insufficient-response",
      retryTargets: PERSONAL_TARGETS,
    };
  }
  return { model, issue: null, retryTargets: [] };
}

/** Choose once from target-held-out evidence; live gaze never switches estimators. */
function fitExistingSpatialCalibration(
  mode: RemoteMode,
  training: CalibrationSample[],
): BasePointFitResult {
  const hasNetworkReadings = training.some((sample) =>
    Boolean(sample.observation.baseModelVersion),
  );
  if (mode === "ir" || !hasNetworkReadings) {
    return fitFeatureCalibration(mode, training);
  }
  const neuralFit = analyzeBasePointCalibration(mode, training);
  if (neuralFit.issue !== null && neuralFit.issue !== "insufficient-response") {
    return neuralFit;
  }
  const readings = training.filter((sample) =>
    hasRgbBasePoint(sample.observation),
  );
  const hasBinocularFeatures =
    readings.length > 0 &&
    readings.every(
      (sample) => sample.observation.feature!.length === RGB_FEATURE_COUNT,
    );
  if (!hasBinocularFeatures) {
    return neuralFit;
  }
  const featureFit = fitFeatureCalibration(mode, readings, undefined, true);
  if (!featureFit.model) {
    return neuralFit;
  }
  // This feature bank includes neural coordinates, even when measured irises dominate.
  const featureModel = {
    ...featureFit.model,
    baseModelVersion: RGB_BASE_MODEL_VERSION,
  };
  const rgbFeatureFit = { ...featureFit, model: featureModel };
  if (!neuralFit.model) {
    return rgbFeatureFit;
  }
  if (
    featureModel.crossValidationError >=
    neuralFit.model.crossValidationError * 0.8
  ) {
    return neuralFit;
  }
  // An aggregate gain must also preserve accuracy and stability at every target.
  const comparison = { compactRgb: true };
  const baselineScore = scoreCalibrationCandidate(
    neuralFit.model,
    readings,
    comparison,
  );
  const candidateScore = scoreCalibrationCandidate(
    featureModel,
    readings,
    comparison,
  );
  return baselineScore &&
    candidateScore &&
    improvesCalibration(candidateScore, baselineScore)
    ? rgbFeatureFit
    : neuralFit;
}

function fitSpatialCalibration(
  mode: RemoteMode,
  training: CalibrationSample[],
): BasePointFitResult {
  if (
    mode === "ir" &&
    training.some(
      (sample) =>
        sample.observation.pose?.kind === "face" &&
        sample.observation.cameraOcularOffsets?.length === 4 &&
        [14, 29].includes(sample.observation.feature?.length ?? 0) &&
        sample.observation.baseModelVersion === undefined,
    )
  ) {
    return fitFeatureCalibration(mode, training, "binocular-perspective");
  }
  const existing = fitExistingSpatialCalibration(mode, training);
  if (existing.issue && existing.issue !== "insufficient-response") {
    return existing;
  }
  const samples = training.filter(
    (sample) =>
      validObservation(sample.observation) &&
      sample.observation.source !== "video",
  );
  const kinds: PersonalizedInputKind[] =
    mode === "ir"
      ? ["binocular", "binocular-camera"]
      : ["appearance", "appearance-refined"];
  let best = existing;
  const comparison = { compactRgb: mode !== "ir" };
  for (const kind of kinds) {
    const candidate = fitPersonalizedCalibration(
      mode,
      samples,
      kind,
      comparison.compactRgb,
    );
    if (!candidate) {
      continue;
    }
    // A refined model needs a usable baseline to qualify its low-visibility behavior.
    if (kind === "appearance-refined" && !best.model) {
      continue;
    }
    if (best.model) {
      if (
        candidate.crossValidationError >=
        best.model.crossValidationError * 0.8
      ) {
        continue;
      }
      const baselineScore = scoreCalibrationCandidate(
        best.model,
        samples,
        comparison,
      );
      const candidateScore = scoreCalibrationCandidate(
        candidate,
        samples,
        comparison,
      );
      if (
        !baselineScore ||
        !candidateScore ||
        !improvesCalibration(candidateScore, baselineScore)
      ) {
        continue;
      }
      if (kind === "appearance-refined") {
        const cases: CalibrationComparisonOptions[] = [
          { landmarkFallbackEyes: [0] },
          { landmarkFallbackEyes: [1] },
          { landmarkFallbackEyes: [0, 1] },
        ];
        const reliableFallback = cases.every((options) => {
          const score = scoreCalibrationCandidate(candidate, samples, {
            ...comparison,
            ...options,
          });
          return score !== null && preservesTargetQuality(score, baselineScore);
        });
        if (!reliableFallback) {
          continue;
        }
      }
    }
    best = { model: candidate, issue: null, retryTargets: [] };
  }
  return best;
}

function complete(
  state: AdaptiveCalibrationState,
  model: RemoteCalibration,
  viewport: CaptureViewport,
  headSamples: CalibrationSample[] = [],
  headCorrectionUpdated = false,
  sphereDiagnostic: IrSphereCalibrationDiagnostic | null = null,
): AdaptiveCalibrationState {
  return {
    ...state,
    phase: "complete",
    failure: null,
    result: {
      model,
      samples: state.training,
      headSamples,
      viewport,
      headMovementLearned: hasRemoteHeadCompensation(model),
      headCorrectionUpdated,
      sphereDiagnostic,
      accuracyVerified: false,
      validation: null,
    },
  };
}

/** Fit once, optionally learn motion bias, then offer an independent accuracy check. */
export function finishAdaptiveCapture(
  state: AdaptiveCalibrationState,
  collected: CalibrationSample[],
  viewport: CaptureViewport,
  attempts = collected,
): AdaptiveCalibrationState {
  if (state.phase === "complete" || state.phase === "failed") {
    return state;
  }
  if (state.phase === "refinement") {
    if (!state.candidate || !state.refinementHeadCapture) {
      return state;
    }
    const refinement = replaceRecapturedHolds(
      state.refinementSamples ?? [],
      collected,
    );
    const next = { ...state, refinementSamples: refinement };
    const missing = VALIDATION_TARGETS.filter(
      (target) =>
        refinement.filter(
          (sample) =>
            sample.target[0] === target[0] &&
            sample.target[1] === target[1] &&
            sample.observation.source !== "video" &&
            validObservation(sample.observation),
        ).length < SCREEN_FIXATION_HOLD.minimumSamples,
    );
    if (missing.length) {
      return {
        ...next,
        phase: "failed",
        failure: { fitIssue: "missing-readings", targets: missing },
      };
    }
    const fitted = fitIrPostureRefinement(
      state.candidate,
      state.training,
      refinement,
      viewport,
    );
    const completed = complete(
      { ...next, training: fitted.samples },
      fitted.model,
      viewport,
      state.refinementHeadCapture.samples,
      false,
      state.refinementHeadCapture.sphereDiagnostic,
    );
    return {
      ...completed,
      result: {
        ...completed.result!,
        refinement: {
          samples: refinement.slice(),
          accepted: fitted.accepted,
          baselineScore: fitted.baselineScore,
          candidateScore: fitted.candidateScore,
        },
      },
    };
  }
  if (state.phase === "personal") {
    const training = replaceRecapturedHolds(
      state.training,
      collected,
      state.quickWebcam,
    );
    const fit = state.quickWebcam
      ? analyzeBasePointCalibration(state.mode, training, WEBCAM_QUICK_TARGETS)
      : fitSpatialCalibration(state.mode, training);
    const next = { ...state, training, candidate: fit.model };
    if (!fit.model) {
      const faceClipped =
        isRgbMode(state.mode) &&
        fit.issue === "insufficient-response" &&
        training.filter(({ observation }) => isFaceClipped(observation))
          .length >
          training.length / 2;
      return {
        ...next,
        phase: "failed",
        failure: {
          fitIssue: fit.issue,
          targets:
            state.quickWebcam && faceClipped
              ? WEBCAM_QUICK_TARGETS
              : fit.retryTargets,
          faceClipped,
        },
      };
    }
    if (state.headMovement) {
      return { ...next, phase: "head" };
    }
    return complete(next, fit.model, viewport);
  }
  if (!state.candidate) {
    return state;
  }
  // The collector can restart after a long outage. Fit only its retained time
  // segment, including invalid attempts inside it; keep the full log for export.
  let headAttempts = collected.length ? attempts : [];
  if (state.mode === "ir") {
    const intervals = new Map<string, HeadCaptureInterval>();
    for (const sample of collected) {
      const key = sample.target.join(",");
      const timestamp = sample.observation.timestamp;
      const interval = intervals.get(key);
      intervals.set(key, {
        first: interval?.first ?? timestamp,
        last: timestamp,
      });
    }
    headAttempts = attempts.filter((sample) => {
      const interval = intervals.get(sample.target.join(","));
      return (
        interval !== undefined &&
        sample.observation.timestamp >= interval.first &&
        sample.observation.timestamp <= interval.last
      );
    });
  }
  if (
    !isCompleteRemoteHeadCapture(
      state.candidate,
      headAttempts,
      REMOTE_HEAD_HOLD.minimumDurationMs,
    )
  ) {
    headAttempts = [];
  }
  let sphereDiagnostic: IrSphereCalibrationDiagnostic | null = null;
  let corrected = fitJointRemoteMotion(
    state.candidate,
    state.training,
    headAttempts,
    viewport.width / viewport.height,
    (value) => {
      sphereDiagnostic = value;
    },
  );
  const jointRms = corrected?.motionFit?.motionRms;
  if (state.mode === "webcam" && (jointRms === undefined || jointRms > 0.003)) {
    const residual = fitRemoteHeadCorrection(
      state.candidate,
      headAttempts,
      state.training,
    );
    const fit = residual?.headCorrection;
    if (
      fit &&
      (!corrected ||
        (fit.screenGradient &&
          jointRms !== undefined &&
          fit.correctedRms < jointRms * 0.9 - 0.001))
    ) {
      corrected = residual;
    }
  } else if (!corrected && !state.candidate.motionFit) {
    corrected = fitRemoteHeadCorrection(state.candidate, headAttempts);
  }
  corrected ??= fitWebcamMovingReadout(
    state.candidate,
    state.training,
    headAttempts,
    viewport.width / viewport.height,
  );
  const model = corrected ?? state.candidate;
  if (state.refineAfterHead && canRefineIrPosture(model, state.training)) {
    return {
      ...state,
      phase: "refinement",
      candidate: model,
      setupTargets: VALIDATION_TARGETS,
      refinementSamples: [],
      refinementHeadCapture: { samples: attempts.slice(), sphereDiagnostic },
    };
  }
  // A missing/unhelpful motion hold cannot erase a completed spatial calibration.
  return complete(
    state,
    model,
    viewport,
    attempts.slice(),
    corrected !== null,
    sphereDiagnostic,
  );
}
