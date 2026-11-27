import { useMemo, useRef, useState } from "react"
import {
  adaptiveCalibrationTargets,
  createAdaptiveCalibration,
  createHeadCalibration,
  finishAdaptiveCapture,
  retryAdaptiveCalibration,
  REMOTE_HEAD_HOLD,
} from "./adaptive-calibration"
import { RemoteCalibrationOverlay } from "./calibration-overlay"
import { RemoteFixationGuide } from "./fixation-guide"
import { IR_PARTIAL_EYE_GRACE_MS } from "./sample-collector"
import {
  IR_HEAD_FRAME_MAX_GAP_MS,
  hasRemoteHeadMotionCoverage,
} from "./head-motion-calibration"
import type { AdaptiveCalibrationState } from "./adaptive-calibration.types"
import type { AdaptiveCalibrationOverlayProps } from "./adaptive-calibration-overlay.types"
import type { TargetCollectorOptions } from "./sample-collector.types"
import type { RemoteCalibrationOverlayProps } from "./calibration-overlay.types"
import {
  SCREEN_FIXATION_HOLD,
  screenCalibrationIntroduction,
} from "../tracking-calibration/screen-calibration-protocol"

/** Screen-wide setup with optional head compensation and refinement. */
export function AdaptiveCalibrationOverlay({
  mode,
  latest,
  headMovement,
  headCalibration,
  onTargetEvent,
  onComplete,
  onCancel,
}: AdaptiveCalibrationOverlayProps) {
  function initialState(): AdaptiveCalibrationState {
    if (headCalibration) {
      return createHeadCalibration(
        headCalibration.model,
        headCalibration.samples,
        true
      )
    }
    return createAdaptiveCalibration(mode, headMovement, true)
  }
  const [state, setState] = useState(initialState)
  const [stageId, setStageId] = useState(0)
  const targets = useMemo(() => adaptiveCalibrationTargets(state), [state])
  const fixationGuide = useMemo(
    () => new RemoteFixationGuide(mode, state.training),
    [mode, state.training]
  )
  const completed = useRef(false)
  const [captureViewport, setCaptureViewport] = useState(
    headCalibration?.viewport
  )

  function applyCaptureResult(next: AdaptiveCalibrationState): void {
    if (completed.current) {
      return
    }
    if (next.result) {
      completed.current = true
      onComplete(next.result)
      return
    }
    setState(next)
    setStageId((value) => value + 1)
  }
  const finish: RemoteCalibrationOverlayProps["onComplete"] = (
    samples,
    viewport,
    attempts
  ) => {
    setCaptureViewport((current) => current ?? viewport)
    applyCaptureResult(
      finishAdaptiveCapture(state, samples, viewport, attempts)
    )
  }
  let label = "Setup"
  let instruction = ""
  let title: string | undefined
  let startLabel: string | undefined
  let welcome = headMovement
    ? "Follow 9 dots, then move your head while watching 5 dots. The head pass takes about a minute."
    : screenCalibrationIntroduction(false)
  if (state.phase === "head") {
    label = "Head compensation"
    instruction =
      "Keep looking at each dot. Gently turn, nod, tilt, slide sideways and lean in/out."
  } else if (state.phase === "refinement") {
    label = "Refine gaze"
    instruction = "Follow these dots once more after moving your head."
  }
  if (state.failure) {
    label = "Paused"
    const count = state.failure.targets.length
    title = "Some eye readings were missing"
    welcome = "Completed setup dots are kept. Retry the missing readings."
    startLabel = `Retry ${count} setup dots`
    if (count === 1) {
      startLabel = "Retry 1 setup dot"
    }
    if (state.failure.fitIssue === "insufficient-response") {
      title = "Eye movement wasn’t distinguishable"
      welcome = "Try brighter lighting or move closer to the camera."
    } else if (state.failure.fitIssue === "incompatible-readings") {
      title = "The camera setup changed"
      welcome = "Keep the same camera and tracking mode for the setup dots."
    }
  }
  const collectionOptions = useMemo((): TargetCollectorOptions => {
    if (state.phase === "head") {
      const hold = {
        ...REMOTE_HEAD_HOLD,
        canComplete: hasRemoteHeadMotionCoverage,
      }
      if (mode === "ir") {
        return { ...hold, maximumGapMs: IR_HEAD_FRAME_MAX_GAP_MS }
      }
      return hold
    }
    if (mode === "ir") {
      return {
        ...SCREEN_FIXATION_HOLD,
        partialEyeGraceMs: IR_PARTIAL_EYE_GRACE_MS,
      }
    }
    return SCREEN_FIXATION_HOLD
  }, [mode, state.phase])
  const capturePhase = state.phase === "head" ? "head" : "calibration"
  return (
    <RemoteCalibrationOverlay
      key={`${state.phase}:${stageId}`}
      latest={latest}
      onTargetEvent={onTargetEvent}
      capturePhase={capturePhase}
      captureStageId={`${state.phase === "refinement" ? "refinement" : capturePhase}:${stageId}`}
      trainingTargets={targets}
      captureViewport={captureViewport}
      onRestartCapture={() => {
        setCaptureViewport(headCalibration?.viewport)
        completed.current = false
        setState(initialState())
        setStageId((value) => value + 1)
      }}
      onStart={
        state.failure
          ? () => applyCaptureResult(retryAdaptiveCalibration(state))
          : undefined
      }
      collectionOptions={collectionOptions}
      fixationGuide={state.phase === "personal" ? fixationGuide : undefined}
      autoStart={
        state.phase === "head" ||
        state.phase === "refinement" ||
        (state.phase === "personal" && state.training.length > 0)
      }
      stageLabel={label}
      stageInstruction={instruction}
      welcomeInstruction={welcome}
      welcomeTitle={title}
      startButtonLabel={startLabel}
      calibration={null}
      onComplete={finish}
      onTargetTimeout={
        state.phase === "head"
          ? (_samples, viewport, attempts) => finish([], viewport, attempts)
          : undefined
      }
      onCancel={onCancel}
    />
  )
}
