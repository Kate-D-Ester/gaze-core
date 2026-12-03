import { HeatmapHistory } from "@/features/gaze-recording/heatmap-history"
import { ScreenRecordingControls } from "@/features/gaze-recording/screen-recording-controls"
import { assessValidation } from "@/features/tracking-calibration/validation-assessment"
import { useScreenGeometry } from "@/features/tracking-calibration/use-screen-geometry"
import { useSessionAlignment } from "@/features/tracking-calibration/use-session-alignment"
import {
  RETURN_CHECK_TARGETS,
  RECENTER_TARGETS,
  RECENTER_HOLD,
  PERSONAL_RESIDUAL_TARGETS,
  alignGazePoint,
  evaluatePersonalResidual,
  evaluateCenterRecenter,
  evaluateReturnCheck,
} from "@/features/tracking-calibration/session-alignment"
import { CalibrationProfileControls } from "@/features/tracking-calibration/calibration-profile-controls"
import {
  RGB_VIEWPORT_TOLERANCE_PX,
  viewportMatches,
  viewportMismatchReason,
} from "@/features/tracking-calibration/calibration-profiles"
import { useSavedCalibration } from "@/features/tracking-calibration/use-calibration-profiles"
import { useCameraIdentity } from "@/features/tracking-calibration/use-camera-identity"
import type {
  CalibrationContext,
  CalibrationPayload,
} from "@/features/tracking-calibration/calibration-profiles.types"
import { TrackingBrand } from "@/features/tracking-ui/tracking-brand"
import { GazeBubbleOverlay } from "@/features/gaze-bubble/gaze-bubble-overlay"
import { GAZE_BUBBLE_MAX_AGE_MS } from "@/features/gaze-bubble/gaze-bubble"
import { hasRemoteHeadCompensation } from "@/features/remote-eye-tracking/joint-motion-calibration"
import {
  HEAD_CHECK_TARGETS,
  HEAD_CHECK_PHASES,
  webcamHeadCenter,
  HEAD_CHECK_MOVEMENTS,
  scoreHeadMovementCheck,
} from "@/features/remote-eye-tracking/head-motion-calibration"
import type { HeadCheckAxis } from "@/features/remote-eye-tracking/head-motion-calibration.types"
import {
  CalibratedHeadRange,
  HeadMovementCheckControls,
} from "@/features/remote-eye-tracking/components/calibrated-head-range"
import { RemoteValidationSummary } from "@/features/remote-eye-tracking/components/remote-validation-summary"
import { REMOTE_MODES } from "@/features/remote-eye-tracking/components/remote-setup"

