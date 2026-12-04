import { isRgbMode } from "./remote-eye-tracking.types"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { X } from "lucide-react"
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
import { WEBCAM_FRAMING_HINT } from "./observation-status"
import { IR_PARTIAL_EYE_GRACE_MS } from "./sample-collector"
import {
  IR_HEAD_FRAME_MAX_GAP_MS,
  hasRemoteHeadMotionCoverage,
} from "./head-motion-calibration"
import type { AdaptiveCalibrationState } from "./adaptive-calibration.types"
import type {
  AdaptiveCalibrationOverlayProps,
  HeadFitOverlayProps,
  HeadFitRequest,
  HeadFitResponse,
} from "./adaptive-calibration-overlay.types"
import type { TargetCollectorOptions } from "./sample-collector.types"
import type { RemoteCalibrationOverlayProps } from "./calibration-overlay.types"
import {
  RemoteCalibrationStyles,
  RemoteCalibrationTopStyles,
} from "../tracking-ui/remote-styles"
import { EyeCalibrationWelcomeStyles } from "../tracking-ui/calibration-styles"
import { IconButton } from "./remote-controls"
import {
  SCREEN_FIXATION_HOLD,
  screenCalibrationIntroduction,
} from "../tracking-calibration/screen-calibration-protocol"

/** This worker owns only the fit. The camera worker continues to report presence. */
function HeadFitOverlay({ request, onFinish, onCancel }: HeadFitOverlayProps) {
  const [issue, setIssue] = useState("")
  const finish = useRef(onFinish)
  const stop = useRef<() => void>(() => {})
  const dialog = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    finish.current = onFinish
  }, [onFinish])
  useLayoutEffect(() => {
    dialog.current?.querySelector("button")?.focus()
    let worker: Worker | undefined
    let active = true
    function close() {
      active = false
      window.removeEventListener("resize", checkViewport)
      if (worker) {
        worker.onmessage = worker.onerror = worker.onmessageerror = null
        worker.terminate()
        worker = undefined
      }
    }
    function fail(message: string) {
      if (!active) {
        return
      }
      close()
      setIssue(message)
    }
    function checkViewport() {
      const matches =
        window.innerWidth === request.viewport.width &&
        window.innerHeight === request.viewport.height
      if (!matches) {
        fail("Viewport changed. Cancel and repeat setup at the current size.")
      }
      return matches
    }
    stop.current = close
    if (!checkViewport()) {
      return close
    }
    window.addEventListener("resize", checkViewport)
    const fittingFailed = () =>
      fail("Head compensation could not be fitted. Cancel and retry.")
    try {
      worker = new Worker(new URL("./remote.worker.ts", import.meta.url), {
        type: "module",
        name: "gazecore-head-fit",
      })
      worker.onerror = worker.onmessageerror = fittingFailed
      worker.onmessage = ({ data }: MessageEvent<HeadFitResponse>) => {
        if (!active || !checkViewport()) {
          return
        }
        if (data.type !== "head-fit-result") {
          fittingFailed()
          return
        }
        const model = data.result.model ?? request.state.candidate
        if (!model) {
          fittingFailed()
          return
        }
        close()
        finish.current({
          ...request.state,
          phase: "complete",
          result: {
            ...data.result,
            model,
            samples: request.state.training,
            headSamples: request.attempts,
          },
        })
      }
      worker.postMessage(request)
    } catch {
      fittingFailed()
    }
    return close
  }, [request])
  function cancel() {
    stop.current()
    onCancel()
  }
  return (
    <div
      ref={dialog}
      className={`remote-calibration ${RemoteCalibrationStyles}`}
      role="dialog"
      aria-modal="true"
      aria-label="Head compensation"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          cancel()
        }
        if (event.key === "Tab") {
          event.preventDefault()
        }
      }}
    >
      <div className={RemoteCalibrationTopStyles}>
        <span />
        <IconButton label="Cancel capture" icon={X} onClick={cancel} />
      </div>
      <div className={EyeCalibrationWelcomeStyles} role="status">
        {issue || "Fitting head compensation…"}
      </div>
    </div>
  )
}

/** Screen-wide setup with optional head compensation and refinement. */
export function AdaptiveCalibrationOverlay({
  mode,
  latest,
  headMovement,
  quickWebcam,
  faceClipped,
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
    return createAdaptiveCalibration(mode, headMovement, true, quickWebcam)
  }
  const [state, setState] = useState(initialState)
  const [stageId, setStageId] = useState(0)
  const [headFit, setHeadFit] = useState<HeadFitRequest | null>(null)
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
    if (state.phase === "head" && mode === "webcam" && samples.length) {
      setHeadFit({
        type: "fit-head",
        state,
        samples,
        viewport,
        attempts: attempts ?? samples,
      })
      return
    }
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
  if (state.quickWebcam) {
    welcome = faceClipped
      ? WEBCAM_FRAMING_HINT
      : "Sit comfortably and look at the center of each of the five dots."
  }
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
      title = "Couldn’t map your gaze to the dots"
      welcome =
        "Eye readings were collected. Look directly at each dot until it pops."
      if (isRgbMode(mode)) {
        if (state.quickWebcam && count < 5) {
          welcome =
            "Some dot positions were inconsistent. We kept the other readings. Look at each highlighted dot until it pops."
        }
        if (faceClipped || (faceClipped == null && state.failure.faceClipped)) {
          welcome = WEBCAM_FRAMING_HINT
        } else if (state.failure.faceClipped) {
          welcome =
            "Your whole face is in view now. Retry the dots from this position."
        }
      }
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
  if (headFit) {
    return (
      <HeadFitOverlay
        request={headFit}
        onFinish={applyCaptureResult}
        onCancel={onCancel}
      />
    )
  }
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
