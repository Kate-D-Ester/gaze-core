import {
  Box,
  Download,
  X,
  CircleDot,
  Clock3,
  Eye,
  Hand,
  Monitor,
  Wifi,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { GazeBubbleOverlaySnapshot } from "../gaze-bubble/gaze-bubble-overlay.types"
import { CameraTransformControls } from "../eye-tracking/components/camera-transform-controls"
import { CameraResolutionControls } from "../eye-tracking/components/camera-source-type"
import { SetupStepPanel } from "../eye-tracking/components/setup-step-panel"
import { NETWORK_CONNECTION_LABELS } from "../eye-tracking/network-camera"
import {
  EyeButtonStyles,
  EyeFieldStyles,
  WorkspaceToolStyles,
  TrackingDialogStyles,
  TrackingDialogHeaderStyles,
  TrackingDialogBodyStyles,
} from "../tracking-ui/control-styles"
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
import { RigSetup } from "./rig-setup"
import { RigWearer, WearerCardKit } from "./rig-wearer-controls"
import {
  measuredEyeEvidence,
  rigCameraModes,
  readRigImages,
  readWearerSnapshot,
} from "./rig-camera-input"
import type { MeasuredRigProfile } from "./rig-profile"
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
import type { SceneProfileRig } from "./calibration-profiles.types"
import { useCalibrationProfiles } from "./use-calibration-profiles"
import { useHandTracker } from "./use-hand-tracker"
import { useWearerMemory } from "./use-wearer-memory"
import { useMarkerTracker } from "./use-marker-tracker"
import { useSceneCamera } from "./use-scene-camera"
import {
  captureSceneProfileRig,
  restoreSceneProfileRig,
} from "./scene-profile-rig"
import {
  stableSceneCameraKey,
  stableSceneSetupKey,
  useSceneSession,
} from "./use-scene-session"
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
  sceneActions,
  onEnableRigCameras,
  onFitWearer,
  availableSecondTracker,
  onRestoreCameraCount,
}: SceneWorkspaceProps) {
  const [selectedRig, setSelectedRig] = useState<MeasuredRigProfile | null>(
    null
  )
  const [benchOpen, setBenchOpen] = useState(false)
  const benchDialog = useRef<HTMLDialogElement | null>(null)
  const [benchVisited, setBenchVisited] = useState(false)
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
    if (step < -1) {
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
  const cameraTriple =
    secondTracker &&
    tracker.connection === "live" &&
    secondTracker.connection === "live" &&
    scene.connection === "live" &&
    scene.frame &&
    tracker.source &&
    secondTracker.source &&
    scene.source
      ? JSON.stringify([
          ...[tracker, secondTracker].map((eye) => [
            stableSceneCameraKey(eye.source, eye.dimensions),
            eye.dimensions,
            eye.transform,
          ]),
          [
            stableSceneCameraKey(scene.source, scene.frame),
            scene.frame.width,
            scene.frame.height,
            scene.transform,
          ],
        ])
      : ""
  const cameraKey = useCameraIdentity(cameraTriple)
  const rig =
    selectedRig && selectedRig.cameraKey === cameraKey ? selectedRig : null
  if (selectedRig && selectedRig.cameraKey !== cameraKey) {
    setSelectedRig(null)
  }
  const identity = JSON.stringify([eyeRevision, combinedKey, rig?.id ?? null])
  const fingerprint = useCameraIdentity(combinedKey ?? "")
  const state = useSceneSession(
    tracker,
    scene.camera,
    identity,
    secondTracker,
    rig
  )
  const modelsLocked =
    tracker.settings.locked && (!secondTracker || secondTracker.settings.locked)
  const setupBusy =
    recording ||
    !!state.capture ||
    tracker.busy ||
    !!secondTracker?.busy ||
    scene.busy
  const captureSetup = () =>
    captureSceneProfileRig(
      tracker,
      model,
      scene.camera,
      secondTracker,
      secondModel
    )
  async function restoreSetup(setup: SceneProfileRig) {
    const right = setup.secondEye
      ? (secondTracker ?? availableSecondTracker)
      : secondTracker
    await restoreSceneProfileRig(setup, tracker, scene.camera, right)
    onRestoreCameraCount?.(!!setup.secondEye)
  }
  const [remember, setRemember] = useState(false)
  const memory = useWearerMemory({
    cameraKey,
    rig,
    session: state.session,
    ready:
      modelsLocked &&
      !!currentSetupKey &&
      !!currentSecondKey &&
      !!tracker.frame?.model?.ready &&
      !!secondTracker?.frame?.model?.ready &&
      !!state.binocular,
    disabled: setupBusy,
    capture: captureSetup,
    onSelect: setSelectedRig,
    onLive: () => onStepChange(2),
    restore: restoreSetup,
  })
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
    disabled: setupBusy || !!memory.pending || !!rig,
    onLoaded: (needsAccuracyCheck, rig) => {
      if (rig) {
        setSceneFov(rig.horizontalFov?.toString() ?? "")
      }
      onStepChange(needsAccuracyCheck ? 1 : 2)
    },
    captureRig: async () => {
      const rig = await captureSetup()
      const degrees = Number(sceneFov)
      return rig && degrees > 5 && degrees < 150
        ? { ...rig, horizontalFov: degrees }
        : rig
    },
    restoreRig: restoreSetup,
  })
  const wearerCheck =
    state.measuredWearer &&
    state.validation &&
    "depthRelativeRms" in state.validation
      ? state.validation
      : null
  const mapping = state.measuredWearer ?? state.calibration
  const isMarker = state.method === "marker"
  const canOpenScreen =
    step === 2 && scene.connection === "live" && !!mapping && !state.capture
  const screenTracking = canOpenScreen && screenOpen
  const verified = hasCurrentAccuracyCheck(state)
  const manualCalibration = !benchOpen && !rig && step >= 0 && !!scene.source
  const hands = useHandTracker(scene.camera, manualCalibration && !isMarker)
  const markers = useMarkerTracker(
    scene.camera,
    screenTracking || (manualCalibration && isMarker && !screenOpen),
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
  } else if (!mapping) {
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
  const measuredEyesReady =
    !!rig &&
    !!secondTracker &&
    step === -1 &&
    measuredEyeEvidence(
      tracker,
      rig.lenses.left,
      Math.max(eyeClock, tracker.latest.current?.timestamp ?? 0),
      true
    ).ready &&
    measuredEyeEvidence(
      secondTracker,
      rig.lenses.right,
      Math.max(eyeClock, secondTracker.latest.current?.timestamp ?? 0),
      true
    ).ready
  useEffect(() => {
    onStatus({
      connected: !!scene.source,
      calibrated,
      measuredRig: !!rig,
      measuredEyesReady,
      deviceId: scene.source?.deviceId,
      url: scene.source?.url,
      recording,
      eyeGeometry,
    })
  }, [
    onStatus,
    recording,
    scene.source,
    calibrated,
    eyeGeometry,
    rig,
    measuredEyesReady,
  ])
  const canCapture =
    !!scene.source &&
    scene.connection === "live" &&
    modelsLocked &&
    referenceTracker.status === "ready"
  const active = Math.max(0, step)
  const live = active === 2 && !state.capture
  const measurement = state.measurement
  const maxAge = MAX_FRAME_AGE_MS + Math.abs(state.delayMs)
  const livePoint =
    scene.connection === "live" &&
    (measurement?.valid || measurement?.preview) &&
    measurement.eyeTimestamp !== null &&
    eyeClock - measurement.eyeTimestamp <= maxAge &&
    measurement.sceneTimestamp !== null &&
    eyeClock - measurement.sceneTimestamp <= maxAge
      ? measurement.position
      : null
  let signal = "Waiting for gaze"
  if (livePoint) {
    signal = `X ${(livePoint[0] * 100).toFixed(1)}%   Y ${(livePoint[1] * 100).toFixed(1)}%`
  }
  const checked = verified && !measurement?.preview
  let checkLabel = "Accuracy not verified"
  if (checked && state.validation) {
    checkLabel = `Check · ${state.validation.pixelRms.toFixed(1)} px RMS`
  } else if (measurement?.estimated) {
    checkLabel = "Estimate · not verified"
  }
  const cameraSettings = (
    <>
      {!rig && active >= 1 && !state.capture && (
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
            Enter this before the accuracy check to report error in degrees. Use
            the horizontal field of view of the oriented camera image. Angular
            error is an estimate and does not correct lens distortion.
          </small>
        </details>
      )}
      {!rig && active >= 1 && (
        <details className={`scene-delay-settings ${SceneDelaySettingsStyles}`}>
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
    </>
  )
  const showEye = step >= 0 && (active === 1 || !!state.capture)
  const eyeEvidence = rig
    ? measuredEyeEvidence(
        tracker,
        rig.lenses.left,
        Math.max(eyeClock, tracker.frame?.timestamp ?? 0)
      )
    : sceneEyeEvidence(
        tracker.frame,
        tracker.settings.locked,
        Math.max(eyeClock, tracker.frame?.timestamp ?? 0)
      )
  const secondEyeEvidence =
    secondTracker &&
    (rig
      ? measuredEyeEvidence(
          secondTracker,
          rig.lenses.right,
          Math.max(eyeClock, secondTracker.frame?.timestamp ?? 0)
        )
      : sceneEyeEvidence(
          secondTracker.frame,
          secondTracker.settings.locked,
          Math.max(eyeClock, secondTracker.frame?.timestamp ?? 0)
        ))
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
    rig
      ? "Keep both eyes visible. The first dot aligns gaze. The second only checks it."
      : calibrationDescription,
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
  const sourceControls = (bench: boolean) => (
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
          ? [tracker.source?.url ?? "", secondTracker.source?.url ?? ""].filter(
              Boolean
            )
          : undefined
      }
      onConnected={() => {
        if (!bench) {
          onStepChange(1)
        }
      }}
      active={!bench && step === 0 && modelsLocked}
    />
  )
  const resolutionControls = (
    <CameraResolutionControls
      label="Scene camera"
      track={scene.cameraTrack}
      dimensions={scene.source?.captureSize}
      network={scene.source?.kind === "network"}
      disabled={recording || scene.busy || !!state.capture}
      onApplied={() => {
        state.session.invalidate()
        if (step > 0) {
          onStepChange(1)
          benchDialog.current?.close()
        }
      }}
    />
  )
  const hardwareStation = (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={WorkspaceToolStyles}
        onClick={() => {
          setBenchVisited(true)
          setBenchOpen(true)
          benchDialog.current?.showModal()
        }}
      >
        <Box size={16} aria-hidden="true" />
        Rig setup
      </button>
      <dialog
        ref={benchDialog}
        aria-label="Hardware rig setup and printable cards"
        onClose={() => setBenchOpen(false)}
        className={`rig-station ${TrackingDialogStyles} sm:max-w-3xl`}
      >
        <div className={TrackingDialogHeaderStyles}>
          <div>
            <h2>One-time rig setup</h2>
            <p className="mt-1 text-xs text-[var(--dim)]">
              {rig
                ? `Selected rig: ${rig.name}`
                : "Measure the headset and save each eye-camera mount setting."}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close hardware rig setup"
            className="grid size-10 shrink-0 place-items-center rounded-md border border-[var(--border)] hover:bg-[var(--muted)]"
            onClick={() => benchDialog.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        {benchVisited && (
          <div className={`${TrackingDialogBodyStyles} grid gap-4 text-sm`}>
            {!secondTracker && (
              <section className="rig-intro grid gap-2 rounded-lg border border-[var(--border)] p-4">
                <h3 className="font-semibold">Enable both eye cameras</h3>
                <p className="text-xs text-[var(--dim)]">
                  The measured rig uses two inward-facing eye cameras and one
                  outward-facing scene camera. You can prepare the cards before
                  connecting any cameras.
                </p>
                <button
                  type="button"
                  className={`eye-button ${EyeButtonStyles} primary w-fit`}
                  disabled={!onEnableRigCameras || recording || !!state.capture}
                  onClick={() => onEnableRigCameras?.()}
                >
                  Enable two eye cameras
                </button>
              </section>
            )}
            {secondTracker && (!tracker.source || !secondTracker.source) && (
              <button
                type="button"
                className={`${WorkspaceToolStyles} w-fit`}
                onClick={() => {
                  benchDialog.current?.close()
                  onStepChange(-3)
                }}
              >
                Go to eye camera connections
              </button>
            )}
            {secondTracker && (step < 0 || !scene.source) && (
              <details
                open={
                  !scene.source && !!tracker.source && !!secondTracker.source
                }
              >
                <summary className="cursor-pointer font-medium">
                  Connect the scene camera
                </summary>
                <p className="my-2">
                  Connect the left and right eye cameras on the Camera step.
                  Then connect the outward-facing ESP here. Keep the glasses on
                  a stand for rig measurement.
                </p>
                {sourceControls(true)}
                {resolutionControls}
              </details>
            )}
            <RigSetup
              cameraKey={cameraKey || null}
              cameraModes={rigCameraModes(tracker, secondTracker, scene.camera)}
              getImages={(roles) =>
                readRigImages(tracker, secondTracker, scene.camera, roles)
              }
              onSelect={(chosen) => {
                if (!benchOpen) {
                  return
                }
                setSelectedRig(chosen)
                if (chosen) {
                  benchDialog.current?.close()
                  onFitWearer?.()
                }
              }}
              disabled={!benchOpen || recording || !!state.capture}
            />
            <details>
              <summary className="cursor-pointer font-medium">
                Printable targets
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
                <a
                  href="/calibration/gazecore-compact-fixture-cards.pdf"
                  download
                  className={WorkspaceToolStyles}
                >
                  <Download size={16} aria-hidden="true" /> Print compact
                  Y-fixture cards
                </a>
                <a
                  href="/calibration/gazecore-calibration-cards.pdf"
                  download
                  className={WorkspaceToolStyles}
                >
                  Full-size card kit
                </a>
                <a
                  href="/calibration/gazecore-wide-camera-targets.pdf"
                  download
                  className={WorkspaceToolStyles}
                >
                  Wide-camera targets
                </a>
              </div>
              <p className="mt-2 text-xs text-[var(--dim)]">
                Cut one left eye, one right eye and one ESP card from the
                compact sheet. Use larger targets at longer distances.
              </p>
            </details>
            <WearerCardKit />
          </div>
        )}
      </dialog>
    </>
  )
  const nicknameField = (
    <label className={`eye-field ${EyeFieldStyles}`}>
      Nickname (optional)
      <input
        maxLength={40}
        value={memory.nickname}
        placeholder="Number automatically"
        onChange={(event) => memory.setNickname(event.target.value)}
      />
    </label>
  )
  const startupProfilePicker =
    startupProfiles && (profiles.startup.profiles.length > 0 || memory.saved)
      ? createPortal(
          <>
            {memory.saved && (
              <section
                className="mb-4 grid gap-2 text-sm"
                aria-label="Saved glasses"
              >
                {memory.wearers.length > 1 ? (
                  <label className={`eye-field ${EyeFieldStyles}`}>
                    Saved wearer
                    <select
                      disabled={setupBusy || !!memory.pending || memory.saving}
                      value={memory.saved.name}
                      onChange={(event) => memory.select(event.target.value)}
                    >
                      {memory.wearers.map(({ name, rig }) => (
                        <option key={name} value={name}>
                          {name} · {rig.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <strong>
                    {memory.saved.name} · {memory.saved.rig.name}
                  </strong>
                )}
                <p className="text-xs">
                  Same wearer and mount marks? Left:{" "}
                  {memory.saved.rig.mounts.left} · Right:{" "}
                  {memory.saved.rig.mounts.right}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={setupBusy || !!memory.pending || memory.saving}
                    className={`eye-button ${EyeButtonStyles} primary`}
                    onClick={() => void memory.resume()}
                  >
                    Use saved fit
                  </button>
                  <button
                    type="button"
                    disabled={!!memory.pending || setupBusy || memory.saving}
                    className="text-xs underline"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Forget ${memory.saved?.name} on this device?`
                        )
                      ) {
                        memory.forget()
                      }
                    }}
                  >
                    Forget wearer
                  </button>
                </div>
                {memory.message && (
                  <p role="status" className="text-xs">
                    {memory.message}
                  </p>
                )}
              </section>
            )}
            {!!profiles.startup.profiles.length && !rig && (
              <CalibrationProfileControls
                controller={profiles.startup}
                restoreSetupOnly
              />
            )}
          </>,
          startupProfiles
        )
      : null
  return (
    <section
      className={[
        `scene-workspace ${SceneWorkspaceStyles}`,
        live && "scene-results",
        showEye && "with-eye-preview",
        showEye && isMarker && "with-screen-marker",
      ]
        .filter(Boolean)
        .join(" ")}
      hidden={step < 0}
      aria-label="Scene camera workspace"
    >
      {startupProfilePicker}
      {sceneActions && createPortal(hardwareStation, sceneActions)}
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
            <span>{live ? "Live gaze" : "Scene camera"}</span>
          </div>
          {live && recording && (
            <span role="status" className="recording-indicator">
              Recording session
            </span>
          )}
          {live && <span className="scene-signal">{signal}</span>}
          {!live && (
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
          )}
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
            resetKey: mapping,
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
          {live && (
            <strong className="scene-verification" data-checked={checked}>
              {checkLabel}
            </strong>
          )}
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
            hidden={!!rig}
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
        stepName={rig && active === 1 ? "Align gaze" : NAMES[active]}
        description={description}
        error={scene.error || (!rig && referenceTracker.error) || ""}
        message={
          (state.validation && !state.validation.passed) ||
          (live &&
            state.notice === "One-point estimate · accuracy not measured.")
            ? ""
            : state.notice ||
              (!state.capture && !state.calibration ? orientationNotice : "")
        }
        stage={
          !rig && isMarker && showEye ? (
            <ScreenCalibrationMarker capturing={!!state.capture} />
          ) : undefined
        }
      >
        {step === 0 && sourceControls(false)}
        <div hidden={!live} className="scene-session-actions">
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
        {!rig && !live && !state.capture && (
          <CalibrationProfileControls controller={profiles} />
        )}
        {!state.capture &&
          !live &&
          (!rig || active === 0) &&
          resolutionControls}
        {active === 0 && rig && scene.connection === "live" && (
          <button
            type="button"
            className={EyeButtonStyles}
            onClick={() => onStepChange(1)}
          >
            Continue to wearer calibration
          </button>
        )}
        {rig && active === 1 && tracker.settings.format !== "spatial" && (
          <p role="status">
            Select Auto tracking at the top to fit both eyes for the measured
            rig.
          </p>
        )}
        {rig && active === 1 && (
          <>
            <label className="flex items-center gap-2 py-2 text-xs">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Remember this wearer on this device
            </label>
            {remember && nicknameField}
            <RigWearer
              key={identity + modelsLocked}
              camera={scene.camera}
              profile={rig}
              readSample={() =>
                readWearerSnapshot(tracker, secondTracker, scene.camera, rig)
              }
              onReset={memory.reset}
              disabled={
                !modelsLocked ||
                tracker.settings.format !== "spatial" ||
                secondTracker?.settings.format !== "spatial" ||
                recording ||
                benchOpen
              }
              onVerified={(wearer, validation) => {
                state.session.acceptMeasuredWearer(wearer, validation)
                if (remember) {
                  void memory.save()
                  setRemember(false)
                }
                onStepChange(2)
              }}
            />
          </>
        )}
        {!rig && (active === 1 || state.capture) && (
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
        {!rig && active === 2 && !state.capture && (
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
        {rig && active === 2 && (
          <div className="scene-fit-result space-y-2 text-sm">
            {wearerCheck && verified ? (
              <>
                <h3 className="font-semibold">{rig.name}</h3>
                <p className="text-xs">
                  Check passed · {wearerCheck.angularRmsDegrees?.toFixed(1)}° at
                  the second dot.{" "}
                  {wearerCheck.depthRelativeRms === null && "2D gaze only."}
                </p>
                <details className="scene-group">
                  <summary className="cursor-pointer">Diagnostics</summary>
                  <p>
                    Scene error {wearerCheck.pixelRms.toFixed(1)} px RMS (
                    {wearerCheck.angularRmsDegrees?.toFixed(2)}°). Left eye{" "}
                    {wearerCheck.leftAngularRmsDegrees.toFixed(2)}°, right eye{" "}
                    {wearerCheck.rightAngularRmsDegrees.toFixed(2)}° RMS.
                  </p>
                  {wearerCheck.depthRelativeRms !== null && (
                    <p>
                      Depth error{" "}
                      {(wearerCheck.depthRelativeRms * 100).toFixed(1)}% RMS
                      across {wearerCheck.pairs} readings at this target and
                      distance.
                    </p>
                  )}
                </details>
                {memory.currentSaved ? (
                  <p role="status" className="text-xs">
                    {memory.currentSaved} saved on this device.
                  </p>
                ) : (
                  !memory.saving && (
                    <details className="text-xs" open={!!memory.message}>
                      <summary className="cursor-pointer py-1">
                        Remember this wearer
                      </summary>
                      {nicknameField}
                      <button
                        type="button"
                        className={EyeButtonStyles}
                        disabled={setupBusy}
                        onClick={() => void memory.save()}
                      >
                        Save fit
                      </button>
                    </details>
                  )
                )}
                {memory.message && (
                  <p role="status" className="text-xs">
                    {memory.message}
                  </p>
                )}
              </>
            ) : (
              <p>
                {state.reusedCalibration
                  ? `${rig.name} · Saved fit, not rechecked. ${state.measuredWearer?.directionOnly ? "2D gaze only. " : ""}Align again if the glasses have shifted.`
                  : "Complete the two wearer fixations."}
              </p>
            )}
            <button
              type="button"
              disabled={recording}
              className={`eye-button ${EyeButtonStyles} secondary`}
              onClick={() => {
                state.session.invalidate("")
                onStepChange(1)
              }}
            >
              Align again
            </button>
          </div>
        )}
        {live && (
          <details className="scene-group">
            <summary>Tools</summary>
            {!rig && !recording && (
              <CalibrationProfileControls controller={profiles} />
            )}
            {!rig && resolutionControls}
            {cameraSettings}
            <button
              type="button"
              className={`eye-button ${EyeButtonStyles} secondary mt-2`}
              disabled={!canOpenScreen}
              onClick={() => setScreenOpen(true)}
            >
              <Monitor size={16} aria-hidden="true" /> Open marked screen
            </button>
          </details>
        )}
        {!live && cameraSettings}
      </SetupStepPanel>
    </section>
  )
}