import { HeadReadout } from "@/features/remote-eye-tracking/components/head-readout"
import { RemoteModePicker } from "@/features/remote-eye-tracking/components/remote-mode-picker"
import { RemoteSetupProgress } from "@/features/remote-eye-tracking/components/remote-setup-progress"
import { RemoteCameraPreview } from "@/features/remote-eye-tracking/components/remote-camera-preview"
import type { IrSphereCalibrationDiagnostic } from "@/features/remote-eye-tracking/ir-face-features.types"
import { RemotePerformanceReadout } from "@/features/remote-eye-tracking/components/remote-performance-readout"
import { RemoteVectorReadout } from "@/features/remote-eye-tracking/components/remote-vector-readout"
import { GazeOffsetControls } from "@/features/eye-tracking/components/gaze-offset-controls"
import { SavedCameraOption } from "@/features/eye-tracking/components/saved-camera-option"
import { CameraResolutionControls } from "@/features/eye-tracking/components/camera-source-type"
import { applyGazeOffset } from "@/features/eye-tracking/gaze-offset"
import { useCameraSourcePreferences } from "@/features/eye-tracking/use-camera-source-preferences"
import {
  isRgbMode,
  WEBCAM_TILTS,
  type WebcamPlacement,
} from "@/features/remote-eye-tracking/remote-eye-tracking.types"
import { useGazeAdjustment } from "@/features/eye-tracking/use-gaze-adjustment"
import {
  createRemotePoseSupport,
  evaluateRemoteValidation,
  poseSupported,
  predictRemoteGaze,
  predictRemoteGazeWithoutHeadCorrection,
  remoteFeatureVersion,
  validObservation,
} from "@/features/remote-eye-tracking/calibration"
import { RemoteCalibrationOverlay } from "@/features/remote-eye-tracking/calibration-overlay"
import { AdaptiveCalibrationOverlay } from "@/features/remote-eye-tracking/adaptive-calibration-overlay"
import type {
  AdaptiveCalibrationResult,
  AdaptiveHeadCalibration,
} from "@/features/remote-eye-tracking/adaptive-calibration.types"
import { hasRgbBasePoint } from "@/features/remote-eye-tracking/base-point-input"
import {
  isFaceClipped,
  observationStatus,
  WEBCAM_FRAMING_HINT,
  remoteRecordingReason,
} from "@/features/remote-eye-tracking/observation-status"
import {
  Hint,
  IconButton,
  LocalVideoButton,
  SetupHelp,
} from "@/features/remote-eye-tracking/remote-controls"
import type {
  CalibrationSample,
  Point,
  Rect,
  RemoteCalibration,
  RemoteMode,
  ValidationResult,
} from "@/features/remote-eye-tracking/remote-eye-tracking.types"
import {
  usePhoneRotation,
  useRemoteTracker,
  useWebcamPlacement,
} from "@/features/remote-eye-tracking/use-remote-tracker"
import {
  useRemoteCapture,
  useRemoteLiveTrace,
} from "@/features/remote-eye-tracking/use-live-trace"
import {
  ArrowLeft,
  ArrowRight,
  Axis3D,
  Camera,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileVideo,
  Focus,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Move3D,
  Play,
  RefreshCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  SwitchCamera,
  X,
} from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import {
  EyeAppStyles,
  StatusLightStyles,
} from "../features/tracking-ui/layout-styles"
import { EyeHeaderStyles } from "../features/tracking-ui/head-tracking-styles"
import { EyeButtonStyles } from "../features/tracking-ui/control-styles"
import {
  RemoteActionsStyles,
  RemoteAlertStyles,
  RemoteAppStyles,
  RemoteBottomActionsStyles,
  RemoteCameraPanelStyles,
  RemoteCheckStyles,
  RemoteCheckboxStyles,
  RemoteContentStyles,
  RemoteControlsStyles,
  RemoteFieldLabelStyles,
  RemoteDetailsStyles,
  RemoteFieldStyles,
  RemoteGoodStyles,
  RemoteHeadPanelStyles,
  RemoteHeaderToolsStyles,
  RemoteIconButtonStyles,
  RemoteLiveStatusStyles,
  RemoteMutedStyles,
  RemotePageHeadingStyles,
  RemotePanelTitleStyles,
  RemotePreviewFooterStyles,
  RemoteSetupHeadingStyles,
  RemoteSummaryStyles,
  RemoteTitleStyles,
  RemoteTooltipStyles,
  RemoteWorkspaceStyles,
} from "../features/tracking-ui/remote-styles"
import type {
  RemoteCaptureKind,
  RemotePreviewDimensions,
  WebcamRecenterAdjustment,
  WebcamMovementCheck,
} from "./remote-eye-tracking-page.types"
const FULL_ROI: Rect = { x: 0, y: 0, width: 1, height: 1 }
const CHECK_TARGETS: Partial<Record<RemoteCaptureKind, Point[]>> = {
  "movement-check": HEAD_CHECK_TARGETS,
  check: RETURN_CHECK_TARGETS,
  recenter: RECENTER_TARGETS,
}
const CAPTURE_PHASES = {
  calibrate: "calibration",
  head: "head",
  validate: "validation",
  check: "check",
  repair: "repair",
  recenter: "recenter",
  "movement-check": "movement-check",
} as const
export function RemoteEyeTrackingPage() {
  const screenGeometry = useScreenGeometry()
  const [mode, setMode] = useState<RemoteMode | null>(null)
  const [step, setStep] = useState(0)
  const [advanceAfterStart, setAdvanceAfterStart] = useState(false)
  const { deviceId, setDeviceId } = useCameraSourcePreferences(
    `remote-${mode ?? "webcam"}`
  )
  const [roi, setRoi] = useState<Rect>(FULL_ROI)
  const [threshold, setThreshold] = useState(0)
  const [irRollCompensation, setIrRollCompensation] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [dragStart, setDragStart] = useState<Point | null>(null)
  const [headMovementEnabled, setHeadMovementEnabled] = useState(true)
  const fiveDotSetup = isRgbMode(mode)
  const mobile = mode === "mobile"
  const positionLabel = mobile ? "Selfie camera position" : "Webcam position"
  const tiltLabel = mobile ? "Phone tilt" : "Webcam tilt"
  const includeHeadMovement = !fiveDotSetup && headMovementEnabled
  const [calibration, setCalibration] = useState<RemoteCalibration | null>(null)
  const { offset, setOffset } = useGazeAdjustment(calibration)
  const [lastRecenter, setLastRecenter] =
    useState<WebcamRecenterAdjustment | null>(null)
  const { alignment, setAlignment } = useSessionAlignment(calibration)
  const neutralHead =
    fiveDotSetup && calibration && lastRecenter?.model === calibration
      ? lastRecenter.neutral
      : null
  const [movementAxis, setMovementAxis] = useState<HeadCheckAxis>("x")
  const [lastMovementCheck, setLastMovementCheck] =
    useState<WebcamMovementCheck | null>(null)
  const movementReport =
    lastMovementCheck?.model === calibration ? lastMovementCheck.report : null
  const [validationOffset, setValidationOffset] = useState<Point>([0, 0])
  const [validationPresenceEpoch, setValidationPresenceEpoch] = useState(0)
  const [validation, setValidation] = useState<ValidationResult | null>(null)
  const [validationRequirements, setValidationRequirements] = useState({
    targetCount: 5,
    minimumSamples: 18,
  })
  const [samples, setSamples] = useState<CalibrationSample[]>([])
  const [headSamples, setHeadSamples] = useState<CalibrationSample[]>([])
  const [refinement, setRefinement] =
    useState<AdaptiveCalibrationResult["refinement"]>()
  const [sphereDiagnostic, setSphereDiagnostic] =
    useState<IrSphereCalibrationDiagnostic | null>(null)
  const [validationSamples, setValidationSamples] = useState<
    CalibrationSample[]
  >([])
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [capture, setCapture] = useState<RemoteCaptureKind | null>(null)
  const [correctionRequest, setCorrectionRequest] = useState(0)
  const [showGaze, setShowGaze] = useState(false)
  const [showVectors, setShowVectors] = useState(true)
  const [notice, setNotice] = useState("")
  const [recordCalibration, setRecordCalibration] = useState(false)
  const recording = useRemoteCapture()
  const { stop: stopRecording, observe: recordObservation } = recording
  const clearCalibration = useCallback(() => {
    stopRecording("setup-changed")
    setLastMovementCheck(null)
    setCalibration(null)
    setValidation(null)
    setCapture(null)
    setShowGaze(false)
    setSamples([])
    setHeadSamples([])
    setRefinement(undefined)
    setSphereDiagnostic(null)
    setValidationSamples([])
  }, [stopRecording])
  const settings = useMemo(
    () => ({ roi, threshold, irRollCompensation }),
    [roi, threshold, irRollCompensation]
  )
  const {
    state: tracker,
    videoRef,
    latest,
    start: startTracker,
    startVideo,
    stop: stopTracker,
    requestCameraAccess,
    refreshDevices,
  } = useRemoteTracker(
    settings,
    () => {
      stopRecording("camera-interrupted")
      setAdvanceAfterStart(false)
      setValidation(null)
      setCapture(null)
      setShowGaze(false)
      setStep(1)
      setNotice("Camera paused · calibration kept. Reconnect the same camera.")
    },
    () => {
      if (capture && capture !== "validate") {
        stopRecording("tracking-interrupted")
        setCapture(null)
        setNotice(
          "Capture paused because tracking was lost. Start again when one face is visible."
        )
      }
    }
  )
  const selected = REMOTE_MODES.find((item) => item.id === mode)
  const replaying = tracker.source === "video"
  const ready = tracker.status === "ready"
  const cameraResolution = (
    <CameraResolutionControls
      label="Camera"
      track={tracker.cameraTrack}
      disabled={!ready || !!capture || recording.status === "recording"}
      onApplied={() => {
        clearCalibration()
        setNotice("Camera resolution changed. Calibrate again before tracking.")
      }}
    />
  )
  const invalidateCalibration = useCallback(
    (reason?: string) => {
      clearCalibration()
      let nextStep = 1
      if (ready) {
        nextStep = 3
      }
      setStep(nextStep)
      setNotice(
        ready && !replaying
          ? (reason ??
              "Phone rotation changed. Return to the saved orientation or calibrate here.")
          : ""
      )
    },
    [clearCalibration, ready, replaying]
  )
  const phoneRotation = usePhoneRotation(
    mobile && ready && !replaying,
    invalidateCalibration
  )
  const observation = tracker.observation
  useEffect(() => {
    if (observation) {
      recordObservation(observation)
    }
  }, [observation, recordObservation])
  const valid = ready && !!observation && validObservation(observation)
  const faceClipped =
    fiveDotSetup && valid && !replaying ? isFaceClipped(observation) : null
  const calibrationSignalReady =
    valid && (!observation?.baseModelVersion || hasRgbBasePoint(observation))
  const presenceEpoch = fiveDotSetup ? tracker.webcamPresenceEpoch : 0
  const [captureStart, setCaptureStart] = useState({
    kind: capture,
    presenceEpoch,
  })
  if (captureStart.kind !== capture) {
    setCaptureStart({ kind: capture, presenceEpoch })
  }
  const previousTrackingSession =
    validation !== null && validationPresenceEpoch !== presenceEpoch
  const activeCalibration = ready && !replaying ? calibration : null
  if (advanceAfterStart && ready) {
    setAdvanceAfterStart(false)
    setStep(calibration ? 5 : 3)
  }
  const cameraIdentity = useCameraIdentity(tracker.cameraDeviceId ?? deviceId)
  const { placement, positions, setPlacement } = useWebcamPlacement(
    fiveDotSetup ? cameraIdentity : "",
    mobile ? phoneRotation : undefined
  )
  const hasPlacement =
    fiveDotSetup &&
    (placement.position !== "unspecified" || placement.tilt !== "unspecified")
  let observedVersion = calibration?.featureVersion ?? ""
  if (valid && observation) {
    observedVersion = remoteFeatureVersion(observation)
  }
  const [lastFeatureVersion, setLastFeatureVersion] = useState("")
  if (observedVersion && lastFeatureVersion !== observedVersion) {
    setLastFeatureVersion(observedVersion)
  }
  const featureVersion = observedVersion || lastFeatureVersion
  const inputWidth = observation?.width ?? 0
  const inputHeight = observation?.height ?? 0
  const profileContext = useMemo<CalibrationContext | null>(() => {
    if (
      !mode ||
      !ready ||
      replaying ||
      !cameraIdentity ||
      inputWidth <= 0 ||
      inputHeight <= 0 ||
      !featureVersion
    ) {
      return null
    }
    return {
      version: 1,
      tracker: mode,
      featureVersion,
      cameraIdentity,
      width: inputWidth,
      height: inputHeight,
      inputTransform: "camera-raw",
      outputSpace: "screen",
      screenAspect: screenGeometry.aspectRatio,
      setupKey: JSON.stringify({
        ...(!fiveDotSetup && { roi, irRollCompensation }),
        viewport: [screenGeometry.width, screenGeometry.height],
        ...(mobile && phoneRotation !== null && { phoneRotation }),
        ...(hasPlacement && { webcamPlacement: placement }),
      }),
      geometryId: null,
    }
  }, [
    mode,
    ready,
    replaying,
    cameraIdentity,
    featureVersion,
    inputWidth,
    inputHeight,
    roi,
    irRollCompensation,
    screenGeometry.width,
    screenGeometry.height,
    screenGeometry.aspectRatio,
    mobile,
    phoneRotation,
    hasPlacement,
    fiveDotSetup,
    placement,
  ])
  const profilePayload = useMemo<CalibrationPayload | null>(
    () => (calibration ? { kind: "remote", model: calibration } : null),
    [calibration]
  )
  const profiles = useSavedCalibration({
    context: profileContext,
    payload: profilePayload,
    offset,
    alignment,
    ready,
    disabled: !!capture || replaying,
    onIncompatible: invalidateCalibration,
    onLoaded: (payload, savedOffset, savedAlignment) => {
      if (payload.kind !== "remote") {
        return
      }
      setLastRecenter(null)
      setNotice("")
      setCalibration(payload.model)
      setOffset(savedOffset, payload.model)
      setAlignment(savedAlignment, payload.model)
      setSamples([])
      setHeadSamples([])
      setRefinement(undefined)
      setSphereDiagnostic(null)
      setValidationSamples([])
      setValidation(null)
      setViewport({ width: window.innerWidth, height: window.innerHeight })
      setShowGaze(true)
      setStep(5)
    },
  })
  const supported =
    !activeCalibration ||
    poseSupported(activeCalibration, observation?.pose ?? null)
  const checkedPoseSupport = useMemo(() => {
    if (!calibration || validationSamples.length === 0) {
      return null
    }
    const measured = validationSamples.filter(
      (sample) => predictRemoteGaze(calibration, sample.observation) !== null
    )
    return {
      ...calibration,
      ...createRemotePoseSupport(measured),
      headCorrection: undefined,
      motionFit: undefined,
      webcamGeometry: undefined,
      webcamDirection: undefined,
    }
  }, [calibration, validationSamples])
  const withinCheckedPose =
    checkedPoseSupport !== null &&
    poseSupported(checkedPoseSupport, observation?.pose ?? null, "validation")
  const mappedPoint =
    activeCalibration && observation
      ? predictRemoteGaze(activeCalibration, observation)
      : null
  const point = applyGazeOffset(alignGazePoint(mappedPoint, alignment), offset)
  const liveTrace = useRemoteLiveTrace({
    calibration: activeCalibration,
    alignment,
    offset,
    width: screenGeometry.width,
    height: screenGeometry.height,
    enabled: ready && !capture,
    observation,
    mappedPoint,
    screenPoint: point,
  })
  const beforeHeadCorrection =
    activeCalibration &&
    (!activeCalibration.motionFit ||
      activeCalibration.motionFit.movingReadout ||
      activeCalibration.headCorrection) &&
    observation
      ? predictRemoteGazeWithoutHeadCorrection(activeCalibration, observation)
      : null
  const adjustedSinceValidation =
    validation !== null &&
    offset.some((value, index) => value !== validationOffset[index])
  useEffect(() => {
    const invalidate = () => {
      const current = { width: window.innerWidth, height: window.innerHeight }
      if (
        !calibration ||
        capture ||
        viewportMatches(
          viewport,
          current,
          fiveDotSetup ? RGB_VIEWPORT_TOLERANCE_PX : 0
        )
      ) {
        return
      }
      invalidateCalibration(viewportMismatchReason(viewport, current))
    }
    const hidden = () => {
      if (document.hidden && mode) {
        stopRecording("page-hidden")
        setCapture(null)
        setShowGaze(false)
      }
    }
    // An empty setup has nothing to invalidate. On rotation a late resize
    // must allow a compatible saved profile to load in the new viewport.
    window.addEventListener("resize", invalidate)
    document.addEventListener("visibilitychange", hidden)
    // Capture can end while resized even when saved profiles are unavailable.
    invalidate()
    return () => {
      window.removeEventListener("resize", invalidate)
      document.removeEventListener("visibilitychange", hidden)
    }
  }, [
    mode,
    capture,
    calibration,
    fiveDotSetup,
    viewport,
    invalidateCalibration,
    stopRecording,
  ])
  function choose(next: RemoteMode) {
    setAdvanceAfterStart(false)
    setLastFeatureVersion("")
    stopTracker()
    clearCalibration()
    setMode(next)
    setStep(1)
    setRoi(FULL_ROI)
    setThreshold(0)
    setNotice("")
  }
  function start() {
    if (!mode) {
      return
    }
    stopRecording("camera-restarted")
    setValidation(null)
    setCapture(null)
    setShowGaze(false)
    setNotice("")
    void startTracker(mode, deviceId || undefined)
    // Starting a replacement stream synchronously stops the old session first.
    setAdvanceAfterStart(true)
  }
  function inspectVideo(file: File) {
    if (!mode) {
      return
    }
    clearCalibration()
    setAdvanceAfterStart(false)
    setSelecting(false)
    setNotice("")
    void startVideo(mode, file)
    setStep(3)
  }
  function stop() {
    stopRecording("camera-stopped", partialRecordingResults())
    setAdvanceAfterStart(false)
    stopTracker()
    setCapture(null)
    setShowGaze(false)
    setValidation(null)
    setStep(1)
  }
  function returnToCameraChoices() {
    setAdvanceAfterStart(false)
    stopTracker()
    clearCalibration()
    setSelecting(false)
    setDragStart(null)
    setNotice("")
    setStep(0)
    setMode(null)
  }
  function goToPreviousStep() {
    if (step === 1) {
      returnToCameraChoices()
      return
    }
    goToStep(step === 3 ? 1 : step - 1)
  }
  const allowedSteps = [0]
  if (mode) {
    allowedSteps.push(1)
  }
  if (ready) {
    allowedSteps.push(3)
  }
  if (activeCalibration) {
    allowedSteps.push(4, 5)
  }
  function goToStep(nextStep: number) {
    if (!allowedSteps.includes(nextStep)) {
      return
    }
    if (nextStep === 0) {
      returnToCameraChoices()
      return
    }
    stopRecording("navigation", partialRecordingResults())
    setAdvanceAfterStart(false)
    setCapture(null)
    setShowGaze(false)
    setNotice("")
    setStep(nextStep)
  }
  function finishCapture(
    collected: CalibrationSample[],
    dimensions: RemotePreviewDimensions,
    attempts?: CalibrationSample[]
  ) {
    setCapture(null)
    if (capture !== "movement-check") {
      setShowGaze(false)
    }
    if (replaying) {
      return
    }
    if (
      capture !== "validate" &&
      captureStart.presenceEpoch !== presenceEpoch
    ) {
      setNotice(
        "Tracking was interrupted. Repeat the check in your current position."
      )
      return
    }
    if (capture === "check" || capture === "validate") {
      setValidationPresenceEpoch(captureStart.presenceEpoch)
    }
    if (capture === "movement-check" && calibration) {
      const readings = attempts ?? []
      const result = scoreHeadMovementCheck(
        movementAxis,
        readings,
        dimensions,
        (obs) =>
          applyGazeOffset(
            alignGazePoint(predictRemoteGaze(calibration, obs), alignment),
            offset
          )
      )
      setLastMovementCheck({
        model: calibration,
        report: {
          ...result,
          attempts: readings,
          phaseOrder: HEAD_CHECK_PHASES.map((phase) => phase.name),
          offset,
          alignment,
        },
      })
      setNotice("")
      return
    }
    if (capture === "repair" && calibration) {
      const readings = (attempts ?? collected).map((sample) => ({
        timestamp: sample.observation.timestamp,
        targetId: sample.targetId,
        target: sample.target,
        point: predictRemoteGaze(calibration, sample.observation),
        reason: sample.observation.reason,
      }))
      const repaired = evaluatePersonalResidual(
        readings,
        dimensions,
        !!profileContext
      )
      if (!repaired.alignment) {
        setNotice(repaired.issue)
        return
      }
      setAlignment(repaired.alignment)
      setOffset([0, 0])
      setValidation(null)
      setStep(4)
      setNotice("Grid repaired · validate before use")
    } else if ((capture === "check" || capture === "recenter") && calibration) {
      const checkSamples =
        capture === "recenter" ? collected : (attempts ?? collected)
      const readings = checkSamples.map((sample) => ({
        timestamp: sample.observation.timestamp,
        targetId: sample.targetId,
        target: sample.target,
        point: applyGazeOffset(
          alignGazePoint(
            predictRemoteGaze(calibration, sample.observation),
            alignment
          ),
          offset
        ),
        reason: sample.observation.reason,
      }))
      if (capture === "recenter") {
        if (
          collected.some(
            ({ observation }) => !poseSupported(calibration, observation.pose)
          )
        ) {
          setNotice(
            "Return to the calibrated head range and try recentering again."
          )
          setShowGaze(true)
          return
        }
        const result = evaluateCenterRecenter(readings, dimensions, offset)
        if (result.status === "adjusted" || result.status === "aligned") {
          const neutral = webcamHeadCenter(collected)
          if (!neutral) {
            setNotice("Hold your head still and look at the center dot again.")
            setShowGaze(true)
            return
          }
          const after = result.status === "adjusted" ? result.offset : offset
          setLastRecenter({
            model: calibration,
            before: offset,
            after,
            previousNeutral: neutralHead,
            neutral,
          })
          if (result.status === "adjusted") {
            setOffset(after)
          }
        }
        setNotice(
          {
            adjusted: "Head and gaze recentered. Tracking resumed.",
            aligned: "Gaze is centered. Head orientation recentered.",
            unstable: "Hold your gaze steady on the center dot and try again.",
            "too-far": "The center shift is large. Run the three-dot check.",
          }[result.status]
        )
        setShowGaze(true)
        return
      }
      const checked = evaluateReturnCheck(readings, dimensions)
      if (
        !checked.offset ||
        checked.metrics.rmsPixels === null ||
        checked.metrics.meanPixels === null ||
        checked.metrics.p95Pixels === null ||
        checked.metrics.jitterPixels === null
      ) {
        setValidation(
          evaluateRemoteValidation(
            calibration,
            attempts ?? collected,
            dimensions.width,
            dimensions.height,
            offset,
            alignment
          )
        )
        setValidationOffset([...offset])
        setValidationRequirements({ targetCount: 3, minimumSamples: 4 })
        setValidationSamples(attempts ?? collected)
        setStep(5)
        setNotice(checked.issue)
        return
      }
      const correctedOffset: Point = [
        offset[0] + checked.offset[0],
        offset[1] + checked.offset[1],
      ]
      if (correctedOffset.some((value) => Math.abs(value) > 1)) {
        setValidation(null)
        setNotice("Correction is outside the supported range. Recalibrate.")
        return
      }
      setValidationRequirements({ targetCount: 3, minimumSamples: 4 })
      if (checked.corrected) {
        setOffset(correctedOffset)
      }
      setValidationOffset(correctedOffset)
      setValidation({
        ...checked.metrics,
        rmsPixels: checked.metrics.rmsPixels,
        meanPixels: checked.metrics.meanPixels,
        p95Pixels: checked.metrics.p95Pixels,
        jitterPixels: checked.metrics.jitterPixels,
      })
      setValidationSamples(collected)
      setStep(5)
      setNotice(
        checked.corrected
          ? "Offset corrected · check complete"
          : "Check complete"
      )
    } else if (calibration) {
      const result = evaluateRemoteValidation(
        calibration,
        attempts ?? collected,
        dimensions.width,
        dimensions.height,
        offset,
        alignment
      )
      setValidationRequirements({ targetCount: 5, minimumSamples: 18 })
      setValidationOffset([...offset])
      setValidation(result)
      setValidationSamples(attempts ?? collected)
      setStep(5)
      setNotice(
        result
          ? ""
          : "Check incomplete · no usable gaze readings. Your calibration is kept."
      )
    }
  }
  function finishAdaptiveCalibration(result: AdaptiveCalibrationResult): void {
    setCapture(null)
    if (captureStart.presenceEpoch !== presenceEpoch) {
      stopRecording("tracking-interrupted")
      setNotice(
        "Tracking was interrupted during setup. Repeat calibration with one person in view."
      )
      return
    }
    setHeadSamples(result.headSamples)
    // A head-only retry can keep the spatial map that used an earlier
    // refinement. Keep that map's training evidence with its export.
    if (
      capture !== "head" ||
      result.refinement?.accepted ||
      !refinement?.accepted
    ) {
      setRefinement(result.refinement)
    }
    setSphereDiagnostic(result.sphereDiagnostic)
    if (
      capture === "head" &&
      !result.headCorrectionUpdated &&
      !result.refinement?.accepted
    ) {
      setNotice(
        "This head hold did not improve the mapping. Existing calibration kept."
      )
      return
    }
    const validateNext = !fiveDotSetup || recording.status === "recording"
    setShowGaze(!validateNext)
    setCalibration(result.model)
    if (capture === "head" && !result.refinement?.accepted) {
      setOffset(offset, result.model)
      setAlignment(alignment, result.model)
    }
    setSamples(result.samples)
    setValidationSamples([])
    setViewport(result.viewport)
    setValidationOffset([0, 0])
    setValidationPresenceEpoch(captureStart.presenceEpoch)
    setValidation(result.validation)
    setValidationRequirements({ targetCount: 5, minimumSamples: 18 })
    setStep(5)
    if (validateNext) {
      setCapture("validate")
    }
    setNotice("")
    if (
      mode === "ir" &&
      result.sphereDiagnostic &&
      result.sphereDiagnostic.status !== "accepted"
    ) {
      setNotice(
        "3D calibration could not be validated. Tracking is using the 2D calibration."
      )
    }
  }

  function resultData() {
    const compensationActive = hasRemoteHeadCompensation(activeCalibration)
    let compensationKind = "none"
    if (compensationActive) {
      compensationKind = activeCalibration?.motionFit
        ? "joint-motion"
        : "residual"
    }
    if (activeCalibration?.headCorrection?.screenGradient) {
      compensationKind = activeCalibration.motionFit
        ? "joint-motion-with-screen-residual"
        : "screen-dependent-residual"
    }
    if (activeCalibration?.sphereModel) {
      compensationKind = "rigid-spheres"
    }
    if (activeCalibration?.motionFit?.movingReadout) {
      compensationKind = "pose-dependent-webcam-readout"
    }
    if (activeCalibration?.webcamGeometry) {
      compensationKind = "automatic-webcam-geometry"
    }
    if (activeCalibration?.webcamDirection) {
      compensationKind = "automatic-webcam-direction"
    }
    return {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      mode,
      method: observation?.method,
      viewport,
      ...(mobile && { phoneRotation }),
      camera: { width: observation?.width, height: observation?.height },
      calibration,
      validation,
      ...(fiveDotSetup && {
        headMovementCheck: movementReport,
        webcamPlacement: placement,
      }),
      samples,
      headSamples,
      refinement,
      refinementScoreCoordinates:
        "Calibration hold cross-validation in screen pixels divided by viewport diagonal. Refinement samples are training evidence, separate from validationSamples.",
      sphereDiagnostic,
      validationSamples,
      gazeOffset: offset,
      ...(fiveDotSetup && { webcamHeadCenter: neutralHead }),
      sessionAlignment: alignment,
      validationOffset,
      previousTrackingSession,
      accuracyVerified,
      screenPosition: point,
      liveTrace: liveTrace.read(),
      liveTraceCoordinates:
        "Mapped model output and aligned/offset screen coordinates before display smoothing; last 20 seconds, at most 10 readings per second. No video frames are retained.",
      trackingVectors: observation?.vectors ?? null,
      trackingVectorTimestamp: observation?.timestamp ?? null,
      headCorrectionComparison: {
        before: beforeHeadCorrection,
        after: mappedPoint,
        active: compensationActive,
        kind: compensationKind,
      },
      coordinates: calibration?.sphereModel
        ? "Normalized screen position from calibrated head-local eye spheres and a shared fixation in virtual camera coordinates. Physical dimensions and angular accuracy have not been measured."
        : "Normalized screen position; no physical 3D gaze ray or angular accuracy is inferred.",
      headTracking:
        calibration?.poseKind === "eye-reference"
          ? "Corneal-reference translation and apparent scale; rotation is unavailable."
          : "Face rotation, normalized image position, and apparent scale; included per sample.",
    }
  }
  function exportResults() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(resultData(), null, 2)], {
        type: "application/json",
      })
    )
    const link = document.createElement("a")
    link.href = url
    link.download = `gazecore-remote-${mode}-result.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  function partialRecordingResults() {
    // Until the new model is fitted, page state still contains the previous
    // calibration. Do not attribute those results to this recording.
    return capture === "validate" ? resultData() : undefined
  }
  function startCalibration() {
    if (recordCalibration) {
      const video = videoRef.current
      if (!video) {
        setNotice("Camera preview is not ready for recording.")
        return
      }
      const stream = video.srcObject as MediaStream | null
      const settings = stream?.getVideoTracks?.()[0]?.getSettings?.()
      if (
        !recording.start(video, {
          mode,
          protocolVersion: 1,
          ...(mobile && { phoneRotation }),
          headMovementEnabled: includeHeadMovement,
          ...(fiveDotSetup && { webcamPlacement: placement }),
          roi,
          threshold,
          irRollCompensation,
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio,
          },
          camera: {
            width: video.videoWidth,
            height: video.videoHeight,
            frameRate: settings?.frameRate,
            facingMode: settings?.facingMode,
          },
          userAgent: navigator.userAgent,
        })
      ) {
        return
      }
      setRecordCalibration(false)
    }
    setCapture("calibrate")
    setShowGaze(false)
  }
  function pointerPosition(event: React.PointerEvent<HTMLDivElement>): Point {
    const box = event.currentTarget.getBoundingClientRect()
    return [
      Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      Math.max(0, Math.min(1, (event.clientY - box.top) / box.height)),
    ]
  }
  const assessment = assessValidation(
    validation,
    viewport,
    validationRequirements.targetCount,
    validationRequirements.minimumSamples
  )
  const accuracyVerified =
    assessment.status === "checked" &&
    !adjustedSinceValidation &&
    !previousTrackingSession &&
    supported &&
    withinCheckedPose
  // Finalize after the validation result has committed. Adaptive calibration
  // switches straight into validation, so both stages stay in the same video.
  useEffect(() => {
    if (!capture && recording.status === "recording") {
      stopRecording("completed", resultData())
    }
  })
  let startLabel = ready ? "Restart camera" : "Start camera"
  if (tracker.status === "loading") {
    startLabel = "Starting camera"
  }
  let StartIcon = ready ? RefreshCcw : Play
  if (tracker.status === "loading") {
    StartIcon = LoaderCircle
  }
  const signalLabel =
    observationStatus(observation?.reason) ??
    (replaying ? "Waiting for a video frame" : "Waiting for camera")
  const pausedGazeLabel = fiveDotSetup
    ? (observationStatus(observation?.reason) ??
      "Waiting for fresh eye tracking")
    : "Paused"
  const referenceTracking =
    mode === "ir" &&
    (observation?.pose?.kind === "eye-reference" ||
      observation?.method === "IR pupil / corneal reflection" ||
      roi.width < 1 ||
      roi.height < 1)
  let DiscoveryIcon = LockKeyhole
  if (tracker.cameraAccess === "granted") {
    DiscoveryIcon = RefreshCcw
  }
  if (tracker.cameraAccess === "requesting") {
    DiscoveryIcon = LoaderCircle
  }
  let headLabel = replaying ? "Recorded head tracking" : "Live head tracking"
  if (referenceTracking) {
    headLabel = "Eye reference tracking"
  }
  const previousStepLabel =
    step === 1 ? "Back to camera choices" : "Previous step"
  const adaptiveCapture = capture === "calibrate" || capture === "head"
  let headCalibration: AdaptiveHeadCalibration | undefined
  if (capture === "head" && calibration) {
    headCalibration = { model: calibration, samples, viewport }
  }
  return (
    <main className={`eye-app ${EyeAppStyles} remote-app ${RemoteAppStyles}`}>
      <header className={`eye-header ${EyeHeaderStyles}`}>
        <TrackingBrand version="REMOTE" />
        <div className={`remote-header-tools ${RemoteHeaderToolsStyles}`}>
          <Hint label="On-device processing">
            <ShieldCheck size={18} />
          </Hint>
          <SetupHelp preparation={selected?.preparation} />
        </div>
      </header>
      <div className={`remote-content ${RemoteContentStyles}`}>
        <div className={`remote-title ${RemoteTitleStyles}`}>
          <div className={`remote-page-heading ${RemotePageHeadingStyles}`}>
            {step === 0 ? (
              <Link
                className={`remote-icon-button ${RemoteIconButtonStyles}`}
                href="/dashboard"
                aria-label="Dashboard"
              >
                <ArrowLeft size={18} />
                <span
                  className={`remote-tooltip ${RemoteTooltipStyles}`}
                  aria-hidden="true"
                >
                  Dashboard
                </span>
              </Link>
            ) : (
              <IconButton
                label={previousStepLabel}
                icon={ArrowLeft}
                onClick={goToPreviousStep}
              />
            )}
            <h1>Remote eye tracking</h1>
          </div>
          <RemoteSetupProgress
            step={step}
            replaying={replaying}
            allowedSteps={allowedSteps}
            onStepChange={goToStep}
          />
        </div>
        {step === 0 && (
          <>
            <RemoteModePicker onChoose={choose} />
            <HeatmapHistory
              kind="remote"
              log={null}
              background={null}
              ready={false}
              fallbackWidth={screenGeometry.width || 640}
              fallbackHeight={screenGeometry.height || 480}
            />
          </>
        )}
        {step > 0 && selected && (
          <div className={`remote-setup-heading ${RemoteSetupHeadingStyles}`}>
            <span>
              <selected.icon size={18} />
              {selected.short}
            </span>
            <div className={`remote-actions ${RemoteActionsStyles}`}>
              <LocalVideoButton onSelect={inspectVideo} />
              {replaying && (
                <IconButton label="Stop video" icon={Square} onClick={stop} />
              )}
              <IconButton
                label="Change setup"
                icon={SwitchCamera}
                onClick={returnToCameraChoices}
              />
            </div>
          </div>
        )}
        {(recording.status !== "idle" ||
          recording.error ||
          recording.message) && (
          <section
            aria-label="Calibration recording"
            className="my-4 rounded-md border border-[var(--line)] bg-[var(--card)] p-4 text-sm"
          >
            <p role="status" className="mb-2">
              {recording.status === "recording" &&
                `Recording calibration · ${Math.floor(recording.elapsedMs / 1000)}s · ${recording.frameCount} frames`}
              {recording.status === "finalizing" &&
                "Finishing calibration recording…"}
              {recording.status === "ready" &&
                `Calibration capture ready · ${(recording.byteSize / 1024 / 1024).toFixed(1)} MB`}
              {recording.status === "idle" && recording.message}
            </p>
            {recording.error && (
              <p role="alert" className={`remote-alert ${RemoteAlertStyles}`}>
                {recording.error}
              </p>
            )}
            {recording.status === "ready" && (
              <>
                <p className={`remote-muted ${RemoteMutedStyles}`}>
                  One ZIP with video, target timestamps, tracking readings and
                  results. Download before closing or reloading this tab.
                  Nothing is uploaded.
                </p>
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <button
                    type="button"
                    className={`primary ${EyeButtonStyles}`}
                    disabled={recording.downloading}
                    onClick={() => void recording.download()}
                  >
                    <Download size={16} aria-hidden="true" />
                    {recording.downloading
                      ? "Preparing ZIP…"
                      : "Download & clear"}
                  </button>
                  <button
                    type="button"
                    className={EyeButtonStyles}
                    disabled={recording.downloading}
                    onClick={recording.discard}
                  >
                    Discard
                  </button>
                </div>
              </>
            )}
          </section>
        )}
        <div
          className={`remote-workspace ${RemoteWorkspaceStyles}`}
          hidden={step === 0}
        >
          <section
            className={`remote-camera-panel ${RemoteCameraPanelStyles}`}
            aria-label="Camera preview"
          >
            <div className={`remote-panel-title ${RemotePanelTitleStyles}`}>
              <Hint
                label={
                  replaying
                    ? `Local video: ${tracker.sourceName}`
                    : "Camera preview"
                }
              >
                {replaying ? <FileVideo size={16} /> : <Camera size={16} />}
              </Hint>
              <div className="flex items-center gap-3">
                <IconButton
                  label={
                    showVectors
                      ? "Hide tracking vectors"
                      : "Show tracking vectors"
                  }
                  icon={Axis3D}
                  className="[&.remote-icon-button_.remote-tooltip]:right-0 [&.remote-icon-button_.remote-tooltip]:[left:auto]"
                  aria-pressed={showVectors}
                  onClick={() => setShowVectors((visible) => !visible)}
                />
                <RemotePerformanceReadout
                  fps={tracker.fps}
                  ready={ready}
                  status={tracker.status}
                  observation={observation}
                />
              </div>
            </div>
            <RemoteCameraPreview
              observation={observation}
              calibration={activeCalibration}
              sphereDiagnostic={sphereDiagnostic}
              showVectors={showVectors}
              mode={mode}
              roi={roi}
              replaying={replaying}
              selecting={selecting}
              status={tracker.status}
              videoRef={videoRef}
              onPointerDown={(event) => {
                if (!selecting) {
                  return
                }
                event.currentTarget.setPointerCapture(event.pointerId)
                setDragStart(pointerPosition(event))
              }}
              onPointerUp={(event) => {
                if (!selecting || !dragStart) {
                  return
                }
                const end = pointerPosition(event)
                const next = {
                  x: Math.min(end[0], dragStart[0]),
                  y: Math.min(end[1], dragStart[1]),
                  width: Math.abs(end[0] - dragStart[0]),
                  height: Math.abs(end[1] - dragStart[1]),
                }
                if (next.width > 0.03 && next.height > 0.03) {
                  setRoi(next)
                  clearCalibration()
                  setNotice("Eye region changed. Calibrate again.")
                }
                setDragStart(null)
                setSelecting(false)
              }}
            />
            <div
              className={`remote-preview-footer ${RemotePreviewFooterStyles}`}
            >
              <Hint label={valid ? "Eye signal available" : signalLabel}>
                <Eye
                  size={15}
                  className={
                    valid
                      ? `remote-good ${RemoteGoodStyles}`
                      : `remote-muted ${RemoteMutedStyles}`
                  }
                />
                <span>{valid ? "Ready" : "No signal"}</span>
              </Hint>
              <span>
                {observation
                  ? `${observation.width} × ${observation.height}`
                  : ""}
              </span>
            </div>
            {faceClipped && step <= 3 && (
              <p role="status" className="px-3 py-2 text-sm">
                {WEBCAM_FRAMING_HINT}
              </p>
            )}
            <div className={`remote-head-panel ${RemoteHeadPanelStyles}`}>
              <Hint label={headLabel}>
                <Move3D size={18} />
              </Hint>
              <HeadReadout
                pose={observation?.pose ?? null}
                reference={referenceTracking}
                neutral={neutralHead}
              />
            </div>
            {showVectors && (
              <RemoteVectorReadout
                vectors={observation?.vectors ?? null}
                beforeHeadCorrection={beforeHeadCorrection}
                afterHeadCorrection={mappedPoint}
                headCorrectionActive={hasRemoteHeadCompensation(
                  activeCalibration
                )}
                jointMotion={Boolean(activeCalibration?.motionFit)}
                rigidSpheres={Boolean(activeCalibration?.sphereModel)}
                automaticWebcam={Boolean(
                  activeCalibration?.webcamGeometry ||
                  activeCalibration?.webcamDirection
                )}
              />
            )}
          </section>
          <section className={`remote-controls ${RemoteControlsStyles}`}>
            {fiveDotSetup &&
              !replaying &&
              observation?.webcamDirectionError && (
                <details className={RemoteDetailsStyles}>
                  <summary>Gaze-direction model unavailable</summary>
                  <p>
                    Tracking is using appearance and available eye landmarks.
                    Stop and start the camera to retry the model.
                  </p>
                  <p>{observation.webcamDirectionError}</p>
                </details>
              )}
            {tracker.error && (
              <div
                className={`remote-alert ${RemoteAlertStyles} error`}
                role="alert"
              >
                {tracker.error}
              </div>
            )}
            {notice && (
              <div
                className={`remote-alert ${RemoteAlertStyles}`}
                role="status"
              >
                {notice}
              </div>
            )}
            {step === 1 && (
              <>
                <h2>Camera</h2>
                <p>
                  {tracker.cameraAccess === "granted"
                    ? "Select a camera."
                    : "Allow access to choose a camera."}
                </p>
                <label className={`remote-field ${RemoteFieldStyles}`}>
                  <span
                    className={`remote-field-label ${RemoteFieldLabelStyles}`}
                  >
                    <Camera size={14} />
                    Camera
                  </span>
                  <select
                    aria-label="Camera"
                    disabled={
                      tracker.cameraAccess === "requesting" ||
                      tracker.status === "loading"
                    }
                    value={deviceId}
                    onChange={(event) => {
                      setDeviceId(event.target.value)
                      setAdvanceAfterStart(false)
                      stopTracker()
                      clearCalibration()
                    }}
                  >
                    <option value="">
                      Default {mode === "mobile" ? "front camera" : "camera"}
                    </option>
                    <SavedCameraOption
                      deviceId={deviceId}
                      devices={tracker.devices}
                    />
                    {tracker.devices.map((device, i) => (
                      <option
                        key={device.deviceId || i}
                        value={device.deviceId}
                        disabled={!device.deviceId}
                      >
                        {device.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
                {cameraResolution}
                {tracker.cameraAccess === "requesting" && (
                  <p className={`remote-muted ${RemoteMutedStyles}`}>
                    Allow camera access in your browser.
                  </p>
                )}
                {tracker.cameraError && (
                  <div
                    className={`remote-alert ${RemoteAlertStyles} error`}
                    role="alert"
                  >
                    {tracker.cameraError}
                  </div>
                )}
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <IconButton
                    label={
                      tracker.cameraAccess === "granted"
                        ? "Refresh cameras"
                        : "Discover cameras"
                    }
                    icon={DiscoveryIcon}
                    disabled={
                      tracker.cameraAccess === "requesting" ||
                      tracker.status === "loading"
                    }
                    onClick={() => {
                      void (tracker.cameraAccess === "granted"
                        ? refreshDevices()
                        : requestCameraAccess())
                    }}
                  />
                  {tracker.cameraAccess === "requesting" && (
                    <IconButton
                      label="Cancel camera access"
                      icon={X}
                      onClick={stop}
                    />
                  )}
                  <IconButton
                    label={startLabel}
                    icon={StartIcon}
                    primary={!ready}
                    disabled={
                      tracker.status === "loading" ||
                      tracker.cameraAccess === "requesting"
                    }
                    onClick={start}
                  />
                  {(ready || tracker.status === "loading") && (
                    <IconButton
                      label="Stop camera"
                      icon={Square}
                      onClick={stop}
                    />
                  )}
                  <IconButton
                    label={
                      calibration ? "Resume results" : "Continue to calibration"
                    }
                    icon={ArrowRight}
                    primary={ready}
                    disabled={!ready}
                    onClick={() => {
                      if (calibration) {
                        setStep(5)
                        return
                      }
                      setStep(3)
                    }}
                  />
                </div>
              </>
            )}
            {step === 3 && (mode === "ir" || replaying) && (
              <>
                {replaying && <h2>Recording</h2>}
                {replaying && (
                  <p>
                    Inspect pupils and head pose. Use the video controls to
                    play, pause, or seek.
                  </p>
                )}
                {mode === "ir" && (
                  <div className="remote-ir-controls">
                    <div className={`remote-actions ${RemoteActionsStyles}`}>
                      <IconButton
                        label={
                          selecting
                            ? "Cancel region selection"
                            : "Select close-up eye region"
                        }
                        icon={Focus}
                        aria-pressed={selecting}
                        onClick={() => setSelecting((value) => !value)}
                      />
                      <IconButton
                        label="Automatic eye regions"
                        icon={RefreshCcw}
                        onClick={() => {
                          setRoi(FULL_ROI)
                          clearCalibration()
                        }}
                      />
                    </div>
                    {selecting && (
                      <p className={`remote-muted ${RemoteMutedStyles}`}>
                        Drag around one eye.
                      </p>
                    )}
                    <label
                      className={`remote-checkbox ${RemoteCheckboxStyles}`}
                    >
                      <input
                        type="checkbox"
                        aria-label="Automatic threshold"
                        checked={threshold === 0}
                        onChange={(event) => {
                          setThreshold(event.target.checked ? 0 : 80)
                          clearCalibration()
                        }}
                      />
                      <Sparkles size={16} />
                      <span>Auto threshold</span>
                    </label>
                    {threshold !== 0 && (
                      <label className={`remote-field ${RemoteFieldStyles}`}>
                        <span
                          className={`remote-field-label ${RemoteFieldLabelStyles}`}
                        >
                          <SlidersHorizontal size={14} />
                          Threshold <span>{threshold}</span>
                        </span>
                        <input
                          aria-label="Pupil threshold"
                          type="range"
                          min="1"
                          max="255"
                          value={threshold}
                          onChange={(event) => {
                            setThreshold(Number(event.target.value))
                            clearCalibration()
                          }}
                        />
                      </label>
                    )}
                  </div>
                )}
                {mode === "ir" && (
                  <label
                    className={`remote-checkbox ${RemoteCheckboxStyles}`}
                    title="Experimental camera-axis roll features. Requires new calibration; accuracy still needs device validation."
                  >
                    <input
                      type="checkbox"
                      checked={irRollCompensation}
                      aria-label="Trial IR roll compensation"
                      onChange={(event) => {
                        setIrRollCompensation(event.target.checked)
                        clearCalibration()
                      }}
                    />
                    <Move3D size={16} aria-hidden="true" />
                    <span>Trial roll</span>
                  </label>
                )}
                <div className={`remote-check ${RemoteCheckStyles}`}>
                  <span
                    className={`status-light ${StatusLightStyles} ${valid ? "on" : ""}`}
                  />
                  {valid ? "Eyes detected" : signalLabel}
                </div>
                {replaying && (
                  <p className={`remote-muted ${RemoteMutedStyles}`}>
                    Recorded frames have no screen targets, so screen
                    calibration is unavailable.
                  </p>
                )}
              </>
            )}
            {step >= 3 && !replaying && (
              <CalibrationProfileControls
                controller={profiles}
                sceneLabels={false}
              />
            )}
            {step === 3 && !replaying && (
              <>
                <h2>Calibration</h2>
                <p>Follow the dot.</p>
                {cameraResolution}
                {fiveDotSetup && (
                  <>
                    <p>
                      {mobile
                        ? "Rest your phone in the orientation you’ll use. Choose the edge with the selfie camera."
                        : "Keep the lens centered above or below the display you are looking at. Keep both eyes visible as you turn."}
                    </p>
                    <label className={RemoteFieldStyles}>
                      <span className={RemoteFieldLabelStyles}>
                        {positionLabel}
                      </span>
                      <select
                        aria-label={positionLabel}
                        value={placement.position}
                        onChange={(event) => {
                          setPlacement({
                            ...placement,
                            position: event.target
                              .value as WebcamPlacement["position"],
                          })
                          clearCalibration()
                        }}
                      >
                        {Object.entries(positions).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={RemoteFieldStyles}>
                      <span className={RemoteFieldLabelStyles}>
                        {tiltLabel}
                      </span>
                      <select
                        aria-label={tiltLabel}
                        value={placement.tilt}
                        onChange={(event) => {
                          setPlacement({
                            ...placement,
                            tilt: event.target.value as WebcamPlacement["tilt"],
                          })
                          clearCalibration()
                        }}
                      >
                        {Object.entries(WEBCAM_TILTS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className={RemoteMutedStyles}>
                      Saved calibrations match this camera position and tilt.
                    </p>
                  </>
                )}
                {calibration && (
                  <IconButton
                    label="Preview current calibration"
                    icon={Eye}
                    onClick={() => setStep(5)}
                  />
                )}
                {!fiveDotSetup && (
                  <label
                    className={`remote-checkbox ${RemoteCheckboxStyles}`}
                    title="After 9 dots, five fixed-target holds learn head-motion error while you keep looking at each dot."
                  >
                    <input
                      type="checkbox"
                      aria-label="Include head movement"
                      checked={headMovementEnabled}
                      onChange={(event) =>
                        setHeadMovementEnabled(event.target.checked)
                      }
                    />
                    <Move3D size={18} />
                    <span>Head compensation</span>
                  </label>
                )}
                <label className={`remote-checkbox ${RemoteCheckboxStyles}`}>
                  <input
                    type="checkbox"
                    aria-label="Record calibration for download"
                    checked={recordCalibration}
                    disabled={
                      recording.status !== "idle" || recording.downloading
                    }
                    onChange={(event) =>
                      setRecordCalibration(event.target.checked)
                    }
                  />
                  <FileVideo size={18} aria-hidden="true" />
                  <span>Record calibration for download</span>
                </label>
                <p className={`remote-muted ${RemoteMutedStyles}`}>
                  Camera video, target labels and results in one ZIP. Temporary
                  in this tab until downloaded or discarded. Includes the
                  validation test.
                </p>
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <Hint
                    label={
                      fiveDotSetup
                        ? "Five setup dots"
                        : "Nine setup dots at the center, corners and edges"
                    }
                  >
                    <Crosshair size={16} />
                    <span>{fiveDotSetup ? 5 : 9}</span>
                  </Hint>
                  <IconButton
                    label="Start calibration"
                    icon={Play}
                    primary
                    disabled={
                      !calibrationSignalReady ||
                      (recordCalibration && recording.status !== "idle")
                    }
                    onClick={startCalibration}
                  />
                </div>
              </>
            )}
            {step === 4 && (
              <>
                <h2>Validation</h2>
                <IconButton
                  label="Quick check · 3 comfortable dots"
                  icon={Crosshair}
                  disabled={!valid || !activeCalibration}
                  onClick={() => setCapture("check")}
                />
                <IconButton
                  label="Trial grid repair · 5 inset dots over this calibration"
                  icon={RefreshCcw}
                  disabled={!valid || !activeCalibration || !profileContext}
                  onClick={() => setCapture("repair")}
                />
                <p>Follow 5 new targets.</p>
                {calibration && (
                  <div className={`remote-summary ${RemoteSummaryStyles}`}>
                    <Hint
                      label={`${calibration.sampleCount} synchronized samples`}
                    >
                      <Layers3 size={16} />
                      <span>{calibration.sampleCount}</span>
                    </Hint>
                    <Hint label={`${calibration.targetCount} screen locations`}>
                      <Crosshair size={16} />
                      <span>{calibration.targetCount}</span>
                    </Hint>
                  </div>
                )}
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <IconButton
                    label="Validate gaze"
                    icon={Play}
                    primary
                    disabled={!valid || !activeCalibration}
                    onClick={() => setCapture("validate")}
                  />
                  <IconButton
                    label="Use unverified preview"
                    icon={Eye}
                    disabled={!activeCalibration}
                    onClick={() => setStep(5)}
                  />
                  <IconButton
                    label="Repeat calibration"
                    icon={RefreshCcw}
                    onClick={() => {
                      setStep(3)
                    }}
                  />
                </div>
              </>
            )}
            {step === 5 && calibration && (
              <>
                <RemoteValidationSummary
                  validation={validation}
                  adjustedSinceValidation={adjustedSinceValidation}
                  previousTrackingSession={previousTrackingSession}
                  outsideCheckedPose={!withinCheckedPose}
                  assessment={assessment}
                />
                {activeCalibration &&
                  (fiveDotSetup || headSamples.length > 0) &&
                  !hasRemoteHeadCompensation(activeCalibration) && (
                    <p className={`remote-muted ${RemoteMutedStyles}`}>
                      {fiveDotSetup
                        ? "Automatic head compensation is off. The five setup dots did not produce a reliable head correction."
                        : "Head compensation was not learned. Use Learn head correction if gaze shifts when you move."}
                    </p>
                  )}
                {!supported && (
                  <div
                    className={`remote-alert ${RemoteAlertStyles}`}
                    role="status"
                  >
                    Outside the supported head range · accuracy may be lower.
                  </div>
                )}
                <GazeOffsetControls
                  onCorrect={() => {
                    setShowGaze(true)
                    setCorrectionRequest((value) => value + 1)
                  }}
                  offset={offset}
                  width={viewport.width}
                  height={viewport.height}
                  onChange={setOffset}
                />
                <div className={`remote-live-status ${RemoteLiveStatusStyles}`}>
                  <span
                    className={`status-light ${StatusLightStyles} ${point ? "on" : ""}`}
                  />
                  {point
                    ? `${(point[0] * 100).toFixed(1)}%, ${(point[1] * 100).toFixed(1)}%`
                    : pausedGazeLabel}
                </div>
                {fiveDotSetup && (
                  <div
                    className={`remote-actions flex-wrap ${RemoteActionsStyles}`}
                  >
                    <button
                      type="button"
                      className={`eye-button ${EyeButtonStyles}`}
                      disabled={!point || !valid}
                      onClick={() => setCapture("recenter")}
                    >
                      <Crosshair size={16} aria-hidden="true" />
                      Recenter with one dot
                    </button>
                    <button
                      type="button"
                      className={`eye-button ${EyeButtonStyles}`}
                      disabled={!point || !valid}
                      onClick={() => setCapture("check")}
                    >
                      Three-dot check
                    </button>
                    {lastRecenter?.model === calibration &&
                      lastRecenter.before &&
                      lastRecenter.after === offset && (
                        <button
                          type="button"
                          className={`eye-button ${EyeButtonStyles}`}
                          onClick={() => {
                            if (!lastRecenter.before) {
                              return
                            }
                            setOffset(lastRecenter.before)
                            setLastRecenter({
                              ...lastRecenter,
                              neutral: lastRecenter.previousNeutral,
                              previousNeutral: null,
                              before: null,
                              after: lastRecenter.before,
                            })
                            setNotice(
                              "Previous head and gaze centers restored."
                            )
                          }}
                        >
                          Undo recenter
                        </button>
                      )}
                  </div>
                )}
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <IconButton
                    label={showGaze ? "Hide gaze dot" : "Show live gaze"}
                    icon={showGaze ? EyeOff : Eye}
                    primary
                    aria-pressed={showGaze}
                    onClick={() => setShowGaze((value) => !value)}
                  />
                  <IconButton
                    label="Validate adjustment"
                    icon={Crosshair}
                    disabled={!valid}
                    onClick={() => setCapture("validate")}
                  />
                  <IconButton
                    label="Trial grid repair · 5 inset dots over this calibration"
                    icon={RefreshCcw}
                    disabled={!valid || !profileContext}
                    onClick={() => setCapture("repair")}
                  />
                  <IconButton
                    label="Export results"
                    icon={Download}
                    onClick={exportResults}
                  />
                  {!fiveDotSetup && (
                    <IconButton
                      label="Learn head correction"
                      icon={Move3D}
                      disabled={!calibrationSignalReady}
                      onClick={() => setCapture("head")}
                    />
                  )}
                </div>
                {fiveDotSetup && (
                  <HeadMovementCheckControls
                    axis={movementAxis}
                    changeAxis={setMovementAxis}
                    start={() => setCapture("movement-check")}
                    disabled={!point || !valid}
                    result={movementReport}
                  />
                )}
                {calibration && (
                  <CalibratedHeadRange calibration={calibration} />
                )}
              </>
            )}
            <div hidden={step !== 5}>
              <ScreenRecordingControls
                name="remote-eye-tracking"
                historyKind="remote"
                point={point}
                timestamp={observation?.timestamp}
                usable={valid && supported && !!point}
                invalidReason={remoteRecordingReason(
                  observation?.reason,
                  valid,
                  point,
                  supported
                )}
                confidence={observation?.quality ?? 0}
                enabled={
                  step === 5 &&
                  ready &&
                  !!activeCalibration &&
                  !capture &&
                  !replaying &&
                  recording.status !== "recording" &&
                  recording.status !== "finalizing"
                }
                width={viewport.width || screenGeometry.width}
                height={viewport.height || screenGeometry.height}
                calibration={activeCalibration}
                alignment={alignment}
                offset={offset}
                getSource={() => videoRef.current}
              />
            </div>
            {step > 1 && (
              <div
                className={`remote-bottom-actions ${RemoteBottomActionsStyles}`}
              >
                <IconButton
                  label="Previous step"
                  icon={ArrowLeft}
                  onClick={goToPreviousStep}
                />
                <IconButton label="Stop camera" icon={Square} onClick={stop} />
              </div>
            )}
          </section>
        </div>
      </div>
      {capture && recording.status === "recording" && (
        <div
          role="status"
          className="pointer-events-none fixed bottom-2 left-1/2 z-[110] -translate-x-1/2 rounded bg-black/80 px-3 py-1 text-xs text-white"
        >
          Recording calibration · {Math.floor(recording.elapsedMs / 1000)}s
        </div>
      )}
      {adaptiveCapture && ready && !replaying && mode && (
        <AdaptiveCalibrationOverlay
          key={`${capture}:${mode}:${tracker.cameraDeviceId ?? deviceId}`}
          mode={mode}
          latest={latest}
          headMovement={includeHeadMovement}
          quickWebcam={fiveDotSetup}
          faceClipped={faceClipped}
          headCalibration={headCalibration}
          onTargetEvent={
            recording.status === "recording" ? recording.target : undefined
          }
          onComplete={finishAdaptiveCalibration}
          onCancel={() => {
            stopRecording("canceled", partialRecordingResults())
            setCapture(null)
            setNotice("Capture canceled. Your previous calibration is kept.")
          }}
        />
      )}
      {capture && !adaptiveCapture && ready && !replaying && (
        <RemoteCalibrationOverlay
          key={capture}
          latest={latest}
          captureViewport={viewport}
          movementAxis={capture === "movement-check" ? movementAxis : undefined}
          welcomeTitle={
            capture === "movement-check"
              ? HEAD_CHECK_MOVEMENTS[movementAxis].label + " check"
              : undefined
          }
          welcomeInstruction={
            capture === "movement-check"
              ? "Look at each of five dots. Start facing forward, follow the movement cue, then hold still until the dot changes."
              : undefined
          }
          startButtonLabel={
            capture === "movement-check" ? "Start movement check" : undefined
          }
          targets={CHECK_TARGETS[capture]}
          autoStart={capture === "recenter"}
          collectionOptions={capture === "recenter" ? RECENTER_HOLD : undefined}
          stageLabel={capture === "recenter" ? "Recenter" : undefined}
          stageInstruction={
            capture === "recenter"
              ? "Settle into your usual head position and look at the center dot until it disappears."
              : undefined
          }
          repairTargets={
            capture === "repair" ? PERSONAL_RESIDUAL_TARGETS : undefined
          }
          comfortableHold={capture === "check" || capture === "repair"}
          calibration={activeCalibration}
          onTargetEvent={
            recording.status === "recording" ? recording.target : undefined
          }
          capturePhase={CAPTURE_PHASES[capture]}
          onComplete={finishCapture}
          onCancel={() => {
            stopRecording("canceled", partialRecordingResults())
            setCapture(null)
            setNotice("Capture canceled.")
          }}
        />
      )}
      {showGaze && !capture && (
        <GazeBubbleOverlay
          correction={
            activeCalibration
              ? { onChange: setOffset, request: correctionRequest }
              : undefined
          }
          stabilize={false}
          profile={fiveDotSetup ? "remote-webcam" : "remote-stable"}
          maxAgeMs={mode === "ir" ? GAZE_BUBBLE_MAX_AGE_MS : undefined}
          point={point}
          timestamp={observation?.timestamp ?? null}
          errorRadiusPx={
            adjustedSinceValidation || previousTrackingSession
              ? null
              : (validation?.p95Pixels ?? null)
          }
          verified={accuracyVerified}
          resetKey={activeCalibration}
          trackingEpoch={fiveDotSetup ? tracker.webcamTrackingEpoch : undefined}
          offset={offset}
          markerClassName="remote-live-dot"
        />
      )}
    </main>
  )
}
