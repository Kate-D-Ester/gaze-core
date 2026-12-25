import {
  createAdaptiveCalibration,
  finishAdaptiveCapture,
  WEBCAM_QUICK_TARGETS as dots,
} from "../algorithm/adaptive-calibration";
import { hasRgbBasePoint } from "../algorithm/base-point-input";
import {
  firstRetry,
  prepareCalibration,
  recoverConsensus,
  recoverMovingHold,
} from "./calibration-motion";
import { perspectiveInput } from "./perspective";
import { fitCompensation } from "./prediction";
import type { WebcamProfiles } from "./profiles";
import type { CalibrationSample } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

export type ProfileScope = { owner: string; profiles: WebcamProfiles };
type State = ReturnType<typeof finishAdaptiveCapture>;
type Viewport = Parameters<typeof finishAdaptiveCapture>[2];

function fit(samples: CalibrationSample[], viewport: Viewport) {
  return finishAdaptiveCapture(
    createAdaptiveCalibration("webcam", false, false, true),
    samples,
    viewport,
  );
}

// Always run the existing quality checks on any subset. A rejected retry
// cannot overwrite a successful original fit or bypass a missing dot.
function selectHolds(state: State, viewport: Viewport): State {
  const samples = state.training;
  const trimmed = prepareCalibration(samples);
  if (trimmed !== samples) {
    const cleaned = fit(trimmed, viewport);
    if (cleaned.result) return cleaned;
  }
  if (state.result || state.failure?.fitIssue !== "insufficient-response")
    return state;
  const failure = state.failure;
  const holds = dots.map((_, i) => samples.filter((s) => s.targetId === i));
  const retry = dots.flatMap(([x, y], i) =>
    failure.targets.some((t) => t[0] === x && t[1] === y) ? [i] : [],
  );
  if (!retry.length) return state;
  for (const select of [
    () => recoverMovingHold(holds, retry),
    () => recoverConsensus(holds),
  ]) {
    const subset = select();
    if (!subset) continue;
    const recovered = fit(subset, viewport);
    if (recovered.result) return recovered;
  }
  const prioritized = firstRetry(holds, retry);
  if (prioritized.length === retry.length) return state;
  return {
    ...state,
    failure: { ...failure, targets: prioritized.map((i) => dots[i]) },
  };
}

export function compensateCalibration(
  state: State,
  viewport: Viewport,
  scope: ProfileScope,
): State {
  if (
    state.mode !== "webcam" ||
    !state.quickWebcam ||
    state.headMovement ||
    state.failure?.faceClipped
  )
    return state;
  if (state.failure && state.failure.fitIssue !== "insufficient-response")
    return state;
  // A blink or a one-eye reading must not disable an otherwise complete
  // binocular fit. Never substitute a partial hold or a different dot layout.
  const usable = state.training.filter(
    ({ observation: o }) =>
      hasRgbBasePoint(o) &&
      !o.singleRgbEye &&
      o.webcamDirection &&
      (o.feature?.length ?? 0) >= 6,
  );
  if (
    !usable.length ||
    !usable.every(({ targetId, target }) => {
      const dot = dots[targetId];
      return dot && dot[0] === target[0] && dot[1] === target[1];
    })
  )
    return state;
  const candidate =
    usable.length === state.training.length ? state : fit(usable, viewport);
  if (
    candidate.failure &&
    candidate.failure.fitIssue !== "insufficient-response"
  )
    return state;
  const next = selectHolds(candidate, viewport);
  if (!next.result && candidate !== state) return state;
  const original = next.result?.model;
  if (
    !original ||
    original.targetCount !== 5 ||
    original.inputKind !== "base-point" ||
    original.headCorrection ||
    original.motionFit ||
    original.webcamDrift ||
    original.webcamTurnGain != null
  )
    return next;
  const samples = next.training;
  // Keep the standard model valid for saved profiles. Use the same
  // perspective transformation for the private fit and each live frame.
  const adjusted = fit(
    samples.map((s) => ({
      ...s,
      observation: perspectiveInput(s.observation),
    })),
    viewport,
  ).result?.model;
  if (adjusted?.webcamDirection) {
    scope.profiles.set(
      scope.owner,
      original,
      fitCompensation(samples, adjusted, viewport),
    );
  }
  return next;
}
