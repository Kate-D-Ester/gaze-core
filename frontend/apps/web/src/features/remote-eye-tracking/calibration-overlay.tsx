import { ArrowRight, RefreshCcw, X } from "lucide-react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { ReactNode } from "react"
import { CalibrationFeedback } from "../eye-tracking/calibration-feedback"
import { CalibrationTarget } from "../eye-tracking/calibration-target"
import { EyeButtonStyles } from "../tracking-ui/control-styles"
import {
  EyeCalibrationTargetStyles,
  EyeCalibrationWelcomeStyles,
  EyeCalibrationCaptureCancelStyles,
  calibrationCancelTop,
} from "../tracking-ui/calibration-styles"
import {
  RemoteCalibrationStyles,
  RemoteCalibrationTopStyles,
} from "../tracking-ui/remote-styles"
import { CALIBRATION_TARGETS, VALIDATION_TARGETS } from "./calibration"
import type {
  CaptureProgress,
  CaptureViewport,
  RemoteCaptureSession,
  RemoteCalibrationOverlayProps,
  RemoteTargetEvent,
} from "./calibration-overlay.types"
import {
  HEAD_CHECK_MOVEMENTS,
  FREE_MOTION_PHASES,
  GAZE_SHIFT_PHASES,
  HEAD_CHECK_PHASES,
} from "./head-motion-calibration"
import { observationStatus } from "./observation-status"
import { IconButton } from "./remote-controls"
import type { RemoteObservation } from "./remote-eye-tracking.types"
import { TargetCollector } from "./sample-collector"
import type { TargetCollectorOptions } from "./sample-collector.types"
import {
  SCREEN_ACCEPTED_FRAME_MAX_AGE_MS,
  SCREEN_CAPTURE_SETTLE_MS,
  SCREEN_TARGET_POP_MS,
  SCREEN_TARGET_TIMEOUT_MS,
  SCREEN_VALIDATION_TIMEOUT_MS,
  SCREEN_FRAME_MAX_AGE_MS,
  SCREEN_FIXATION_HOLD,
  SCREEN_VALIDATION_HOLD,
  SCREEN_COMFORTABLE_HOLD,
} from "../tracking-calibration/screen-calibration-protocol"
const MISSING_FRAME_INTERVAL_MS = 500
function missingObservation(timestamp: number): RemoteObservation {
  return {
    timestamp,
    width: 0,
    height: 0,
    feature: null,
    quality: 0,
    reason: "no-fresh-frame",
    eyes: [],
    faceBox: null,
    pose: null,
    basePoint: null,
    method: "Unavailable camera reading",
    processingMs: 0,
  }
}
function initialProgress(): CaptureProgress {
  return {
    index: 0,
    count: 0,
    reason: "",
    timedOut: false,
    bursting: false,
    viewportChanged: false,
  }
}
function initialCaptureSession(): RemoteCaptureSession {
  return {
    index: 0,
    samples: [],
    attempts: [],
    lastAttempt: -Infinity,
    viewport: null,
  }
}
function currentViewport(): CaptureViewport {
  return { width: window.innerWidth, height: window.innerHeight }
}
function viewportMatches(viewport: CaptureViewport): boolean {
  return (
    window.innerWidth === viewport.width &&
    window.innerHeight === viewport.height
  )
}
function useTargetEvents(
  onTargetEvent: RemoteCalibrationOverlayProps["onTargetEvent"],
  phase: RemoteTargetEvent["phase"],
  stageId: string,
  status: RemoteTargetEvent["status"],
  targetId: number,
  [x, y]: [number, number]
) {
  const dot = useRef<HTMLDivElement | null>(null)
  const callback = useRef(onTargetEvent)
  const recording = Boolean(onTargetEvent)
  const [layoutVersion, setLayoutVersion] = useState(0)
  useLayoutEffect(() => {
    callback.current = onTargetEvent
  }, [onTargetEvent])
  useLayoutEffect(() => {
    if (!recording) {
      return
    }
    const onResize = () => setLayoutVersion((version) => version + 1)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [recording])
  useLayoutEffect(() => {
    if (!recording) {
      return
    }
    const viewport = currentViewport()
    const rect = dot.current?.getBoundingClientRect()
    const target: RemoteTargetEvent["target"] =
      status !== "hidden" &&
      rect?.width &&
      rect.height &&
      viewport.width > 0 &&
      viewport.height > 0
        ? [
            (rect.left + rect.width / 2) / viewport.width,
            (rect.top + rect.height / 2) / viewport.height,
          ]
        : null
    callback.current?.({
      atMs: performance.now(),
      phase,
      stageId,
      targetId: target ? targetId : null,
      target,
      viewport,
      status: target ? status : "hidden",
    })
  }, [recording, phase, stageId, status, targetId, x, y, layoutVersion])
  useLayoutEffect(() => {
    if (!recording) {
      return
    }
    return () => {
      callback.current?.({
        atMs: performance.now(),
        phase,
        stageId,
        targetId: null,
        target: null,
        viewport: currentViewport(),
        status: "hidden",
      })
    }
  }, [recording, phase, stageId])
  return dot
}
const WAITING_FOR_EYES = "Waiting for your eyes"
function captureInstruction(
  observation: RemoteObservation | null,
  now: number,
  maximumAgeMs: number
): string {
  const detectorMessage = observationStatus(observation?.reason)
  if (detectorMessage) {
    return detectorMessage
  }
  if (!observation?.feature || !observation.pose) {
    return WAITING_FOR_EYES
  }
  if (
    observation.quality < 0.45 ||
    now - observation.timestamp > maximumAgeMs ||
    observation.timestamp > now ||
    !observation.feature.length ||
    !observation.feature.every(Number.isFinite)
  ) {
    return "Waiting for a clear eye reading"
  }
  return ""
}
export function RemoteCalibrationOverlay({
  latest,
  waitingMessage,
  requiredValidation = false,
  targets: customTargets,
  repairTargets,
  movementAxis,
  startWithVideo,
  videoError,
  comfortableHold = false,
  trainingTargets,
  captureViewport,
  onRestartCapture,
  collectionOptions,
  finalTargetOptions,
  completeOnFinalHold = false,
  fixationGuide,
  targetProgressLabel,
  autoStart = false,
  stageLabel,
  stageInstruction,
  welcomeInstruction,
  welcomeTitle,
  startButtonLabel,
  onStart,
  onTargetEvent,
  calibration,
  capturePhase,
  captureStageId,
  onTargetTimeout,
  onComplete,
  onCancel,
}: RemoteCalibrationOverlayProps) {
  const callbacks = useRef({ onComplete, onCancel, onTargetTimeout })
  const dialog = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    callbacks.current = { onComplete, onCancel, onTargetTimeout }
  }, [onComplete, onCancel, onTargetTimeout])
  const [running, setRunning] = useState(autoStart)
  const gazeShifts = capturePhase === "gaze-shifts"
  const freeMotion = capturePhase === "free-motion" || gazeShifts
  let phases:
    | typeof FREE_MOTION_PHASES
    | typeof HEAD_CHECK_PHASES
    | typeof GAZE_SHIFT_PHASES = HEAD_CHECK_PHASES
  if (freeMotion) {
    phases = gazeShifts ? GAZE_SHIFT_PHASES : FREE_MOTION_PHASES
  }
  const movement = freeMotion || !!movementAxis
  const [progress, setProgress] = useState(initialProgress)
  const [retry, setRetry] = useState(0)
  const session = useRef<RemoteCaptureSession>(initialCaptureSession())
  const retryHold = useCallback(() => {
    const current = session.current
    if (requiredValidation) {
      current.attempts = current.attempts.filter(
        (sample) => sample.targetId !== current.index
      )
    }
    setProgress({ ...initialProgress(), index: current.index })
    setRetry((value) => value + 1)
  }, [requiredValidation])
  const targets = useMemo(() => {
    if (trainingTargets?.length) {
      return trainingTargets
    }
    if (freeMotion && customTargets) {
      return customTargets
    }
    if (calibration) {
      return repairTargets ?? customTargets ?? VALIDATION_TARGETS
    }
    return CALIBRATION_TARGETS
  }, [calibration, customTargets, repairTargets, trainingTargets, freeMotion])
  useEffect(() => {
    const selector = running
      ? '[aria-label="Cancel capture"]'
      : ".eye-calibration-start"
    dialog.current
      ?.querySelector<HTMLButtonElement>(selector)
      ?.focus({ preventScroll: true })
  }, [running])
  useEffect(() => {
    if (!running) {
      return
    }
    let animation = 0
    let index = session.current.index
    let started = performance.now()
    let lastArrival = -Infinity
    let burstStarted: number | null = null
    const viewport = session.current.viewport ?? {
      ...(captureViewport ?? currentViewport()),
    }
    session.current.viewport = viewport
    let viewportPaused = false
    let finished = false
    const { samples, attempts } = session.current
    const measuring = Boolean(calibration && !repairTargets)
    let defaultOptions = undefined
    if (measuring) {
      defaultOptions = SCREEN_VALIDATION_HOLD
    }
    if (comfortableHold) {
      defaultOptions = SCREEN_COMFORTABLE_HOLD
    }
    let holdOptions: TargetCollectorOptions | undefined =
      collectionOptions ?? defaultOptions
    if (fixationGuide && !measuring) {
      holdOptions = {
        ...SCREEN_FIXATION_HOLD,
        ...holdOptions,
        resetOnInvalid: true,
        accepts: (observation, collected) =>
          fixationGuide.accepts(targets[index]!, observation, collected),
      }
    }
    function startTarget() {
      const options =
        index === targets.length - 1
          ? (finalTargetOptions ?? holdOptions)
          : holdOptions
      return new TargetCollector(targets[index]!, index, started, options)
    }
    // The dot stays still while the prediction travels back. Its original
    // exposure time must be after settle and within the accepted frame limit.
    if (
      calibration?.mode === "webcam" &&
      measuring &&
      !movement &&
      holdOptions
    ) {
      holdOptions = {
        ...holdOptions,
        maximumAgeMs: SCREEN_ACCEPTED_FRAME_MAX_AGE_MS,
        maximumGapMs: SCREEN_ACCEPTED_FRAME_MAX_AGE_MS,
      }
    }
    const maxAge = holdOptions?.maximumAgeMs ?? SCREEN_FRAME_MAX_AGE_MS
    let waitingForRecovery = false
    let collector = startTarget()
    function completeCapture(): void {
      finished = true
      callbacks.current.onComplete(samples, viewport, attempts)
    }
    function tick(): void {
      if (viewportPaused || finished) {
        return
      }
      const now = performance.now()
      if (burstStarted !== null) {
        const sameDot = movement && index % phases.length !== phases.length - 1
        if (
          !sameDot &&
          !gazeShifts &&
          now - burstStarted < SCREEN_TARGET_POP_MS
        ) {
          animation = requestAnimationFrame(tick)
          return
        }
        index++
        if (index === targets.length) {
          completeCapture()
          return
        }
        session.current.index = index
        started = now
        burstStarted = null
        collector = startTarget()
      }
      const observation = latest.current
      if (waitingForRecovery) {
        if (
          observation &&
          observation.timestamp > session.current.lastAttempt &&
          !captureInstruction(observation, now, maxAge)
        ) {
          retryHold()
        } else {
          animation = requestAnimationFrame(tick)
        }
        return
      }
      const stage = movement ? phases[index % phases.length] : undefined
      const captureFrom =
        started + (stage?.settleMs ?? SCREEN_CAPTURE_SETTLE_MS)
      if (
        observation &&
        observation.timestamp >= captureFrom &&
        (!stage || now - observation.timestamp <= SCREEN_FRAME_MAX_AGE_MS) &&
        observation.timestamp > session.current.lastAttempt &&
        observation.timestamp <= now &&
        attempts.length < 36000
      ) {
        lastArrival = now
        session.current.lastAttempt = observation.timestamp
        attempts.push({
          target: [...targets[index]!],
          targetId: index,
          observation,
        })
      }
      if (
        measuring &&
        now >= captureFrom &&
        now - Math.max(captureFrom + maxAge, lastArrival) >=
          MISSING_FRAME_INTERVAL_MS
      ) {
        // A missing response is not a camera timestamp. Later replies can
        // still contain fresh frames captured before this animation tick.
        lastArrival = now
        attempts.push({
          target: [...targets[index]!],
          targetId: index,
          observation: missingObservation(now - maxAge),
        })
      }
      if (!stage) {
        collector.add(observation, now)
      }
      const lastSample = collector.samples.at(-1)?.observation.timestamp
      const collecting =
        requiredValidation &&
        lastSample !== undefined &&
        now - lastSample < maxAge * 2 &&
        now - started < SCREEN_TARGET_TIMEOUT_MS
      const measurementFinished =
        measuring &&
        !collecting &&
        now - started >= SCREEN_VALIDATION_TIMEOUT_MS
      // A required check cannot succeed with an empty dot. Offer a retry
      // here instead of advancing through the rest of a failed session.
      const interrupted =
        requiredValidation && measurementFinished && !collector.complete
      const targetComplete = stage
        ? now - started >= stage.durationMs
        : collector.complete || (measurementFinished && !interrupted)
      if (
        targetComplete &&
        burstStarted === null &&
        fixationGuide &&
        !stage &&
        !measuring
      ) {
        fixationGuide.record(targets[index]!, collector.samples)
      }
      const timedOut =
        !stage &&
        !targetComplete &&
        (interrupted || now - started > SCREEN_TARGET_TIMEOUT_MS)
      if (timedOut && callbacks.current.onTargetTimeout) {
        finished = true
        callbacks.current.onTargetTimeout(
          [...samples, ...collector.samples],
          viewport,
          attempts
        )
        return
      }
      if (targetComplete) {
        samples.push(...collector.samples)
        if (completeOnFinalHold && index === targets.length - 1) {
          completeCapture()
          return
        }
        burstStarted = now
      }
      const nextProgress: CaptureProgress = {
        index,
        count: collector.samples.length,
        fraction: stage
          ? Math.min(1, (now - started) / stage.durationMs)
          : collector.progress,
        reason:
          !observation &&
          measuring &&
          now - Math.max(started, lastArrival) < MISSING_FRAME_INTERVAL_MS
            ? ""
            : captureInstruction(observation, now, maxAge) ||
              fixationGuide?.reason ||
              "",
        timedOut,
        bursting:
          targetComplete &&
          !gazeShifts &&
          (!stage || index % phases.length === phases.length - 1),
        viewportChanged: false,
      }
      setProgress((previous) => {
        if (
          previous.index === nextProgress.index &&
          previous.count === nextProgress.count &&
          previous.fraction === nextProgress.fraction &&
          previous.reason === nextProgress.reason &&
          previous.timedOut === nextProgress.timedOut &&
          previous.bursting === nextProgress.bursting &&
          previous.viewportChanged === nextProgress.viewportChanged
        ) {
          return previous
        }
        return nextProgress
      })
      waitingForRecovery = requiredValidation && timedOut
      if (!timedOut || waitingForRecovery) {
        animation = requestAnimationFrame(tick)
      }
    }
    function handleViewportResize(): void {
      if (finished) {
        return
      }
      if (document.hidden) {
        viewportPaused = true
        cancelAnimationFrame(animation)
        return
      }
      if (viewportMatches(viewport)) {
        if (!viewportPaused) {
          return
        }
        viewportPaused = false
        waitingForRecovery = false
        started = performance.now()
        if (burstStarted !== null) {
          burstStarted = started
        } else {
          const retained = attempts.filter(
            (sample) => sample.targetId !== index
          )
          attempts.splice(0, attempts.length, ...retained)
          collector = startTarget()
        }
        setProgress({ ...initialProgress(), index })
        animation = requestAnimationFrame(tick)
        return
      }
      if (movement) {
        // A pause between paired postures can invalidate their difference.
        finished = true
        cancelAnimationFrame(animation)
        callbacks.current.onCancel()
        return
      }
      // Before any accepted reading, browser chrome/layout can safely settle.
      if (
        !captureViewport &&
        !calibration &&
        samples.length === 0 &&
        collector.samples.length === 0
      ) {
        Object.assign(viewport, currentViewport())
        started = performance.now()
        collector = startTarget()
        attempts.length = 0
        session.current.lastAttempt = -Infinity
        return
      }
      // Never combine labels from two screen geometries, or discard completed holds automatically.
      viewportPaused = true
      cancelAnimationFrame(animation)
      setProgress((previous) => ({
        ...previous,
        timedOut: false,
        bursting: false,
        viewportChanged: true,
      }))
    }
    handleViewportResize()
    if (!viewportPaused) {
      animation = requestAnimationFrame(tick)
    }
    window.addEventListener("resize", handleViewportResize)
    document.addEventListener("visibilitychange", handleViewportResize)
    return () => {
      finished = true
      cancelAnimationFrame(animation)
      window.removeEventListener("resize", handleViewportResize)
      document.removeEventListener("visibilitychange", handleViewportResize)
    }
    // Retry replaces only the interrupted hold; completed targets remain intact.
  }, [
    running,
    requiredValidation,
    retryHold,
    latest,
    calibration,
    retry,
    targets,
    comfortableHold,
    movement,
    gazeShifts,
    phases,
    repairTargets,
    collectionOptions,
    finalTargetOptions,
    completeOnFinalHold,
    fixationGuide,
    captureViewport,
  ])
  const target = targets[progress.index]!
  let phase = capturePhase
  if (!phase) {
    if (repairTargets) {
      phase = "repair"
    } else {
      phase = calibration ? "validation" : "calibration"
    }
  }
  const stageId = freeMotion
    ? `${phase}:${phases[progress.index % phases.length]!.name}`
    : (captureStageId ?? phase)
  let targetStatus: RemoteTargetEvent["status"] = "hidden"
  if (running) {
    if (progress.timedOut || progress.viewportChanged) {
      targetStatus = "paused"
    } else {
      targetStatus = progress.bursting ? "transition" : "visible"
    }
  }
  const targetDot = useTargetEvents(
    onTargetEvent,
    phase,
    retry ? `${stageId}:retry:${retry}` : stageId,
    targetStatus,
    progress.index,
    target
  )
  let title = "Look at each dot until it pops"
  let startLabel = "Start calibration"
  let label = "Calibrate"
  let introduction =
    "Keep looking at the dot. When it pops, follow the next one."
  let instruction =
    progress.reason === WAITING_FOR_EYES && waitingMessage
      ? waitingMessage
      : progress.reason
  if (calibration) {
    title = "Validation test"
    startLabel = "Continue"
    label = "Validate"
    introduction = repairTargets
      ? "Look at each dot until it pops."
      : "Follow each dot until it pops. Accuracy is reported after all targets."
  }
  if (stageLabel) {
    label = stageLabel
  }
  if (stageInstruction && !instruction) {
    instruction = stageInstruction
  }
  if (welcomeInstruction) {
    introduction = welcomeInstruction
  }
  if (welcomeTitle) {
    title = welcomeTitle
  }
  if (startButtonLabel) {
    startLabel = startButtonLabel
  }
  if (progress.timedOut) {
    instruction = requiredValidation
      ? (waitingMessage || "Waiting for gaze") +
        " · This dot will restart automatically."
      : "Not enough samples. Adjust lighting and retry."
  }
  if (progress.bursting) {
    instruction = ""
  }
  const movementStage =
    movementAxis && HEAD_CHECK_PHASES[progress.index % HEAD_CHECK_PHASES.length]
  if (movementAxis && movementStage && !progress.bursting) {
    // Keep the motion cue visible through brief blinks or missing frames.
    if (movementStage.name === "neutral") {
      instruction = "Face forward in your starting position. Look at the dot."
    }
    if (movementStage.name === "move") {
      instruction =
        HEAD_CHECK_MOVEMENTS[movementAxis].cue + " Keep looking at the dot."
    }
    if (movementStage.name === "hold") {
      instruction = "Hold that head position. Keep looking at the dot."
    }
  }
  let captureAction: ReactNode = null
  let feedbackLabel =
    targetProgressLabel?.(progress.index) ??
    `${label} · ${progress.index + 1}/${targets.length}`
  if (movement) {
    feedbackLabel = `Head movement · Dot ${Math.floor(progress.index / phases.length) + 1} of ${targets.length / phases.length}`
  }
  if (gazeShifts) {
    const direction = progress.index < targets.length / 2 ? "left" : "right"
    feedbackLabel = `Follow the dot · ${progress.index + 1} of ${targets.length}`
    instruction = `Keep your head turned slightly ${direction}.`
  } else if (freeMotion && !progress.bursting) {
    const stage = phases[progress.index % phases.length]!
    instruction =
      stage.name === "free"
        ? "Move freely · Keep looking at the dot"
        : "Face forward · Hold still"
    feedbackLabel += ` · ${Math.ceil((stage.durationMs * (1 - (progress.fraction ?? 0))) / 1000)}s`
  }
  if (progress.viewportChanged) {
    feedbackLabel = "Paused"
    instruction = "Window size changed. Restore its size to continue."
    if (onRestartCapture || (!calibration && !captureViewport)) {
      instruction = "Window size changed. Restore it or restart capture."
      captureAction = (
        <IconButton
          label="Restart calibration at this size"
          icon={RefreshCcw}
          primary
          onClick={() => {
            if (onRestartCapture) {
              onRestartCapture()
              return
            }
            session.current = initialCaptureSession()
            setProgress(initialProgress())
            setRetry((value) => value + 1)
          }}
        />
      )
    }
  } else if (progress.timedOut) {
    feedbackLabel = ""
    captureAction = (
      <IconButton
        label="Retry capture"
        icon={RefreshCcw}
        primary
        onClick={retryHold}
      />
    )
  }
  const dialogLabel = calibration ? "Gaze validation" : "Gaze calibration"
  // A classic scrollbar can shrink a fixed inset box, while the calibration
  // and gaze coordinates use the full viewport width.
  return (
    <div
      ref={dialog}
      className={`remote-calibration ${RemoteCalibrationStyles}`}
      style={{ width: "100vw" }}
      role="dialog"
      aria-modal="true"
      aria-label={movement ? "Head movement check" : dialogLabel}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onCancel()
        }
        if (event.key !== "Tab") {
          return
        }
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            "button:not([disabled])"
          )
        )
        const first = buttons[0]
        const last = buttons.at(-1)
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        }
        if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }}
    >
      <div className={`remote-calibration-top ${RemoteCalibrationTopStyles}`}>
        <span>{running ? "" : label}</span>
        <IconButton
          label="Cancel capture"
          icon={X}
          onClick={onCancel}
          className={running ? EyeCalibrationCaptureCancelStyles : ""}
          style={{ top: running ? calibrationCancelTop(target) : undefined }}
        />
      </div>
      {!running && (
        <div
          className={`eye-calibration-welcome ${freeMotion ? "absolute inset-x-5 top-16 bottom-5 flex flex-col items-center gap-4 overflow-y-auto py-4 text-center text-[var(--ink)] [&_button]:min-h-12 [&_button]:w-full [&_button]:max-w-xs [&_button]:shrink-0 [&_button:last-child]:mb-auto [&_h2]:mt-auto [&_h2]:font-serif [&_h2]:text-4xl [&_p]:max-w-md [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-[var(--dim)]" : EyeCalibrationWelcomeStyles}`}
        >
          <h2>{title}</h2>
          <p>{introduction}</p>
          {startWithVideo && (
            <p>
              Silent camera video stays in this tab. Finish and download it
              before leaving.
            </p>
          )}
          {videoError && <p role="alert">{videoError}</p>}
          {startWithVideo && (
            <button
              type="button"
              className={`eye-button ${EyeButtonStyles} primary`}
              onClick={() => {
                if (startWithVideo()) {
                  setRunning(true)
                }
              }}
            >
              Record video & start
            </button>
          )}
          <button
            className={`eye-button ${EyeButtonStyles} ${startWithVideo ? "" : "primary"} eye-calibration-start`}
            onClick={() => {
              if (onStart) {
                onStart()
                return
              }
              setRunning(true)
            }}
          >
            {startLabel}
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </div>
      )}
      {running && (
        <>
          <div
            ref={targetDot}
            className={`remote-target eye-calibration-target ${EyeCalibrationTargetStyles}`}
            style={{ left: `${target[0] * 100}%`, top: `${target[1] * 100}%` }}
          >
            <CalibrationTarget
              key={`${retry}:${progress.index}`}
              progress={progress.fraction ?? 0}
              bursting={progress.bursting}
            />
          </div>
          <CalibrationFeedback
            target={target}
            label={feedbackLabel}
            instruction={instruction}
            action={captureAction}
          />
        </>
      )}
    </div>
  )
}
