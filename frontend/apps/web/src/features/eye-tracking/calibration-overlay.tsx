import type { ValidationReading } from "../tracking-calibration/validation-metrics.types"
import { ArrowRight, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  EyeButtonStyles,
  EyeIconButtonStyles,
  EyeSmallStyles,
} from "../tracking-ui/control-styles"
import {
  EyeCalibrationStyles,
  EyeCalibrationTargetStyles,
  EyeCalibrationTopStyles,
  EyeCalibrationWelcomeStyles,
  EyeCalibrationCaptureCancelStyles,
  calibrationCancelTop,
} from "../tracking-ui/calibration-styles"
import { EyeHeadFloatingStyles } from "../tracking-ui/head-tracking-styles"
import { BinocularFrameSynchronizer, gazeFeature, mapGaze } from "./calibration"
import { CalibrationFeedback } from "./calibration-feedback"
import type { CalibrationOverlayProps } from "./calibration-overlay.types"
import {
  CALIBRATION_READING_MAX_AGE_MS,
  CalibrationSession,
} from "./calibration-session"
import type { CalibrationObservation } from "./calibration-session.types"
import { CalibrationTarget } from "./calibration-target"
import { HeadPreview } from "./head-tracking/head-preview"
import { GazeFrameSynchronizer } from "./head-tracking/head-synchronization"
import {
  SCREEN_CAPTURE_SETTLE_MS,
  screenCalibrationIntroduction,
} from "../tracking-calibration/screen-calibration-protocol"
export function CalibrationOverlay({
  tracker,
  secondTracker,
  targets,
  repairTargets,
  comfortableHold,
  head,
  calibration,
  validation,
  fitting = false,
  seedSamples,
  orientation,
  onComplete,
  onGridComplete,
  onDiagnosticReading,
  onCancel,
}: CalibrationOverlayProps) {
  const needsHead =
    !secondTracker &&
    head.enabled &&
    (!validation || !!calibration?.headCompensation)
  const [session] = useState(
    () =>
      new CalibrationSession({
        screenAspectRatio: window.innerWidth / window.innerHeight,
        headEnabled: needsHead,
        binocular: !!secondTracker,
        orientation,
        validation: validation ? calibration : null,
        seedSamples,
        targets: repairTargets ?? targets,
        comfortableHold,
      })
  )
  const [snapshot, setSnapshot] = useState(session.snapshot)
  const dialog = useRef<HTMLDivElement | null>(null)
  const complete = useRef(onComplete)
  const submitted = useRef(false)
  const checkpointed = useRef(false)
  const { latest, setSampleTarget, source } = tracker
  const secondLatest = secondTracker?.latest
  const headLatest = head.latest
  const headHistory = head.history
  useEffect(() => {
    complete.current = onComplete
  }, [onComplete])
  useEffect(() => {
    const container = dialog.current
    if (!container || container.contains(document.activeElement)) {
      return
    }
    container
      .querySelector<HTMLButtonElement>("button:not([disabled])")
      ?.focus()
  }, [snapshot.phase])
  useEffect(() => {
    if (
      snapshot.phase === "intro" ||
      snapshot.phase === "distance" ||
      snapshot.phase === "error"
    ) {
      setSampleTarget(null)
    } else {
      setSampleTarget(snapshot.target)
    }
    return () => setSampleTarget(null)
  }, [setSampleTarget, snapshot.phase, snapshot.target])
  useEffect(() => {
    const synchronizer = new GazeFrameSynchronizer()
    const binocularSynchronizer = new BinocularFrameSynchronizer()
    const attempts: ValidationReading[] = []
    let targetStarted = performance.now()
    let previousTarget = session.snapshot.target
    let previousPhase = session.snapshot.phase
    let lastAttempt = -Infinity
    let lastOutage = -Infinity
    let targetId = -1
    const timer = setInterval(() => {
      if (submitted.current) {
        return
      }
      const now = performance.now()
      const pair = needsHead
        ? synchronizer.read(latest.current, headHistory.current, now)
        : null
      const frame = pair?.eye ?? latest.current
      const binocular = secondLatest
        ? binocularSynchronizer.read(frame, secondLatest.current, now)
        : null
      const feature = frame?.gaze ? gazeFeature(frame.gaze.direction) : null
      let observation: CalibrationObservation | null = null
      if (secondLatest) {
        observation = binocular
      } else if (
        frame &&
        feature &&
        frame.detection.ellipse &&
        frame.detection.ellipse.confidence >= 0.5
      ) {
        observation = {
          id: frame.id,
          timestamp: frame.timestamp,
          feature,
          headPose: pair?.head,
        }
      }
      const before = session.snapshot
      const attemptTimestamp = secondLatest
        ? binocular?.timestamp
        : frame?.timestamp
      if (
        before.phase === "fixation" &&
        (previousPhase !== "fixation" || previousTarget !== before.target)
      ) {
        targetStarted = now
        targetId++
      }
      previousTarget = before.target
      previousPhase = before.phase
      if (
        validation &&
        calibration &&
        before.phase === "fixation" &&
        attemptTimestamp !== undefined &&
        attemptTimestamp >= targetStarted + SCREEN_CAPTURE_SETTLE_MS &&
        attemptTimestamp > lastAttempt &&
        attemptTimestamp <= now &&
        attempts.length < 12000
      ) {
        lastAttempt = attemptTimestamp
        let point = null
        let reason: string | null = null
        if (!observation) {
          reason = "eye-lost"
        } else if (
          now - observation.timestamp >
          CALIBRATION_READING_MAX_AGE_MS
        ) {
          reason = "stale-eye-reading"
        } else if (needsHead && !pair) {
          reason = "unpaired-head"
        } else {
          point = mapGaze(
            calibration,
            observation.feature,
            pair?.head,
            observation.secondEye
          )
        }
        attempts.push({
          timestamp: attemptTimestamp,
          targetId,
          target: [...before.target],
          point,
          reason,
        })
      }
      if (
        validation &&
        before.phase === "fixation" &&
        now >= targetStarted + SCREEN_CAPTURE_SETTLE_MS &&
        (secondLatest
          ? !binocular
          : !frame || now - frame.timestamp > CALIBRATION_READING_MAX_AGE_MS) &&
        now - lastOutage >= 200 &&
        attempts.length < 12000
      ) {
        lastOutage = now
        attempts.push({
          timestamp: now,
          targetId,
          target: [...before.target],
          point: null,
          reason: "eye-outage",
        })
      }
      session.observe(observation, now)
      if (
        !validation &&
        needsHead &&
        session.samples.length >= 9 &&
        !checkpointed.current
      ) {
        checkpointed.current = true
        onGridComplete?.(session.samples.slice(0, 9))
      }
      if (before.phase !== "intro" && onDiagnosticReading) {
        let point = null
        if (calibration && observation) {
          point = mapGaze(
            calibration,
            observation.feature,
            pair?.head,
            observation.secondEye
          )
        }
        let status = "paired"
        if (!observation) {
          status = "eye-lost"
        } else if (needsHead && !pair) {
          status = "unpaired"
        }
        onDiagnosticReading({
          mode: validation ? "validation" : "calibration",
          now,
          eye: frame,
          head: headLatest.current,
          pairedHead: pair?.head ?? null,
          point,
          status,
          target: before.target,
          phase: before.phase,
          instruction: session.snapshot.instruction,
        })
      }
      setSnapshot(session.snapshot)
      if (session.snapshot.phase === "complete") {
        submitted.current = true
        complete.current(session.samples, attempts)
      }
    }, 40)
    return () => clearInterval(timer)
  }, [
    needsHead,
    headHistory,
    headLatest,
    latest,
    secondLatest,
    session,
    onDiagnosticReading,
    calibration,
    validation,
    onGridComplete,
  ])
  function start(): void {
    session.start(performance.now())
    setSnapshot(session.snapshot)
  }
  const intro = snapshot.phase === "intro"
  const changingDistance = snapshot.phase === "distance"
  const failed = snapshot.phase === "error"
  const capturing = !intro && !changingDistance && !failed && !fitting
  const waiting =
    snapshot.progress === 0 && snapshot.instruction !== "Look at the dot"
  const headPass = !validation && needsHead && session.samples.length >= 9
  let title = "Look at each dot until it pops"
  let startLabel = "Start calibration"
  let introduction = screenCalibrationIntroduction(needsHead)
  if (secondLatest) {
    introduction =
      "Sit at your usual working distance. Look at each dot with both eyes."
  }
  if (changingDistance) {
    title = "Move farther from the screen"
    startLabel = "Continue"
    introduction =
      "Keep the headset fixed and the screen centered. Stay at this distance for the remaining dots."
  }
  if (seedSamples) {
    title = "Retry head movements"
    startLabel = "Start head pass"
    introduction =
      "Your gaze dots are saved. Watch the center dot while gently moving your head."
  }
  if (validation) {
    title = "Validation test"
    startLabel = "Continue"
    introduction = "Look at each dot until it pops."
  }
  if (failed) {
    title = "Let’s try that again"
  }
  return (
    <div
      ref={dialog}
      className={`eye-calibration ${EyeCalibrationStyles}`}
      role="dialog"
      aria-modal="true"
      aria-label={validation ? "Validate gaze accuracy" : "Calibrate gaze"}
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
      <div className={`eye-calibration-top ${EyeCalibrationTopStyles}`}>
        <span>{!capturing ? snapshot.label : ""}</span>
        <button
          className={`eye-icon-button ${EyeIconButtonStyles} ${capturing ? EyeCalibrationCaptureCancelStyles : ""}`}
          style={{
            top: capturing ? calibrationCancelTop(snapshot.target) : undefined,
          }}
          autoFocus={!intro}
          onClick={onCancel}
          aria-label="Cancel calibration"
          title="Cancel calibration (Esc)"
        >
          <X size={20} />
        </button>
      </div>
      {headPass && !fitting && (
        <button
          className={`eye-button ${EyeButtonStyles}`}
          onClick={() => {
            submitted.current = true
            complete.current(session.samples.slice(0, 9))
          }}
        >
          Finish eye-only calibration
        </button>
      )}
      {head.enabled && (
        <div
          className={`eye-head-floating ${EyeHeadFloatingStyles} ${snapshot.target[0] <= 0.5 ? "on-right" : ""}`}
        >
          <HeadPreview head={head} compact />
        </div>
      )}
      {(intro || changingDistance || failed || fitting) && (
        <div
          className={`eye-calibration-welcome ${EyeCalibrationWelcomeStyles}`}
        >
          <h2>{fitting ? "Fitting calibration…" : title}</h2>
          {(intro || changingDistance) && !fitting && <p>{introduction}</p>}
          {source?.kind === "sample" && (
            <p className={`eye-small ${EyeSmallStyles}`}>
              Synthetic sample · simulated results
            </p>
          )}
          {failed && (
            <p className="eye-calibration-error" role="alert">
              {snapshot.instruction}
            </p>
          )}
          {!failed && !fitting && (
            <button
              className={`eye-button ${EyeButtonStyles} primary eye-calibration-start`}
              autoFocus
              disabled={!validation && needsHead && head.status !== "tracking"}
              onClick={start}
            >
              {startLabel}
              <ArrowRight size={18} />
            </button>
          )}
          {failed && snapshot.retryable && (
            <button
              className={`eye-button ${EyeButtonStyles} primary`}
              onClick={() => {
                session.retryCurrentTarget(performance.now())
                setSnapshot(session.snapshot)
              }}
            >
              Retry this dot
            </button>
          )}
          {failed && (
            <button
              className={`eye-button ${EyeButtonStyles} primary eye-calibration-start`}
              onClick={onCancel}
            >
              Back to setup
            </button>
          )}
          {intro && needsHead && head.status !== "tracking" && (
            <p className={`eye-small ${EyeSmallStyles}`}>
              Keep your face visible in the front camera to start.
            </p>
          )}
        </div>
      )}
      {capturing && (
        <>
          <div
            className={`eye-calibration-target ${EyeCalibrationTargetStyles}`}
            style={{
              left: `${snapshot.target[0] * 100}%`,
              top: `${snapshot.target[1] * 100}%`,
            }}
          >
            <CalibrationTarget
              key={snapshot.label}
              progress={snapshot.progress}
              bursting={snapshot.phase === "burst"}
            />
          </div>
          <CalibrationFeedback
            target={snapshot.target}
            label={snapshot.label}
            instruction={waiting || headPass ? snapshot.instruction : undefined}
          />
        </>
      )}
    </div>
  )
}
