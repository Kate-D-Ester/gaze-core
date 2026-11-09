import { CircleDot, Clock3, Eye, Hand, Wifi } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { GazeBubbleOverlaySnapshot } from "../gaze-bubble/gaze-bubble-overlay.types"
import { CameraTransformControls } from "../eye-tracking/components/camera-transform-controls"
import { CameraResolutionControls } from "../eye-tracking/components/camera-source-type"
import { SetupStepPanel } from "../eye-tracking/components/setup-step-panel"
import { NETWORK_CONNECTION_LABELS } from "../eye-tracking/network-camera"
import { EyeFieldStyles } from "../tracking-ui/control-styles"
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
import { ScreenCalibrationMarker } from "./screen-calibration-marker"
import { useCameraIdentity } from "../tracking-calibration/use-camera-identity"
import { useCalibrationProfiles } from "./use-calibration-profiles"
import { useHandTracker } from "./use-hand-tracker"
import { useMarkerTracker } from "./use-marker-tracker"
import { useSceneCamera } from "./use-scene-camera"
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
}: SceneWorkspaceProps) {
  const [correctionRequest, setCorrectionRequest] = useState(0)
  const requestCorrection = () => setCorrectionRequest((value) => value + 1)
  const [recording, setRecording] = useState(false)
  const [orientationNotice, setOrientationNotice] = useState("")
  const [sceneFov, setSceneFov] = useState("")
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
  const setupKey =
    stableSceneSetupKey(tracker, scene.camera, model) ?? cached.key
  const secondKey = secondTracker
    ? (stableSceneSetupKey(secondTracker, scene.camera, secondModel) ??
      cached.secondKey ??
      null)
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
      !!fingerprint,
    disabled: recording || !!state.capture,
    onLoaded: () => onStepChange(2),
  })
  const isMarker = state.method === "marker"
  const hands = useHandTracker(
    scene.camera,
    step >= 0 && !!scene.source && !isMarker
  )
  const markers = useMarkerTracker(
    scene.camera,
    step >= 0 && !!scene.source && isMarker
  )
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
  useEffect(() => {
    onStatus({
      connected: !!scene.source,
      calibrated,
      deviceId: scene.source?.deviceId,
      url: scene.source?.url,
      recording,
    })
  }, [onStatus, recording, scene.source, calibrated])
  const canCapture =
    !!scene.source &&
    scene.connection === "live" &&
    modelsLocked &&
    referenceTracker.status === "ready" &&
    !!tracker.frame?.gaze &&
    (!secondTracker || !!secondTracker.frame?.gaze)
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
      "Aim the scene camera at this page's center marker. Look continuously at its red center, slowly move your head and pause for each tone. This one marker supplies nine camera-image positions, then five fresh accuracy checks. Use your normal working distance; reduce screen brightness if there is glare."
  } else if (state.method === "one-point") {
    calibrationDescription =
      "Look at your physical fingertip and press Space once. A prior verified mapping is reused when available; otherwise camera alignment is estimated. Adjust X/Y gain and offset in live view. One point cannot measure full-view accuracy."
  }
  if (secondTracker) {
    calibrationDescription = isMarker
      ? "Look at the red center with both eyes. Move your head slowly across the view, alternating closer and farther positions for the nine points."
      : "Place your fingertip anywhere in the highlighted section and look at it with both eyes. Alternate closer and farther distances between points. Press Space and hold steady to save the actual fingertip position."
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
    previewTarget = [0.5, 0.5]
  }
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
          regionTarget={!!secondTracker}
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
            verified: hasCurrentAccuracyCheck(state),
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
        {active >= 1 && <CalibrationProfileControls controller={profiles} />}
        <CameraResolutionControls
          label="Scene camera"
          track={scene.cameraTrack}
          dimensions={scene.source?.captureSize}
          network={scene.source?.kind === "network"}
          disabled={recording || !!state.capture || scene.busy}
          onApplied={() => {
            state.session.invalidate()
            if (active >= 1) {
              onStepChange(1)
            }
          }}
        />
        {active >= 1 && (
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
                disabled={!!state.capture || recording}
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
              {secondTracker
                ? "If known, enter it before calibration. Otherwise the app estimates it from the calibration. "
                : "Enter this before the accuracy check. "}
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
