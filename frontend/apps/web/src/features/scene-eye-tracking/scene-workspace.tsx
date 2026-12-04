import { CircleDot, Clock3, Eye, Hand, Monitor, Wifi } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { GazeBubbleOverlaySnapshot } from "../gaze-bubble/gaze-bubble-overlay.types"
import { CameraTransformControls } from "../eye-tracking/components/camera-transform-controls"
import { CameraResolutionControls } from "../eye-tracking/components/camera-source-type"
import { SetupStepPanel } from "../eye-tracking/components/setup-step-panel"
import { NETWORK_CONNECTION_LABELS } from "../eye-tracking/network-camera"
import { EyeButtonStyles, EyeFieldStyles } from "../tracking-ui/control-styles"
import {
  SceneDelaySettingsStyles,
  SceneMainPreviewStyles,
  SceneSourceHeadingStyles,
  SceneSourceTitleStyles,
  SceneStatusStripStyles,
  SceneWorkspaceStyles,
} from "../tracking-ui/scene-styles"
import { StatusLightStyles } from "../tracking-ui/layout-styles"
import { MAX_FRAME_AGE_MS, MAX_HAND_RECOVERY_MS } from "./calibration"
import { CalibrationEyePreview } from "./calibration-eye-preview"
import { CalibrationProfileControls } from "./calibration-profile-controls"
import { sceneEyeEvidence } from "./eye-evidence"
import { matchScreenGaze, MIN_SCREEN_MARKERS } from "./marker-detector"
import type { ScreenSurfaceLayout } from "./marker-detector.types"
import { RecordingControls } from "./recording-controls"
import {
  FingerControls,
  SceneLiveControls,
  SceneSourceControls,
} from "./scene-controls"
import { ScenePreview } from "./scene-preview"
import {
  canUseSceneCalibration,
  hasCurrentAccuracyCheck,
} from "./scene-session"
import type {
  SceneSetupCache,
  SceneWorkspaceProps,
} from "./scene-workspace.types"
import {
  ScreenCalibrationMarker,
  ScreenGazeDisplay,
} from "./screen-calibration-marker"
import { useCameraIdentity } from "../tracking-calibration/use-camera-identity"
import { useCalibrationProfiles } from "./use-calibration-profiles"
import { useHandTracker } from "./use-hand-tracker"
import { useMarkerTracker } from "./use-marker-tracker"
import { useSceneCamera } from "./use-scene-camera"
import {
  captureSceneProfileRig,
  restoreSceneProfileRig,
} from "./scene-profile-rig"
import { stableSceneSetupKey, useSceneSession } from "./use-scene-session"
export type { SceneStatus } from "./scene-workspace.types"
const NAMES = ["Scene camera", "Calibration", "Live scene gaze"]
export function SceneWorkspace({
  tracker,
  secondTracker,
  step,
  onStepChange,
  onStatus,
  eyeRevision,
  startupProfiles,
  availableSecondTracker,
  onRestoreCameraCount,
}: SceneWorkspaceProps) {
  const [correctionRequest, setCorrectionRequest] = useState(0)
  const requestCorrection = () => setCorrectionRequest((value) => value + 1)
  const [recording, setRecording] = useState(false)
  const [orientationNotice, setOrientationNotice] = useState("")
  const [sceneFov, setSceneFov] = useState("")
  const [screenOpen, setScreenOpen] = useState(false)
  const [screenLayout, setScreenLayout] = useState<ScreenSurfaceLayout | null>(
    null
  )
  const scenePreview = useRef<HTMLCanvasElement | null>(null)
  const gazePreview = useRef<GazeBubbleOverlaySnapshot | null>(null)
  const [eyeClock, setEyeClock] = useState(0)
  useEffect(() => {
    if (step < 0) {
      return
    }
    const tick = () => setEyeClock(performance.now())
    tick()
    const timer = setInterval(tick, 100)
    return () => clearInterval(timer)
  }, [step])
  const scene = useSceneCamera()
  const [setupCache, setSetupCache] = useState<SceneSetupCache>({
    revision: eyeRevision,
    model: null,
    key: null,
  })
  const cached =
    setupCache.revision === eyeRevision
      ? setupCache
      : { revision: eyeRevision, model: null, key: null }
  let model = cached.model
  let secondModel = cached.secondModel ?? null
  if (tracker.settings.locked && tracker.frame?.model?.ready) {
    model = tracker.frame.model
  }
  if (secondTracker?.settings.locked && secondTracker.frame?.model?.ready) {
    secondModel = secondTracker.frame.model
  }
  const currentSetupKey = stableSceneSetupKey(tracker, scene.camera, model)
  const currentSecondKey = secondTracker
    ? stableSceneSetupKey(secondTracker, scene.camera, secondModel)
    : null
  const setupKey = currentSetupKey ?? cached.key
  const secondKey = secondTracker
    ? (currentSecondKey ?? cached.secondKey ?? null)
    : null
  if (
    setupCache.revision !== eyeRevision ||
    setupCache.key !== setupKey ||
    setupCache.model?.radius !== model?.radius ||
    setupCache.model?.center[0] !== model?.center[0] ||
    setupCache.model?.center[1] !== model?.center[1] ||
    (setupCache.secondKey ?? null) !== secondKey ||
    setupCache.secondModel?.radius !== secondModel?.radius ||
    setupCache.secondModel?.center[0] !== secondModel?.center[0] ||
    setupCache.secondModel?.center[1] !== secondModel?.center[1]
  ) {
    setSetupCache({
      revision: eyeRevision,
      model,
      key: setupKey,
      secondModel,
      secondKey,
    })
  }
  let combinedKey = setupKey
  if (secondTracker) {
    combinedKey =
      setupKey && secondKey ? JSON.stringify([setupKey, secondKey]) : null
  }
  const identity = JSON.stringify([eyeRevision, combinedKey])
  const fingerprint = useCameraIdentity(combinedKey ?? "")
  const state = useSceneSession(tracker, scene.camera, identity, secondTracker)
  const modelsLocked =
    tracker.settings.locked && (!secondTracker || secondTracker.settings.locked)
  const profiles = useCalibrationProfiles({
    session: state.session,
    state,
    setup: {
      trackerFormat: tracker.settings.format,
      ...(secondTracker ? { binocular: true } : {}),
      fingerprint: fingerprint || undefined,
      orientation: { eye: tracker.transform, scene: scene.transform },
    },
    ready:
      step >= 1 &&
      scene.connection === "live" &&
      !!scene.frame &&
      modelsLocked &&
      !!currentSetupKey &&
      (!secondTracker || !!currentSecondKey) &&
      !!tracker.frame?.model?.ready &&
      (!secondTracker || !!secondTracker.frame?.model?.ready) &&
      !!fingerprint,
    disabled:
      recording ||
      !!state.capture ||
      tracker.busy ||
      !!secondTracker?.busy ||
      scene.busy,
    onLoaded: (needsAccuracyCheck, rig) => {
      if (rig) {
        setSceneFov(rig.horizontalFov?.toString() ?? "")
      }
      onStepChange(needsAccuracyCheck ? 1 : 2)
    },
    captureRig: async () => {
      const rig = await captureSceneProfileRig(
        tracker,
        model,
        scene.camera,
        secondTracker,
        secondModel
      )
      const degrees = Number(sceneFov)
      return rig && degrees > 5 && degrees < 150
        ? { ...rig, horizontalFov: degrees }
        : rig
    },
    restoreRig: async (rig) => {
      const right = rig.secondEye
        ? (secondTracker ?? availableSecondTracker)
        : secondTracker
      await restoreSceneProfileRig(rig, tracker, scene.camera, right)
      onRestoreCameraCount?.(!!rig.secondEye)
    },
  })
  const isMarker = state.method === "marker"
  const canOpenScreen =
    step === 2 &&
    scene.connection === "live" &&
    !!state.calibration &&
    !state.capture
  const screenTracking = canOpenScreen && screenOpen
  const verified = hasCurrentAccuracyCheck(state)
  const hands = useHandTracker(
    scene.camera,
    step >= 0 && !!scene.source && !isMarker
  )
  const markers = useMarkerTracker(
    scene.camera,
    screenTracking || (step >= 0 && !!scene.source && isMarker && !screenOpen),
    screenTracking ? "screen" : "calibration"
  )
  const screenGaze = useMemo(
    () =>
      screenTracking && screenLayout
        ? matchScreenGaze(
            markers.screenHistory,
            screenLayout,
            state.trace,
            state.delayMs
          )
        : null,
    [
      screenTracking,
      screenLayout,
      markers.screenHistory,
      state.trace,
      state.delayMs,
    ]
  )
  const visibleScreenMarkers = new Set(
    markers.surface?.markers.map(({ id }) => id)
  ).size
  const markerStatus = `${visibleScreenMarkers} of 4 markers visible`
  let screenStatus = `${markerStatus}. Show at least three clear markers to start tracking.`
  if (markers.error) {
    screenStatus = markers.error
  } else if (!state.calibration) {
    screenStatus = "Go back to complete scene calibration."
  } else if (scene.connection !== "live") {
    screenStatus = "Waiting for the scene camera"
  } else if (markers.status === "loading") {
    screenStatus = "Starting screen marker detection…"
  } else if (screenGaze) {
    let gazeStatus = verified
      ? "Tracking screen gaze"
      : "Unverified gaze preview"
    if (
      visibleScreenMarkers < MIN_SCREEN_MARKERS ||
      !state.measurement?.position
    ) {
      gazeStatus = "Holding last gaze briefly"
    }
    screenStatus = `${markerStatus} · ${gazeStatus}`
  } else if (visibleScreenMarkers >= MIN_SCREEN_MARKERS) {
    const measurement = state.measurement
    const reason =
      !measurement?.valid && !measurement?.preview ? measurement?.reason : ""
    screenStatus = `${markerStatus} · ${reason || "Waiting for gaze on the marked display"}`
  }
  const referenceTracker = isMarker ? markers : hands
  useEffect(() => {
    if (isMarker && markers.marker) {
      state.session.observeReference(
        { ...markers.marker, kind: "marker" },
        performance.now()
      )
    } else if (!isMarker && hands.hand) {
      state.session.observeHand(hands.hand, performance.now())
    }
  }, [hands.hand, isMarker, markers.marker, state.session])
  const calibrated = canUseSceneCalibration(state)
  const eyeGeometry = verified ? state.calibration?.geometry : undefined
  useEffect(() => {
    onStatus({
      connected: !!scene.source,
      calibrated,
      deviceId: scene.source?.deviceId,
      url: scene.source?.url,
      recording,
      eyeGeometry,
    })
  }, [onStatus, recording, scene.source, calibrated, eyeGeometry])
  const canCapture =
    !!scene.source &&
    scene.connection === "live" &&
    modelsLocked &&
    referenceTracker.status === "ready"
  const active = Math.max(0, step)
  const showEye = step >= 0 && (active === 1 || !!state.capture)
  const eyeEvidence = sceneEyeEvidence(
    tracker.frame,
    tracker.settings.locked,
    Math.max(eyeClock, tracker.frame?.timestamp ?? 0)
  )
  const secondEyeEvidence =
    secondTracker &&
    sceneEyeEvidence(
      secondTracker.frame,
      secondTracker.settings.locked,
      Math.max(eyeClock, secondTracker.frame?.timestamp ?? 0)
    )
  let eyeCaptureHint: string | undefined
  if (!eyeEvidence.ready) {
    eyeCaptureHint = secondEyeEvidence
      ? `Left eye · ${eyeEvidence.hint}`
      : eyeEvidence.hint
  } else if (secondEyeEvidence && !secondEyeEvidence.ready) {
    eyeCaptureHint = `Right eye · ${secondEyeEvidence.hint}`
  }
  const displayHand =
    !isMarker &&
    hands.previewHand &&
    scene.frame &&
    scene.frame.generation === hands.previewHand.scene.generation &&
    scene.frame.timestamp - hands.previewHand.scene.timestamp <=
      MAX_HAND_RECOVERY_MS
      ? hands.previewHand
      : null
  const handRecovering =
    !!displayHand &&
    (hands.hand?.landmarks.length !== 1 ||
      displayHand.scene.id !== hands.hand.scene.id)
  let handStatus = "Hand not detected"
  if (hands.hand?.landmarks.length === 1) {
    handStatus = "One hand detected"
  } else if (handRecovering) {
    handStatus = "Reacquiring hand"
  } else if (hands.hand?.landmarks.length) {
    handStatus = "Show only one hand"
  }
  const handDetails = [
    handStatus,
    hands.delegate,
    hands.inferenceMs === null
      ? null
      : `${Math.round(hands.inferenceMs)} ms inference`,
  ]
    .filter(Boolean)
    .join(" · ")
  const markerDetectionHint = markers.marker?.position
    ? "Marker detected"
    : "Show the center marker in the scene camera"
  const targetDetails = isMarker
    ? (markers.marker?.reason ?? markerDetectionHint)
    : handDetails
  const TargetIcon = isMarker ? CircleDot : Hand
  let calibrationDescription =
    "Place one hand in the ring with your palm and index finger visible. Look at your physical fingertip, press Space to lock, then hold steady. Brief tracking losses pause collection. Keep a consistent working distance and recalibrate after headset movement."
  if (isMarker) {
    calibrationDescription =
      "Look at the card’s red center. Stay at your usual distance and slowly turn your head to bring the card into the center and four corners of the scene view. Pause in each ring to capture."
  } else if (state.method === "one-point" && state.capture !== "validation") {
    calibrationDescription = secondTracker
      ? "Look at your physical fingertip near the center at your usual distance. Press Space once and hold steady to shift the existing mapping."
      : "Look at your physical fingertip and press Space once. Hold steady to shift an existing mapping or start a one-point estimate."
  } else if (secondTracker) {
    if (state.capture === "validation") {
      calibrationDescription =
        "Look at your fingertip at the calibration distance. Move it to each new target, press Space, and hold steady."
    } else if (state.capture === "calibration" && !state.fixedDistance) {
      calibrationDescription =
        "Look at your fingertip, press Space and hold steady. Alternate closer and farther distances between points."
    } else {
      calibrationDescription =
        "Look at your fingertip at your usual working distance. Hold it in the center ring, then each corner ring. Each point captures automatically."
    }
  }
  const description = [
    secondTracker
      ? "Connect the outward scene camera. Keep it and both eye cameras fixed on the headset."
      : "Choose USB or an MJPEG / video stream URL. Mount both cameras together and keep them fixed relative to your eye.",
    calibrationDescription,
    "Map gaze to camera-image coordinates and check its accuracy.",
  ][active]
  const targetReady = isMarker
    ? !!markers.marker?.position
    : displayHand?.landmarks.length === 1
  let previewTarget = state.collection?.target ?? null
  if (
    !state.capture ||
    (state.method === "one-point" && state.capture !== "validation")
  ) {
    previewTarget = null
  }
  if (state.depthSweep) {
    previewTarget = null
  }
  const startupProfilePicker =
    startupProfiles && profiles.startup.profiles.length > 0
      ? createPortal(
          <CalibrationProfileControls
            controller={profiles.startup}
            restoreSetupOnly
          />,
          startupProfiles
        )
      : null
  return (
    <section
      className={[
        `scene-workspace ${SceneWorkspaceStyles}`,
        showEye && "with-eye-preview",
        showEye && isMarker && "with-screen-marker",
      ]
        .filter(Boolean)
        .join(" ")}
      hidden={step < 0}
      aria-label="Scene camera workspace"
    >
      {startupProfilePicker}
      {screenOpen && step === 2 && (
        <ScreenGazeDisplay
          layout={screenLayout}
          brightness={markers.screenBrightness}
          onLayout={setScreenLayout}
          onClose={() => {
            setScreenOpen(false)
            setScreenLayout(null)
          }}
          gaze={screenGaze}
          verified={verified}
          status={screenStatus}
        />
      )}
      <div
        className={`scene-main-preview scene-camera-preview ${SceneMainPreviewStyles}`}
      >
        <div className={`scene-source-heading ${SceneSourceHeadingStyles}`}>
          <div className={`scene-source-title ${SceneSourceTitleStyles}`}>
            <span
              className={
                scene.connection === "live"
                  ? `status-light ${StatusLightStyles} on`
                  : `status-light ${StatusLightStyles}`
              }
            />
            <span>Scene camera</span>
          </div>
          <CameraTransformControls
            label="Scene camera"
            value={scene.transform}
            disabled={recording}
            onChange={(next) => {
              if (
                next.rotation === scene.transform.rotation &&
                next.mirrorX === scene.transform.mirrorX &&
                next.mirrorY === scene.transform.mirrorY
              ) {
                return
              }
              if (state.capture) {
                state.session.cancelCapture()
              }
              scene.camera.setTransform(next)
              if (active >= 1) {
                setOrientationNotice(
                  "Scene camera orientation changed. Start calibration again."
                )
                onStepChange(1)
              }
            }}
          />
        </div>
        <ScenePreview
          canvasRef={scenePreview}
          gazeSnapshotRef={gazePreview}
          camera={scene.camera}
          frame={scene.frame}
          hand={displayHand}
          regionTarget={state.collection?.targetIsRegion}
          handRecovering={handRecovering}
          marker={isMarker ? markers.marker : null}
          hideMarkerPattern={isMarker && showEye}
          method={state.method}
          gaze={state.measurement}
          gazeDisplay={{
            errorRadiusPx: state.offset.every(
              (value, index) =>
                value === (state.validation?.offset?.[index] ?? 0)
            )
              ? (state.validation?.pixelRms ?? null)
              : null,
            verified,
            resetKey: state.calibration,
            correction:
              state.calibration && !state.capture && !recording
                ? {
                    request: correctionRequest,
                    maxAgeMs: MAX_FRAME_AGE_MS + Math.abs(state.delayMs),
                    onChange: (value) => state.session.setOffset(value),
                  }
                : undefined,
            offset: state.offset,
            maxAgeMs: MAX_FRAME_AGE_MS + Math.abs(state.delayMs),
          }}
          trace={state.trace}
          holds={state.collection?.holds ?? []}
          capturing={!!state.capture}
          target={previewTarget}
          progress={state.collection?.progress ?? 0}
          connection={scene.connection}
        />
        <div className={`scene-status-strip ${SceneStatusStripStyles}`}>
          <span
            title={NETWORK_CONNECTION_LABELS[scene.connection]}
            aria-label={NETWORK_CONNECTION_LABELS[scene.connection]}
          >
            <Wifi size={15} aria-hidden="true" />
            {NETWORK_CONNECTION_LABELS[scene.connection]}
            {scene.connection === "reconnecting"
              ? " · Attempt " + scene.retryAttempt
              : ""}
          </span>
          <span
            className={
              eyeEvidence.ready &&
              (!secondEyeEvidence || secondEyeEvidence.ready)
                ? "scene-indicator ready"
                : "scene-indicator"
            }
            title={eyeEvidence.hint}
            aria-label={eyeEvidence.hint}
          >
            <Eye size={16} aria-hidden="true" />
          </span>
          <span
            className={[
              "scene-indicator",
              targetReady ? "ready" : "",
              handRecovering ? "recovering" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            title={targetDetails}
            aria-label={targetDetails}
          >
            <TargetIcon size={16} aria-hidden="true" />
          </span>
        </div>
      </div>
      {showEye && !secondTracker && (
        <CalibrationEyePreview tracker={tracker} evidence={eyeEvidence} />
      )}
      {showEye && secondTracker && secondEyeEvidence && (
        <div className="scene-eye-preview grid min-h-0 min-w-0 grid-rows-[repeat(2,minmax(134px,1fr))] gap-2 overflow-y-auto">
          <CalibrationEyePreview
            tracker={tracker}
            evidence={eyeEvidence}
            compact
            label="Left eye"
          />
          <CalibrationEyePreview
            tracker={secondTracker}
            evidence={secondEyeEvidence}
            compact
            label="Right eye"
          />
        </div>
      )}
      <SetupStepPanel
        stepName={NAMES[active]}
        description={description}
        error={scene.error || referenceTracker.error}
        message={
          state.validation && !state.validation.passed
            ? ""
            : state.notice ||
              (!state.capture && !state.calibration ? orientationNotice : "")
        }
        stage={
          isMarker && showEye ? (
            <ScreenCalibrationMarker capturing={!!state.capture} />
          ) : undefined
        }
      >
        {active >= 0 && !state.capture && (
          <CalibrationProfileControls controller={profiles} />
        )}
        {!state.capture && (
          <CameraResolutionControls
            label="Scene camera"
            track={scene.cameraTrack}
            dimensions={scene.source?.captureSize}
            network={scene.source?.kind === "network"}
            disabled={recording || scene.busy}
            onApplied={() => {
              state.session.invalidate()
              if (active >= 1) {
                onStepChange(1)
              }
            }}
          />
        )}
        {active >= 1 && !state.capture && (
          <details className="mt-3 text-xs">
            <summary className="cursor-pointer text-neutral-400">
              Camera field of view (optional)
            </summary>
            <label className={`eye-field ${EyeFieldStyles}`}>
              Scene camera horizontal field of view (degrees)
              <input
                type="number"
                min={secondTracker ? 6 : 1}
                max={secondTracker ? 149 : 179}
                step="any"
                value={sceneFov}
                disabled={recording}
                onChange={(event) => {
                  const value = event.target.value
                  setSceneFov(value)
                  const degrees = Number(value)
                  state.session.setHorizontalFov(
                    value &&
                      degrees > (secondTracker ? 5 : 0) &&
                      degrees < (secondTracker ? 150 : 180)
                      ? degrees
                      : undefined
                  )
                }}
              />
            </label>
            <small>
              Enter this before the accuracy check to report error in degrees.{" "}
              Use the horizontal field of view of the oriented camera image.
              Angular error is an estimate and does not correct lens distortion.
            </small>
          </details>
        )}
        {active === 0 && (
          <SceneSourceControls
            camera={scene.camera}
            state={scene}
            eyeDeviceId={
              secondTracker
                ? [
                    tracker.source?.deviceId ?? "",
                    secondTracker.source?.deviceId ?? "",
                  ]
                : tracker.source?.deviceId
            }
            eyeUrls={
              secondTracker
                ? [
                    tracker.source?.url ?? "",
                    secondTracker.source?.url ?? "",
                  ].filter(Boolean)
                : undefined
            }
            onConnected={() => onStepChange(1)}
            active={step === 0 && modelsLocked}
          />
        )}
        {(active === 1 || state.capture) && (
          <FingerControls
            onCorrect={requestCorrection}
            session={state.session}
            state={state}
            hands={referenceTracker}
            eyeCaptureHint={eyeCaptureHint}
            canCapture={canCapture}
            retry={referenceTracker.retry}
            onLive={() => onStepChange(2)}
          />
        )}
        {active === 2 && !state.capture && (
          <SceneLiveControls
            onCorrect={requestCorrection}
            session={state.session}
            state={state}
            sceneDimensions={scene.frame ?? undefined}
            canValidate={canCapture}
            recording={recording}
            onMethodChange={(method) => {
              state.session.setMethod(method)
              onStepChange(1)
            }}
            onCalibrate={() => {
              onStepChange(1)
            }}
          />
        )}
        {active === 2 && !state.capture && (
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} secondary mt-2`}
            disabled={!canOpenScreen}
            onClick={() => setScreenOpen(true)}
          >
            <Monitor size={16} aria-hidden="true" /> Open marked screen
          </button>
        )}
        {active >= 1 && (
          <details
            className={`scene-delay-settings ${SceneDelaySettingsStyles}`}
          >
            <summary title="Adjust timing if the network scene stream arrives later than the eye stream">
              <Clock3 size={14} aria-hidden="true" /> Timing
            </summary>
            <label className={`eye-field ${EyeFieldStyles}`}>
              Delay · ms
              <input
                type="number"
                aria-label="Scene arrival delay relative to eye (ms)"
                title="Positive when the scene stream arrives later than the eye stream. Changes require recalibration."
                min={-500}
                max={500}
                step={10}
                disabled={recording || !!state.capture}
                value={state.delayMs}
                onChange={(e) => state.session.setDelay(Number(e.target.value))}
              />
            </label>
          </details>
        )}
        <div hidden={active !== 2}>
          <RecordingControls
            preview={{ scene: scenePreview, gaze: gazePreview }}
            camera={scene.camera}
            tracker={tracker}
            state={state}
            hand={hands.hand}
            identity={identity}
            onRecordingChange={setRecording}
          />
        </div>
      </SetupStepPanel>
    </section>
  )
}
