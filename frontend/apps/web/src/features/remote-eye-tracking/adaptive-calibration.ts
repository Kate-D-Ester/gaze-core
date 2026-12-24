import { isRgbMode } from "./remote-eye-tracking.types"
import { PERSONAL_TARGETS } from "./base-point-calibration"
import { REMOTE_HEAD_TARGETS } from "./head-motion-calibration"
import type { AdaptiveCalibrationState } from "./adaptive-calibration.types"
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
  RemoteMode,
} from "./remote-eye-tracking.types"

export const REMOTE_HEAD_HOLD = {
  minimumSamples: 48,
  minimumDurationMs: 12000,
} as const
export const HEAD_HOLD_DURATION_MS = REMOTE_HEAD_HOLD.minimumDurationMs
export const WEBCAM_QUICK_TARGETS = PERSONAL_TARGETS.filter(
  ([x, y]) => (x === 0.5) === (y === 0.5)
)

export function createAdaptiveCalibration(
  mode: RemoteMode,
  headMovement: boolean,
  refineAfterHead = false,
  quickWebcam = false
): AdaptiveCalibrationState {
  const quick = isRgbMode(mode) && quickWebcam && !headMovement
  return {
    mode,
    headMovement,
    quickWebcam: quick,
    refineAfterHead,
    phase: "personal",
    training: [],
    setupTargets: quick ? WEBCAM_QUICK_TARGETS : PERSONAL_TARGETS,
    failure: null,
    candidate: null,
    result: null,
  }
}

/** Retry motion learning without recollecting the accepted gaze grid. */
export function createHeadCalibration(
  model: RemoteCalibration,
  samples: CalibrationSample[],
  refineAfterHead = false
): AdaptiveCalibrationState {
  return {
    ...createAdaptiveCalibration(model.mode, true, refineAfterHead),
    phase: "head",
    training: samples,
    candidate: model,
  }
}

export function adaptiveCalibrationTargets(
  state: AdaptiveCalibrationState
): Point[] {
  if (state.failure) {
    return state.failure.targets
  }
  if (state.phase === "head") {
    return REMOTE_HEAD_TARGETS
  }
  return state.setupTargets
}

export function retryAdaptiveCalibration(
  state: AdaptiveCalibrationState
): AdaptiveCalibrationState {
  if (state.phase !== "failed" || !state.failure) {
    return state
  }
  return {
    ...state,
    setupTargets: state.failure.targets,
    phase: state.refinementSamples ? "refinement" : "personal",
    failure: null,
  }
}
