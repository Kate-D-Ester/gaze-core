import {
  preview,
  usePreviewOutput,
  livePreviewLifetime,
} from "@/features/remote-eye-tracking/preview"
import { LocalData } from "@/features/remote-eye-tracking/local-data"
import { accountStorage } from "@/features/remote-eye-tracking/account-storage"
import {
  useServerPoint,
  serverPoint,
} from "@/features/remote-eye-tracking/use-server-point"
import { HeatmapHistory } from "@/features/gaze-recording/heatmap-history"
import { useRemoteTheme } from "@/features/tracking-ui/use-remote-theme"
import { TrialMenu } from "@/features/tracking-ui/trial-menu"
import { ScreenRecordingControls } from "@/features/gaze-recording/screen-recording-controls"
import { assessValidation } from "@/features/tracking-calibration/validation-assessment"
import { useScreenGeometry } from "@/features/tracking-calibration/use-screen-geometry"
import { useSessionAlignment } from "@/features/tracking-calibration/use-session-alignment"
import {
  RETURN_CHECK_TARGETS,
  RECENTER_TARGETS,
  RECENTER_HOLD,
  PERSONAL_RESIDUAL_TARGETS,
  allAreasProgress,
  AREA_REFINEMENT_HOLD,
  areaTargets,
  fitAllQuarters,
  assessAreaCorrection,
  DETAILED_CHECK_TARGETS,
  SCREEN_AREAS,
  evaluatePersonalResidual,
  evaluateCenterRecenter,
  recentCenterHold,
  recentAreaHold,
  retainResponsiveAreaCorrections,
  usableAreaHold,
  evaluateReturnCheck,
} from "@/features/tracking-calibration/session-alignment"
import type {
  AreaCorrections,
  AreaCheckComparison,
  AreaRefinementAttempt,
  CenterRecenterResult,
  CenterCheckIssue,
  RefinementScope,
  SessionAlignment,
} from "@/features/tracking-calibration/session-alignment.types"
import { CalibrationProfileControls } from "@/features/tracking-calibration/calibration-profile-controls"
import {
  rememberCalibration,
  RGB_VIEWPORT_TOLERANCE_PX,
  viewportMatches,
  viewportMismatchReason,
} from "@/features/tracking-calibration/calibration-profiles"
import { useSavedCalibration } from "@/features/tracking-calibration/use-calibration-profiles"
import { useCameraIdentity } from "@/features/tracking-calibration/use-camera-identity"
import type {
  CalibrationContext,
  CalibrationPayload,
  SavedValidation,
} from "@/features/tracking-calibration/calibration-profiles.types"
import { useBubbleSettings } from "@/features/gaze-bubble/bubble-settings"
import { GazeBubbleOverlay } from "@/features/gaze-bubble/gaze-bubble-overlay"
import type { GazeBubbleOverlaySnapshot } from "@/features/gaze-bubble/gaze-bubble-overlay.types"
import { hasRemoteHeadCompensation } from "@/features/remote-eye-tracking/joint-motion-calibration"
import {
  HEAD_CHECK_TARGETS,
  scoreFreeMotion,
  gazeShiftTargets,
  scoreGazeShifts,
  HEAD_CHECK_PHASES,
  webcamHeadCenter,
  HEAD_CHECK_MOVEMENTS,
} from "@/features/remote-eye-tracking/head-motion-calibration"
import type { HeadCheckAxis } from "@/features/remote-eye-tracking/head-motion-calibration.types"
import {
  CalibratedHeadRange,
  HeadMovementCheckControls,
} from "@/features/remote-eye-tracking/components/calibrated-head-range"
import {
  AccuracyMap,
  AreaAccuracy,
  centerCheckFeedback,
  RemoteValidationSummary,
} from "@/features/remote-eye-tracking/components/remote-validation-summary"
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
import { useCameraSourcePreferences } from "@/features/eye-tracking/use-camera-source-preferences"
import {
  isRgbMode,
  WEBCAM_TILTS,
  type WebcamPlacement,
} from "@/features/remote-eye-tracking/remote-eye-tracking.types"
import { useGazeAdjustment } from "@/features/eye-tracking/use-gaze-adjustment"
import {
  createRemotePoseSupport,
  evaluateCapturedPoints,
  suggestCheckOffset,
  projectViewport,
  poseSupported,
  withinWebcamTrackingRange,
  remoteScreenPoint,
  remoteTrackingPoint,
  remoteFeatureVersion,
  validObservation,
  webcamMotion,
} from "@/features/remote-eye-tracking/calibration"
import { RemoteCalibrationOverlay } from "@/features/remote-eye-tracking/calibration-overlay"
import type { TargetCollectorOptions } from "@/features/remote-eye-tracking/sample-collector.types"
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
  RemoteObservation,
  RemoteMode,
  ValidationResult,
} from "@/features/remote-eye-tracking/remote-eye-tracking.types"
import {
  usePhoneRotation,
  useRemoteTracker,
  desktopFrame,
  desktopProjection,
  useDesktopFrame,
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
  Moon,
  Sun,
} from "lucide-react"
import { serverCalibration } from "@/features/remote-eye-tracking/server-calibration"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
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
  RemoteLiveStatusStyles,
  RemoteMutedStyles,
  RemotePageHeadingStyles,
  RemotePanelTitleStyles,
  RemotePreviewFooterStyles,
  RemoteSummaryStyles,
  RemoteTitleStyles,
  RemoteWorkspaceStyles,
} from "../features/tracking-ui/remote-styles"
import type {
  AreaRefinementEvidence,
  CheckBiasAdjustment,
  FreeMotionBenchmark,
  ShiftReport,
  ShiftSummaryProps,
  MovementSummaryProps,
  RemoteCaptureKind,
  RemotePreviewDimensions,
  WebcamAccuracyReference,
  WebcamCenterIssue,
  WebcamRecenterAdjustment,
  WebcamMovementCheck,
  RemoteEyeTrackingPageProps,
} from "./remote-eye-tracking-page.types"
const FULL_ROI: Rect = { x: 0, y: 0, width: 1, height: 1 }
const CHECK_TARGETS: Partial<Record<RemoteCaptureKind, Point[]>> = {
  "movement-check": HEAD_CHECK_TARGETS,
  "free-motion": HEAD_CHECK_TARGETS,
  check: RETURN_CHECK_TARGETS,
  detailed: DETAILED_CHECK_TARGETS,
  recenter: RECENTER_TARGETS,
}
const CAPTURE_PHASES = {
  calibrate: "calibration",
  head: "head",
  validate: "validation",
  check: "check",
  repair: "repair",
  detailed: "validation",
  area: "repair",
  recenter: "recenter",
  "movement-check": "movement-check",
  "free-motion": "free-motion",
  "gaze-shifts": "gaze-shifts",
} as const
function checkInstructions(
  capture: RemoteCaptureKind,
  area: RefinementScope,
  axis: HeadCheckAxis,
  centerHoldOptions: TargetCollectorOptions,
  areaHoldOptions: TargetCollectorOptions
) {
  switch (capture) {
    case "area":
      if (area === "all") {
        return {
          targets: areaTargets(area),
          stageLabel: "All quarters",
          captureStageId: "all-quarters",
          targetProgressLabel: allAreasProgress,
          collectionOptions: areaHoldOptions,
          finalTargetOptions: centerHoldOptions,
          completeOnFinalHold: true,
          welcomeTitle: "Improve all quarters",
          welcomeInstruction:
            "Follow five dots in each quarter, then look at the center. We'll keep your previous center if the check is inconclusive.",
        }
      }
      return {
        targets: areaTargets(area),
        captureStageId: area,
        stageLabel: SCREEN_AREAS[area],
        collectionOptions: areaHoldOptions,
        welcomeTitle: `Improve ${SCREEN_AREAS[area].toLowerCase()}`,
        welcomeInstruction: "Follow five dots. Two will check the correction.",
      }
    case "detailed":
      return {
        captureStageId: "detailed",
        welcomeTitle: "Detailed accuracy check",
        welcomeInstruction:
          "Follow 13 dots to measure error across the screen.",
      }
    case "recenter":
      return {
        autoStart: true,
        collectionOptions: centerHoldOptions,
        completeOnFinalHold: true,
        stageLabel: "Recenter",
        stageInstruction:
          "Look at the center dot until it disappears. It anchors your gaze in your current position.",
      }
    case "gaze-shifts":
      return {
        welcomeTitle: "Follow the jumps",
        welcomeInstruction:
          "Turn your head slightly left. Follow the dot with your eyes, even for tiny jumps. Halfway through, turn slightly right on cue. About 27 seconds. This won't change calibration.",
        startButtonLabel: "Start without video",
      }
    case "free-motion":
      return {
        welcomeTitle: "Five fixed dots",
        welcomeInstruction:
          "Keep looking at each dot. Start still, then turn, nod, tilt, shift sideways and vertically, and lean in and out. Return to neutral on cue. About 2 minutes.",
        startButtonLabel: "Start without video",
      }
    case "movement-check":
      return {
        movementAxis: axis,
        welcomeTitle: HEAD_CHECK_MOVEMENTS[axis].label + " check",
        welcomeInstruction:
          "Look at each of five dots. Start facing forward, follow the movement cue, then hold still until the dot changes.",
        startButtonLabel: "Start movement check",
      }
    default:
      return {}
  }
}
function latestCenterSamples(samples: CalibrationSample[]) {
  return recentCenterHold(samples, (sample) => sample.observation.timestamp)
}
function latestAreaSamples(samples: CalibrationSample[]) {
  return recentAreaHold(samples, (sample) => sample.observation.timestamp)
}
export function RemoteEyeTrackingPage({
  experiences,
  controls,
  cameraHelp,
  permission,
}: RemoteEyeTrackingPageProps = {}) {
  const native = preview()?.desktop === true
  const account = preview()?.account
  const storage = useMemo(
    () => (account ? accountStorage(account.id) : undefined),
    [account]
  )
  const initialMode = preview()?.phone ? "mobile" : "webcam"
  const { theme, toggleTheme } = useRemoteTheme()
  const screenGeometry = useScreenGeometry()
  const [mode, setMode] = useState<RemoteMode | null>(
    native ? initialMode : null
  )
  const [step, setStep] = useState(native ? 1 : 0)
  const [advanceAfterStart, setAdvanceAfterStart] = useState(false)
  const { deviceId, setDeviceId } = useCameraSourcePreferences(
    `remote-${mode ?? "webcam"}`,
    undefined,
    account?.id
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
  const [centerIssue, setCenterIssue] = useState<WebcamCenterIssue | null>(null)
  const lastCenterIssue =
    centerIssue?.model === calibration ? centerIssue : null
  const { alignment, setAlignment } = useSessionAlignment(calibration)
  const [refiningArea, setRefiningArea] = useState<RefinementScope>("top-left")
  const [areaHistory, setAreaHistory] = useState<AreaRefinementAttempt[]>([])
  const [areaEvidence, setAreaEvidence] =
    useState<AreaRefinementEvidence | null>(null)
  const lastRefinement = areaHistory.at(-1)
  const [areaComparison, setAreaComparison] =
    useState<AreaCheckComparison | null>(null)
  const [pendingVerification, setPendingVerification] = useState(false)
  const [validationAlignment, setValidationAlignment] =
    useState<SessionAlignment | null>(null)
  const neutralHead =
    fiveDotSetup && calibration && lastRecenter?.model === calibration
      ? lastRecenter.neutral
      : null
  const [movementAxis, setMovementAxis] = useState<HeadCheckAxis>("x")
  const [lastMovementCheck, setLastMovementCheck] =
    useState<WebcamMovementCheck | null>(null)
  const [benchmark, setBenchmark] = useState<FreeMotionBenchmark | null>(null)
  const [shiftTargets, setShiftTargets] = useState<Point[]>([])
  const shiftStarts = useRef<number[]>([])
  const [shiftReport, setShiftReport] = useState<ShiftReport | null>(null)
  const [accuracyReference, setAccuracyReference] =
    useState<WebcamAccuracyReference | null>(null)
  const [validationOffset, setValidationOffset] = useState<Point>([0, 0])
  const [biasAdjustment, setBiasAdjustment] =
    useState<CheckBiasAdjustment | null>(null)
  const [validationPresenceEpoch, setValidationPresenceEpoch] = useState(0)
  const [validation, setValidation] = useState<ValidationResult | null>(null)
  const [retainedCheck, setRetainedCheck] = useState<SavedValidation>()
  const [openTool, setOpenTool] = useState<string | null>(null)
  const [resultView, setResultView] = useState(native ? "Live" : "Check")
  const [validationSize, setValidationSize] =
    useState<RemotePreviewDimensions | null>(null)
  const showMap =
    step === 5 &&
    resultView === "Check" &&
    validationSize &&
    validation?.targets?.length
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
  const [anchor, setAnchor] = useState<ReturnType<typeof desktopFrame>>(null)
  const frame = useDesktopFrame(mode === "webcam" && !!calibration)
  const desktop = mode === "webcam" && calibration ? anchor : null
  const projection = useMemo(
    () => desktopProjection(desktop, frame, native),
    [desktop, frame, native]
  )
  const [checkedProjection, setCheckedProjection] = useState("")
  const projectionKey = useMemo(
    () => (projection?.changed ? JSON.stringify(projection) : ""),
    [projection]
  )
  const viewChanged = checkedProjection !== projectionKey
  const profileWidth = desktop?.width ?? screenGeometry.width
  const profileHeight = desktop?.height ?? screenGeometry.height
  const [capture, setCapture] = useState<RemoteCaptureKind | null>(null)
  const motionTest = capture === "free-motion" || capture === "gaze-shifts"
  const [correctionRequest, setCorrectionRequest] = useState(0)
  const [showGaze, setShowGaze] = useState(false)
  const gazeSnapshot = useRef<GazeBubbleOverlaySnapshot | null>(null)
  const [showVectors, setShowVectors] = useState(false)
  const [notice, setNotice] = useState("")
  const [recordCalibration, setRecordCalibration] = useState(false)
  const recording = useRemoteCapture()
  const downloadLabel = recording.session
    ? "Download session ZIP"
    : "Download & clear"
  const { stop: stopRecording, observe: recordObservation } = recording
  const clearCorrectionChecks = useCallback(() => {
    setLastMovementCheck(null)
    setAccuracyReference(null)
  }, [])
  const resetLiveCheck = useCallback(() => {
    clearCorrectionChecks()
    setValidationPresenceEpoch(-1)
    if (retainedCheck) {
      setValidation(retainedCheck.result)
      setValidationSize(retainedCheck.viewport)
      setValidationRequirements({
        targetCount: retainedCheck.result.targetCount,
        minimumSamples: retainedCheck.minimumSamples,
      })
      setValidationSamples([])
    } else {
      setValidation(null)
    }
    setCapture(null)
    setShowGaze(false)
  }, [clearCorrectionChecks, retainedCheck])
  const clearCalibration = useCallback(() => {
    stopRecording("setup-changed")
    setBenchmark(null)
    setShiftReport(null)
    resetLiveCheck()
    setValidation(null)
    setValidationSize(null)
    setRetainedCheck(undefined)
    setPendingVerification(false)
    setCalibration(null)
    setAreaHistory([])
    setAreaEvidence(null)
    setAreaComparison(null)
    setSamples([])
    setHeadSamples([])
    setRefinement(undefined)
    setSphereDiagnostic(null)
    setValidationSamples([])
  }, [resetLiveCheck, stopRecording])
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
      resetLiveCheck()
      setAdvanceAfterStart(false)
      setStep(1)
      setNotice("Camera paused · calibration kept. Reconnect the same camera.")
    },
    () => {
      if (
        capture &&
        capture !== "validate" &&
        capture !== "detailed" &&
        !motionTest
      ) {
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
    [clearCalibration, ready, replaying, setNotice]
  )
  const phoneRotation = usePhoneRotation(
    mobile && ready && !replaying,
    invalidateCalibration
  )
  const observation = tracker.observation
  const valid = ready && !!observation && validObservation(observation)
  const faceClipped =
    fiveDotSetup && valid && !replaying ? isFaceClipped(observation) : null
  const calibrationSignalReady =
    valid &&
    !observation?.singleRgbEye &&
    (!observation?.baseModelVersion || hasRgbBasePoint(observation))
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
  const movementReport =
    lastMovementCheck?.model === calibration &&
    lastMovementCheck.presenceEpoch === presenceEpoch &&
    lastMovementCheck.report.alignment === alignment &&
    offset.every((value, i) => value === lastMovementCheck.report.offset[i]) &&
    viewportMatches(lastMovementCheck.report.viewport, screenGeometry, 0)
      ? lastMovementCheck.report
      : null
  const activeCalibration =
    ready && !replaying && (!desktop || projection) ? calibration : null
  if (advanceAfterStart && ready) {
    setAdvanceAfterStart(false)
    const resumeStep = pendingVerification ? 4 : 5
    if (calibration && !pendingVerification && mode === "webcam") {
      setResultView("Live")
      setShowGaze(true)
    }
    setStep(calibration ? resumeStep : 3)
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
  if (valid && observation && !observation.singleRgbEye) {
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
      screenAspect: profileHeight ? profileWidth / profileHeight : 0,
      setupKey: JSON.stringify({
        ...(!fiveDotSetup && { roi, irRollCompensation }),
        viewport: [profileWidth, profileHeight],
        ...(mobile && phoneRotation !== null && { phoneRotation }),
        ...((hasPlacement || (account && fiveDotSetup)) && {
          webcamPlacement: placement,
        }),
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
    profileWidth,
    profileHeight,
    mobile,
    phoneRotation,
    hasPlacement,
    account,
    fiveDotSetup,
    placement,
  ])
  const adjustedSinceValidation =
    validation !== null &&
    (viewChanged ||
      alignment !== validationAlignment ||
      offset.some((value, index) => value !== validationOffset[index]))
  const assessment = assessValidation(
    validation,
    screenGeometry,
    validationRequirements.targetCount,
    validationRequirements.minimumSamples
  )
  const currentCheck = useMemo<SavedValidation | undefined>(() => {
    if (
      mode !== "webcam" ||
      !validation ||
      !validationSize ||
      adjustedSinceValidation ||
      previousTrackingSession ||
      assessment.status === "incomplete"
    ) {
      return undefined
    }
    return {
      result: validation,
      viewport: validationSize,
      minimumSamples: validationRequirements.minimumSamples,
    }
  }, [
    mode,
    validation,
    validationSize,
    adjustedSinceValidation,
    previousTrackingSession,
    assessment.status,
    validationRequirements.minimumSamples,
  ])
  const profilePayload = useMemo<CalibrationPayload | null>(
    () =>
      calibration
        ? {
            kind: "remote",
            model: calibration,
            validation: currentCheck ?? retainedCheck,
          }
        : null,
    [calibration, currentCheck, retainedCheck]
  )
  function rememberCheck(check: SavedValidation) {
    if (!profileContext || !calibration || projection?.changed) {
      return "Could not remember this check. Reconnect the original camera and display."
    }
    try {
      rememberCalibration(
        {
          id: "recent-webcam",
          name: "Last webcam calibration",
          updatedAt: new Date().toISOString(),
          context: profileContext,
          payload: { kind: "remote", model: calibration, validation: check },
          offset,
          alignment,
        },
        storage
      )
      setRetainedCheck(check)
      return "Calibration and check saved on this device."
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "Could not remember this check."
    }
  }
  const profiles = useSavedCalibration({
    storage,
    context: profileContext,
    payload: profilePayload,
    offset,
    alignment,
    ready,
    disabled: !!capture || replaying || pendingVerification,
    onIncompatible: invalidateCalibration,
    onSaved: () => setRetainedCheck(currentCheck ?? retainedCheck),
    onLoaded: (payload, savedOffset, savedAlignment) => {
      if (payload.kind !== "remote") {
        return
      }
      clearCorrectionChecks()
      setLastRecenter(null)
      const loadedViewport = {
        width: window.innerWidth,
        height: window.innerHeight,
      }
      const areas = savedAlignment?.areas
      const responsiveAreas =
        areas && retainResponsiveAreaCorrections(areas, loadedViewport)
      const skippedAreas = responsiveAreas !== areas
      setNotice(
        skippedAreas
          ? "Skipped saved quarter corrections that compressed gaze movement."
          : ""
      )
      setPendingVerification(false)
      setCalibration(payload.model)
      setAreaHistory([])
      setAreaEvidence(null)
      setAreaComparison(null)
      setOffset(savedOffset, payload.model)
      setAlignment(
        savedAlignment && skippedAreas
          ? { ...savedAlignment, areas: responsiveAreas }
          : savedAlignment,
        payload.model
      )
      setSamples([])
      setHeadSamples([])
      setRefinement(undefined)
      setSphereDiagnostic(null)
      setValidationSamples([])
      const check = payload.validation
      setRetainedCheck(check)
      setValidation(check?.result ?? null)
      setValidationSize(check?.viewport ?? null)
      setValidationRequirements({
        targetCount: check?.result.targetCount ?? 5,
        minimumSamples: check?.minimumSamples ?? 18,
      })
      setValidationOffset(savedOffset)
      setValidationAlignment(savedAlignment)
      setValidationPresenceEpoch(-1)
      setViewport(loadedViewport)
      preview()?.captureDisplay?.()
      setAnchor(desktopFrame())
      setCheckedProjection("")
      if (native || mode === "webcam") {
        setResultView("Live")
      }
      setShowGaze(true)
      setStep(5)
    },
  })
  const withinCalibration =
    !activeCalibration ||
    poseSupported(activeCalibration, observation?.pose ?? null)
  const withinTrackingRange =
    fiveDotSetup && activeCalibration
      ? withinWebcamTrackingRange(activeCalibration, observation?.pose ?? null)
      : withinCalibration
  const checkedPoseSupport = useMemo(() => {
    if (!calibration || validationSamples.length === 0) {
      return null
    }
    const measured = validationSamples.filter(
      (sample) => serverPoint(sample.observation) !== null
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
  const [offsetX, offsetY] = offset
  const displayCorrection = useMemo(
    () => ({ alignment, offset: [offsetX, offsetY] as Point }),
    [alignment, offsetX, offsetY]
  )
  const validatingWebcam =
    mode === "webcam" &&
    (capture === "validate" || capture === "check" || capture === "detailed")
  const server = useServerPoint(
    activeCalibration,
    observation,
    tracker.webcamTrackingEpoch,
    displayCorrection,
    validatingWebcam
  )
  const serviceLabel = activeCalibration ? server.status : "Video stays local"
  const liveSample = server.reading?.observation ?? null
  const previewAge =
    server.reading?.maxAgeMs ??
    livePreviewLifetime(liveSample?.timing?.endToEndMs)
  const latestReading = useRef<RemoteObservation | null>(null)
  useEffect(() => {
    latestReading.current =
      validatingWebcam && !server.reading?.point ? null : liveSample
  }, [liveSample, validatingWebcam, server.reading])
  const cursorMotion = useMemo(
    () =>
      mode === "webcam" && liveSample ? webcamMotion(liveSample) : undefined,
    [mode, liveSample]
  )
  const mappedPoint = server.reading?.point ?? null
  const calibratedPoint = server.reading?.calibrated ?? null
  const projectedPoint = projectViewport(calibratedPoint, projection)
  const point =
    projection?.changed &&
    projectedPoint?.some((value) => value < 0 || value > 1)
      ? null
      : projectedPoint
  const localOffset = useMemo<Point>(
    () =>
      projection
        ? [offset[0] * projection.scale[0], offset[1] * projection.scale[1]]
        : offset,
    [projection, offset]
  )
  useEffect(() => {
    if (
      recording.status === "recording" &&
      (activeCalibration ? liveSample : observation)
    ) {
      recordObservation((activeCalibration ? liveSample : observation)!, point)
    }
  }, [
    activeCalibration,
    liveSample,
    observation,
    point,
    recordObservation,
    recording.status,
  ])
  function originalOffset(value: Point): Point {
    return projection
      ? [value[0] / projection.scale[0], value[1] / projection.scale[1]]
      : value
  }
  const areaReading = useCallback(
    ({ observation, target, targetId }: CalibrationSample) => ({
      target,
      targetId,
      timestamp: observation.timestamp,
      areaWeight: observation.serviceAreaWeight,
      point: projectViewport(
        remoteScreenPoint(
          calibration && serverPoint(observation),
          alignment,
          offset,
          !!projection?.changed
        ),
        projection
      ),
      reason: observation.reason,
    }),
    [calibration, alignment, offset, projection]
  )
  const centerHoldOptions = useMemo<TargetCollectorOptions>(
    () => ({
      ...RECENTER_HOLD,
      canComplete(samples) {
        const { status } = evaluateCenterRecenter(
          latestCenterSamples(samples).map(areaReading),
          { width: window.innerWidth, height: window.innerHeight },
          localOffset,
          projection?.changed ? undefined : alignment?.areas
        )
        return status === "aligned" || status === "adjusted"
      },
    }),
    [areaReading, localOffset, alignment?.areas, projection]
  )
  const areaHoldOptions = useMemo<TargetCollectorOptions>(
    () => ({
      ...AREA_REFINEMENT_HOLD,
      canComplete(samples) {
        return usableAreaHold(latestAreaSamples(samples).map(areaReading), {
          width: window.innerWidth,
          height: window.innerHeight,
        })
      },
    }),
    [areaReading]
  )
  const recenterFixation =
    point &&
    observation &&
    lastRecenter?.model === activeCalibration &&
    lastRecenter.after === offset &&
    lastRecenter.fixation &&
    observation.timestamp <= lastRecenter.fixation.timestamp
      ? lastRecenter.fixation
      : null
  const singleEye = fiveDotSetup && Boolean(observation?.singleRgbEye)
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
  const beforeHeadCorrection = server.reading?.before ?? null
  const bubbleError =
    singleEye || adjustedSinceValidation || previousTrackingSession
      ? null
      : (validation?.p95Pixels ?? null)
  const { size: bubbleSize, settings: bubbleSettings } = useBubbleSettings(
    bubbleError,
    storage
  )
  usePreviewOutput(
    (mode === "webcam" || mode === "mobile") &&
      (step === 5 || (step === 1 && native)) &&
      !pendingVerification &&
      !capture &&
      !!activeCalibration &&
      !!server.reading,
    ready ||
      tracker.status === "loading" ||
      !!capture ||
      recording.status === "recording",
    liveSample,
    native ? calibratedPoint : projectedPoint,
    cursorMotion,
    bubbleSize,
    previewAge
  )
  const suggestedShift = useMemo(
    () =>
      fiveDotSetup &&
      validation &&
      validationSize &&
      !projection?.changed &&
      !alignment &&
      !previousTrackingSession &&
      !adjustedSinceValidation &&
      offset.every((value) => value === 0)
        ? suggestCheckOffset(validation, validationSize)
        : null,
    [
      fiveDotSetup,
      validation,
      validationSize,
      projection?.changed,
      alignment,
      previousTrackingSession,
      adjustedSinceValidation,
      offset,
    ]
  )
  useEffect(() => {
    let resizeTimer: number | undefined
    const invalidate = () => {
      window.clearTimeout(resizeTimer)
      const current = { width: window.innerWidth, height: window.innerHeight }
      if (
        !calibration ||
        capture ||
        (desktop
          ? desktopProjection(desktop, desktopFrame(), native)
          : viewportMatches(
              viewport,
              current,
              fiveDotSetup ? RGB_VIEWPORT_TOLERANCE_PX : 0
            ))
      ) {
        return
      }
      if (!desktop) {
        invalidateCalibration(viewportMismatchReason(viewport, current))
        return
      }
      resizeTimer = window.setTimeout(() => {
        if (
          !document.hidden &&
          !desktopProjection(desktop, desktopFrame(), native)
        ) {
          invalidateCalibration(viewportMismatchReason(viewport, current))
        }
      }, 800)
    }
    const hidden = () => {
      invalidate()
      if (document.hidden && mode) {
        stopRecording("page-hidden")
        if (capture === "movement-check" || motionTest) {
          setCapture(null)
          setNotice(
            "Repeat the movement check without switching apps between poses."
          )
        }
      }
    }
    // An empty setup has nothing to invalidate. On rotation a late resize
    // must allow a compatible saved profile to load in the new viewport.
    window.addEventListener("resize", invalidate)
    document.addEventListener("visibilitychange", hidden)
    // Capture can end while resized even when saved profiles are unavailable.
    invalidate()
    return () => {
      window.clearTimeout(resizeTimer)
      window.removeEventListener("resize", invalidate)
      document.removeEventListener("visibilitychange", hidden)
    }
  }, [
    mode,
    capture,
    motionTest,
    calibration,
    fiveDotSetup,
    viewport,
    desktop,
    native,
    frame,
    invalidateCalibration,
    stopRecording,
  ])
  function choose(next: RemoteMode) {
    setAdvanceAfterStart(false)
    setLastFeatureVersion("")
    stopTracker()
    clearCalibration()
    setResultView(native ? "Live" : "Check")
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
    resetLiveCheck()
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
    if (native) {
      preview()?.onStop?.()
    }
    resetLiveCheck()
    setAdvanceAfterStart(false)
    stopTracker()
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
  const allowedSteps: number[] = native ? [] : [0]
  if (mode) {
    allowedSteps.push(1)
  }
  if (ready) {
    allowedSteps.push(3)
  }
  if (activeCalibration) {
    allowedSteps.push(4)
    if (!pendingVerification) {
      allowedSteps.push(5)
    }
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
    setShowGaze(nextStep === 5 && resultView === "Live")
    setNotice("")
    setStep(nextStep)
  }
  function recordCenterIssue(
    model: RemoteCalibration,
    reason: CenterCheckIssue
  ) {
    const attempts = (lastCenterIssue?.attempts ?? 0) + 1
    setCenterIssue({ model, reason, attempts })
    return attempts
  }
  function applyRecenter(
    model: RemoteCalibration,
    result: CenterRecenterResult,
    hold: CalibrationSample[]
  ): string {
    setShowGaze(true)
    if (result.status === "unstable" || result.status === "too-far") {
      const reason = result.status === "too-far" ? "too-far" : result.reason
      const attempts = recordCenterIssue(model, reason)
      const { detail, next } = centerCheckFeedback(reason, attempts > 1)
      return `Center kept. ${detail} ${next}`
    }
    setCenterIssue(null)
    const neutral = webcamHeadCenter(hold)
    const after =
      result.status === "adjusted" ? originalOffset(result.offset) : offset
    const lastSample = hold.at(-1)
    setLastRecenter({
      model,
      before: offset,
      after,
      previousNeutral: neutralHead,
      neutral: neutral ?? neutralHead,
      fixation: lastSample && {
        point: result.fixation,
        timestamp: lastSample.observation.timestamp,
      },
    })
    if (result.status === "adjusted") {
      setOffset(after)
    }
    const gazeMessage =
      result.status === "adjusted"
        ? `Gaze recentered by ${Math.round(result.shiftPixels)} px.`
        : "Gaze is already centered."
    return `${gazeMessage} ${neutral ? "Head angles reset." : "Hold your head still to reset the head angles too."}`
  }
  function undoRecenter() {
    if (!lastRecenter?.before) {
      return
    }
    setOffset(lastRecenter.before)
    setLastRecenter({
      ...lastRecenter,
      neutral: lastRecenter.previousNeutral,
      previousNeutral: null,
      before: null,
      after: lastRecenter.before,
      fixation: undefined,
    })
    setNotice("Previous head and gaze centers restored.")
  }
  function applyRefinedAreas(areas: AreaCorrections) {
    const base: SessionAlignment = alignment ?? {
      method: "translation",
      offset: [0, 0],
      verified: false,
      targetCount: 5,
    }
    const next = { ...base, areas }
    setAlignment(next)
    setLastMovementCheck(null)
    return next
  }
  function recordAreaAttempt(
    attempt: Omit<AreaRefinementAttempt, "before" | "scope">
  ) {
    setAreaHistory((previous) => [
      ...previous.slice(-7),
      { ...attempt, scope: refiningArea, before: { offset, alignment } },
    ])
    setAreaComparison(null)
  }
  function restoreFiveDotCalibration() {
    if (calibration?.webcamDrift || calibration?.webcamTurnGain) {
      updateMovementCorrection()
    }
    setAlignment(null)
    setOffset([0, 0])
    setLastRecenter(null)
    setCenterIssue(null)
    setLastMovementCheck(null)
    setAreaComparison(null)
    setShowGaze(true)
    setNotice("Restored your five-dot calibration.")
  }
  function updateMovementCorrection(
    correction?: RemoteCalibration["webcamDrift"] | number
  ) {
    if (!calibration) {
      return
    }
    const updated = {
      ...calibration,
      webcamDrift: typeof correction === "number" ? undefined : correction,
      webcamTurnGain: typeof correction === "number" ? correction : undefined,
    }
    setCalibration(updated)
    setAlignment(alignment, updated)
    setOffset(offset, updated)
    setLastRecenter(null)
    setAreaComparison(null)
    setValidation(null)
    setValidationSamples([])
    clearCorrectionChecks()
    setNotice(
      correction
        ? "Movement correction applied. Check accuracy with fresh dots."
        : "Movement correction removed."
    )
    if (correction) {
      setCapture("validate")
    }
  }
  const movementRequest = useRef<AbortController | null>(null)
  useEffect(() => {
    if (capture) {
      movementRequest.current?.abort()
    }
  }, [capture])
  useEffect(() => () => movementRequest.current?.abort(), [activeCalibration])
  function requestMovement<T>(
    run: (signal: AbortSignal) => Promise<T>,
    apply: (value: T) => void
  ) {
    movementRequest.current?.abort()
    const controller = new AbortController()
    movementRequest.current = controller
    setNotice("Checking movement with GazeCore…")
    void run(controller.signal).then(
      (result) => {
        if (controller.signal.aborted) {
          return
        }
        apply(result)
        setNotice("")
      },
      () => {
        if (!controller.signal.aborted) {
          setNotice(
            "Movement service unavailable. Repeat the check when connected."
          )
        }
      }
    )
  }
  function finishCapture(
    collected: CalibrationSample[],
    dimensions: RemotePreviewDimensions,
    attempts?: CalibrationSample[]
  ) {
    if (capture !== "movement-check") {
      setShowGaze(false)
    }
    if (replaying) {
      return
    }
    if (motionTest && calibration) {
      const project = (sample: RemoteObservation | null) =>
        remoteTrackingPoint(
          serverPoint(sample),
          alignment,
          offset,
          calibration,
          sample,
          projection
        )
      const webcam = calibration.mode === "webcam"
      if (capture === "gaze-shifts") {
        setShiftReport({
          ...scoreGazeShifts(
            attempts ?? [],
            dimensions,
            project,
            webcam,
            shiftTargets,
            shiftStarts.current
          ),
          calibration,
          alignment,
          offset,
          projection,
        })
        setNotice("")
        return
      }
      const report = scoreFreeMotion(
        attempts ?? [],
        dimensions,
        project,
        webcam
      )
      const canFitTurn =
        calibration.mode === "webcam" &&
        calibration.inputKind === "base-point" &&
        calibration.targetCount === 5 &&
        !calibration.webcamDrift &&
        !calibration.webcamTurnGain &&
        !alignment &&
        !projection?.changed &&
        captureStart.presenceEpoch === presenceEpoch

      const showReport = (turnGain: number | null) =>
        setBenchmark({
          ...report,
          alignment,
          offset,
          projection,
          calibration,
          turnGain,
          presenceEpoch,
        })
      showReport(null)
      if (canFitTurn) {
        requestMovement(
          (signal) =>
            serverCalibration.movement(
              calibration.poseBounds,
              attempts ?? [],
              dimensions,
              project,
              signal
            ),
          showReport
        )
      } else {
        setNotice("")
      }
      return
    }
    if (
      capture !== "validate" &&
      capture !== "detailed" &&
      captureStart.presenceEpoch !== presenceEpoch
    ) {
      setNotice(
        "Tracking was interrupted. Repeat the check in your current position."
      )
      return
    }
    if (
      capture === "check" ||
      capture === "validate" ||
      capture === "detailed"
    ) {
      setValidationAlignment(alignment)
      setValidationSize(dimensions)
      setResultView(native ? "Live" : "Check")
      setCheckedProjection(projectionKey)
      setValidationPresenceEpoch(captureStart.presenceEpoch)
    }
    if (capture === "movement-check" && calibration) {
      const readings = attempts ?? []
      requestMovement(
        (signal) =>
          serverCalibration.movement(
            movementAxis,
            readings,
            dimensions,
            (obs) =>
              remoteTrackingPoint(
                serverPoint(obs),
                alignment,
                offset,
                calibration,
                obs,
                projection
              ),
            signal
          ),
        (result) => {
          setLastMovementCheck({
            model: calibration,
            presenceEpoch: captureStart.presenceEpoch,
            report: {
              ...result,
              attempts: readings,
              phaseOrder: HEAD_CHECK_PHASES.map((phase) => phase.name),
              offset,
              alignment,
            },
          })
        }
      )
      return
    }
    if ((capture === "area" || capture === "recenter") && calibration) {
      const areas = projection?.changed ? {} : (alignment?.areas ?? {})
      const reference =
        accuracyReference?.model === calibration &&
        accuracyReference.presenceEpoch === presenceEpoch &&
        viewportMatches(
          accuracyReference.viewport,
          dimensions,
          RGB_VIEWPORT_TOLERANCE_PX
        )
          ? accuracyReference.samples.map(areaReading)
          : []
      if (capture === "recenter") {
        const hold = latestCenterSamples(collected)
        const result = evaluateCenterRecenter(
          hold.map(areaReading),
          dimensions,
          localOffset,
          areas,
          reference
        )
        setNotice(applyRecenter(calibration, result, hold))
        return
      }
      const centerId =
        refiningArea === "all" ? areaTargets("all").length - 1 : null
      const holds = new Map<number, CalibrationSample[]>()
      for (const sample of collected) {
        const hold = holds.get(sample.targetId) ?? []
        hold.push(sample)
        holds.set(sample.targetId, hold)
      }
      const hold =
        centerId === null ? [] : latestCenterSamples(holds.get(centerId) ?? [])
      if (centerId !== null) {
        holds.delete(centerId)
      }
      const readings = [...holds.values()].flatMap((samples) =>
        latestAreaSamples(samples).map(areaReading)
      )
      const centerHold = hold.map(areaReading)
      setAreaEvidence({
        viewport: dimensions,
        readings,
        attemptedReadings: (attempts ?? collected).map(areaReading),
        centerHold,
        reference,
      })
      if (refiningArea === "all") {
        const result = fitAllQuarters(
          readings,
          centerHold,
          dimensions,
          offset,
          areas,
          reference
        )
        const nextAlignment = result.improved.length
          ? applyRefinedAreas(result.areas)
          : alignment
        recordAreaAttempt({
          decisions: result.decisions,
          center: result.recenter.status,
          centerIssue:
            result.recenter.status === "kept"
              ? result.recenter.reason
              : undefined,
          after: {
            alignment: nextAlignment,
            offset:
              result.recenter.status === "adjusted"
                ? result.recenter.offset
                : offset,
          },
        })
        if (result.recenter.status === "kept") {
          setShowGaze(true)
          recordCenterIssue(calibration, result.recenter.reason)
        } else {
          applyRecenter(calibration, result.recenter, hold)
        }
        return
      }
      const fitted = assessAreaCorrection(
        refiningArea,
        readings,
        dimensions,
        areas,
        reference
      )
      setShowGaze(true)
      let nextAlignment = alignment
      if (fitted.shifts) {
        nextAlignment = applyRefinedAreas({
          ...areas,
          [refiningArea]: fitted.shifts,
        })
      }
      recordAreaAttempt({
        decisions: [fitted.decision],
        after: { offset, alignment: nextAlignment },
      })
      return
    }
    if (capture === "repair" && calibration) {
      const readings = (attempts ?? collected).map((sample) => ({
        timestamp: sample.observation.timestamp,
        targetId: sample.targetId,
        target: sample.target,
        point: serverPoint(sample.observation),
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
    } else if (capture === "check" && !fiveDotSetup && calibration) {
      const readings = (attempts ?? collected).map((sample) => ({
        timestamp: sample.observation.timestamp,
        targetId: sample.targetId,
        target: sample.target,
        point: remoteScreenPoint(
          serverPoint(sample.observation),
          alignment,
          offset
        ),
        reason: sample.observation.reason,
      }))
      const checked = evaluateReturnCheck(readings, dimensions)
      if (
        !checked.offset ||
        checked.metrics.rmsPixels === null ||
        checked.metrics.meanPixels === null ||
        checked.metrics.p95Pixels === null ||
        checked.metrics.jitterPixels === null
      ) {
        setValidation(
          evaluateCapturedPoints(
            calibration,
            attempts ?? collected,
            dimensions.width,
            dimensions.height,
            offset,
            alignment,
            undefined,
            (sample) => serverPoint(sample.observation)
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
      const readings = attempts ?? collected
      const result = evaluateCapturedPoints(
        calibration,
        readings,
        dimensions.width,
        dimensions.height,
        offset,
        alignment,
        projection,
        (sample) => serverPoint(sample.observation)
      )
      const targetCount = CHECK_TARGETS[capture ?? "validate"]?.length ?? 5
      const attempt = areaHistory.at(-1)
      let comparison: AreaCheckComparison | null = null
      if (
        result &&
        attempt &&
        attempt.after.alignment === alignment &&
        attempt.after.offset.every((v, i) => v === offset[i])
      ) {
        const prior = evaluateCapturedPoints(
          calibration,
          readings,
          dimensions.width,
          dimensions.height,
          attempt.before.offset,
          attempt.before.alignment,
          projection,
          (sample) => serverPoint(sample.observation)
        )
        if (
          prior &&
          prior.targetCount === targetCount &&
          result.targetCount === targetCount
        ) {
          comparison = {
            beforePx: prior.meanPixels,
            afterPx: result.meanPixels,
            dots: targetCount,
          }
        }
      }
      setAreaComparison(comparison)
      const minimumSamples = capture === "check" ? 4 : 18
      const complete =
        result !== null &&
        assessValidation(result, dimensions, targetCount, minimumSamples)
          .status !== "incomplete"
      if (
        fiveDotSetup &&
        (capture === "validate" || capture === "detailed") &&
        complete &&
        captureStart.presenceEpoch === presenceEpoch
      ) {
        setAccuracyReference({
          model: calibration,
          presenceEpoch,
          viewport: dimensions,
          samples: readings,
        })
      }
      setValidationRequirements({ targetCount, minimumSamples })
      setValidationOffset([...offset])
      setValidation(result)
      setValidationSamples(readings)
      if (pendingVerification && !complete) {
        setStep(4)
        setNotice(
          "Five-dot check incomplete. Keep both eyes visible and retry."
        )
        return
      }
      setPendingVerification(false)
      if (native || (pendingVerification && mode === "webcam")) {
        setResultView("Live")
        setShowGaze(true)
      }
      setStep(5)
      if (
        pendingVerification &&
        result &&
        mode === "webcam" &&
        profileContext &&
        captureStart.presenceEpoch === presenceEpoch
      ) {
        setNotice(
          rememberCheck({ result, viewport: dimensions, minimumSamples })
        )
        return
      }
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
    setRetainedCheck(undefined)
    setPendingVerification(fiveDotSetup)
    setShowGaze(false)
    setCalibration(result.model)
    setAreaHistory([])
    setAreaEvidence(null)
    setAreaComparison(null)
    if (capture === "head" && !result.refinement?.accepted) {
      setOffset(offset, result.model)
      setAlignment(alignment, result.model)
    }
    setSamples(result.samples)
    setValidationSamples([])
    setViewport(result.viewport)
    preview()?.captureDisplay?.()
    setAnchor(desktopFrame())
    setCheckedProjection("")
    setValidationOffset([0, 0])
    setValidationPresenceEpoch(captureStart.presenceEpoch)
    setValidation(result.validation)
    setValidationRequirements({ targetCount: 5, minimumSamples: 18 })
    setStep(fiveDotSetup ? 4 : 5)
    setCapture("validate")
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
      viewport: { width: screenGeometry.width, height: screenGeometry.height },
      calibrationViewport: viewport,
      viewportProjection: projection,
      validationProjection: checkedProjection
        ? JSON.parse(checkedProjection)
        : null,
      ...(mobile && { phoneRotation }),
      camera: { width: observation?.width, height: observation?.height },
      calibration,
      validation,
      ...(fiveDotSetup && {
        headMovementCheck: movementReport,
        freeMotionBenchmark: benchmark,
        gazeShiftBenchmark: shiftReport,
        webcamPlacement: placement,
        areaRefinementHistory: areaHistory,
        areaRefinementComparison: areaComparison,
        areaRefinementEvidence: areaEvidence,
        centerCheckIssue: lastCenterIssue && {
          reason: lastCenterIssue.reason,
          attempts: lastCenterIssue.attempts,
        },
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
      validationAlignment,
      previousTrackingSession,
      accuracyVerified,
      screenPosition: point,
      ...(fiveDotSetup && {
        displayedScreenPosition:
          point && (gazeSnapshot.current?.bubble.center ?? null),
      }),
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
    if (recording.session && recording.status === "recording") {
      return resultData()
    }
    // Until the new model is fitted, page state still contains the previous
    // calibration. Do not attribute those results to this recording.
    return capture === "validate" ? resultData() : undefined
  }
  function startRecording(session: boolean) {
    const video = videoRef.current
    if (!video) {
      setNotice("Camera preview is not ready for recording.")
      return false
    }
    const stream = video.srcObject as MediaStream | null
    const settings = stream?.getVideoTracks?.()[0]?.getSettings?.()
    if (
      !recording.start(video, {
        mode,
        ...(session && {
          session,
          hiddenPolicy: "pause-video",
          diagnosticFormat: "compact",
        }),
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
      return false
    }
    setRecordCalibration(false)
    return true
  }
  function startCalibration() {
    if (recordCalibration && !startRecording(false)) {
      return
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
  const accuracyVerified =
    assessment.status === "checked" &&
    !adjustedSinceValidation &&
    !previousTrackingSession &&
    withinCalibration &&
    withinCheckedPose
  // Finalize after the validation result has committed. Adaptive calibration
  // switches straight into validation, so both stages stay in the same video.
  useEffect(() => {
    if (!capture && recording.status === "recording" && !recording.session) {
      stopRecording("completed", resultData())
    }
  })
  let startLabel = ready ? "Restart camera" : "Start camera"
  if (tracker.status === "loading") {
    startLabel = tracker.resumePreview ? "Play preview" : "Starting camera"
    if (tracker.startup === "model" || tracker.startup === "cpu") {
      startLabel = "Loading eye tracking"
    }
  }
  let StartIcon = ready ? RefreshCcw : Play
  if (tracker.status === "loading") {
    StartIcon = tracker.resumePreview ? Play : LoaderCircle
  }
  const signalLabel =
    observationStatus(observation?.reason) ??
    (replaying ? "Waiting for a video frame" : "Waiting for camera")
  const gazeButton = (
    <>
      <button
        type="button"
        className={EyeButtonStyles}
        aria-pressed={showGaze}
        onClick={() => setShowGaze((value) => !value)}
      >
        {showGaze ? <EyeOff size={16} /> : <Eye size={16} />}
        {showGaze ? "Hide gaze dot" : "Show live gaze"}
      </button>
      {!native && bubbleSettings}
    </>
  )
  const savedData = account && (
    <LocalData
      accountId={account.id}
      onRemove={profiles.removeMany}
      disabled={profiles.disabled || recording.status === "recording"}
    />
  )
  const resumeLabel =
    native && !pendingVerification ? "Live preview" : "Resume results"
  let waiting = server.reading
    ? "No gaze estimate · face the camera"
    : "Waiting for a live prediction"
  if (!observation) {
    waiting = "Waiting for a camera frame"
  }
  let pausedGazeLabel = fiveDotSetup
    ? (observationStatus(observation?.reason) ?? waiting)
    : "Paused"
  if (server.status !== "Connected") {
    pausedGazeLabel = server.status
  }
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
  let previewStatus = valid ? "Ready" : "No signal"
  if (native && !ready) {
    previewStatus =
      tracker.status === "loading"
        ? "Loading tracking models"
        : "Keep both eyes in view"
  }
  const previousStepLabel =
    step === 1 ? "Back to camera choices" : "Previous step"
  const tools =
    !native && mode === "webcam" && step === 5 && !pendingVerification
      ? experiences
      : undefined
  const hasLiveView = native || mode === "webcam"
  const liveExperience = tools?.find((tool) => tool.label === openTool)
  const showExperience =
    liveExperience && resultView === "Tools" && !!activeCalibration && !capture
  if (openTool && !showExperience) {
    setOpenTool(null)
  }
  const adaptiveCapture = capture === "calibrate" || capture === "head"
  let headCalibration: AdaptiveHeadCalibration | undefined
  if (capture === "head" && calibration) {
    headCalibration = { model: calibration, samples, viewport }
  }
  return (
    <main
      data-theme={theme}
      className={`eye-app ${EyeAppStyles} remote-app ${RemoteAppStyles}`}
    >
      <header className={`eye-header ${EyeHeaderStyles}`}>
        <div className="remote-page-heading flex items-center gap-3">
          {native && !preview()?.openDashboard ? (
            <div className="eye-brand native-brand">
              <span className="eye-logo grid size-8 place-items-center">
                <Eye size={20} aria-hidden="true" />
              </span>
              GazeCore
            </div>
          ) : (
            <TrialMenu
              current="remote"
              openDashboard={preview()?.openDashboard}
            />
          )}
          <h1 className="border-l border-[var(--line)] pl-5 text-sm text-[var(--dim)] max-sm:sr-only">
            Remote eye tracking
          </h1>
        </div>
        <div className={`remote-header-tools ${RemoteHeaderToolsStyles}`}>
          <Hint
            label="Video stays local. Measurements go to the tracking service."
            className="max-sm:hidden!"
          >
            <ShieldCheck size={18} />
            <span className="text-[13px] max-sm:hidden">{serviceLabel}</span>
          </Hint>
          <IconButton
            label={theme === "dark" ? "Switch to Latte" : "Switch to Espresso"}
            icon={theme === "dark" ? Sun : Moon}
            onClick={toggleTheme}
          />
          {controls?.(
            <>
              {bubbleSettings}
              {savedData}
            </>
          )}
          <SetupHelp preparation={selected?.preparation} />
        </div>
      </header>
      <div className={`remote-content ${RemoteContentStyles}`}>
        {step > 0 && selected && (
          <div className={`remote-title ${RemoteTitleStyles}`}>
            <div className={`remote-page-heading ${RemotePageHeadingStyles}`}>
              {(!native || step !== 1) && (
                <IconButton
                  label={previousStepLabel}
                  icon={ArrowLeft}
                  onClick={goToPreviousStep}
                />
              )}
              <span className="mr-2 flex items-center gap-2 border-r border-[var(--line)] pr-4 max-[1250px]:hidden">
                <selected.icon size={18} aria-hidden="true" />
                {selected.short}
              </span>
              <RemoteSetupProgress
                singleMode={native}
                step={step}
                replaying={replaying}
                allowedSteps={allowedSteps}
                onStepChange={goToStep}
              />
            </div>
            <div className="flex items-center justify-end gap-1 [&_.remote-tooltip]:right-0 [&_.remote-tooltip]:left-auto [&_.remote-tooltip]:translate-x-0 [&_.remote-tooltip]:transform-none">
              {ready && !replaying && recording.status === "idle" && (
                <div className="text-sm">
                  <button
                    type="button"
                    popoverTarget="record-session-options"
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3 hover:bg-[var(--secondary)]"
                  >
                    <FileVideo size={16} />
                    <span className="max-[440px]:sr-only">Record session</span>
                    <span aria-hidden="true" className="min-[441px]:hidden">
                      Record
                    </span>
                  </button>
                  <div id="record-session-options" popover="auto">
                    <p className="mb-3 text-[13px] leading-relaxed text-[var(--dim)]">
                      Silent camera video, gaze and tests. Only in this tab, up
                      to 10 minutes or the size limit. Video pauses in the
                      background. Download before leaving or reloading.
                    </p>
                    <button
                      type="button"
                      className={`primary ${EyeButtonStyles}`}
                      onClick={() => startRecording(true)}
                    >
                      Start temporary recording
                    </button>
                  </div>
                </div>
              )}
              {step !== 5 && <LocalVideoButton onSelect={inspectVideo} />}
              {replaying && (
                <IconButton label="Stop video" icon={Square} onClick={stop} />
              )}
              {!native && (
                <IconButton
                  label="Change setup"
                  icon={SwitchCamera}
                  onClick={returnToCameraChoices}
                />
              )}
            </div>
          </div>
        )}
        {(step === 0 ||
          (native && step === 1 && !ready && tracker.status !== "loading")) && (
          <div
            className={
              native
                ? "native-history"
                : "mx-auto w-full pt-[clamp(12px,calc(43svh-262px),160px)]"
            }
          >
            {!native && <RemoteModePicker onChoose={choose} />}
            <div className="mx-auto mt-5 grid max-w-xl justify-items-center text-[var(--dim)] [&>button]:min-h-11 [&>div]:w-full [&>div>button]:mx-auto [&>div>button]:min-h-11">
              <HeatmapHistory
                kind="remote"
                log={null}
                background={null}
                ready={false}
                fallbackWidth={screenGeometry.width || 640}
                fallbackHeight={screenGeometry.height || 480}
              />
              {!native && savedData}
            </div>
          </div>
        )}
        {(recording.status !== "idle" ||
          recording.error ||
          recording.message) && (
          <section
            aria-label={
              recording.session ? "Session recording" : "Calibration recording"
            }
            className="my-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3 text-sm"
          >
            <p className="flex items-center gap-2 tabular-nums">
              {recording.status === "recording" && (
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full bg-[#e06c57]"
                />
              )}
              {recording.status === "recording" &&
                `Recording ${recording.session ? "session" : "calibration"} · ${Math.floor(recording.elapsedMs / 1000)}s · ${recording.frameCount} frames`}
              {recording.status === "finalizing" && "Finishing recording…"}
              {recording.status === "ready" &&
                `${recording.session ? "Session" : "Calibration"} capture ready · ${(recording.byteSize / 1024 / 1024).toFixed(1)} MB`}
              {recording.status === "idle" && recording.message}
            </p>
            {recording.session && recording.status === "recording" && (
              <button
                type="button"
                className={EyeButtonStyles}
                onClick={() => stopRecording("completed", resultData())}
              >
                <Square size={14} />
                Finish recording
              </button>
            )}
            {recording.error && (
              <p role="alert" className={`remote-alert ${RemoteAlertStyles}`}>
                {recording.error}
              </p>
            )}
            {recording.status === "ready" && (
              <>
                {!recording.session && (
                  <p className={`remote-muted ${RemoteMutedStyles}`}>
                    One ZIP with video, target timestamps, tracking readings and
                    results. Download before closing or reloading this tab.
                    Nothing is uploaded.
                  </p>
                )}
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <button
                    type="button"
                    className={`primary ${EyeButtonStyles}`}
                    disabled={recording.downloading}
                    onClick={() => void recording.download()}
                  >
                    <Download size={16} aria-hidden="true" />
                    {recording.downloading ? "Preparing ZIP…" : downloadLabel}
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
          {!!showMap && validation && validationSize && (
            <AccuracyMap
              validation={validation}
              {...validationSize}
              previous={adjustedSinceValidation || previousTrackingSession}
            />
          )}
          <section
            inert={!!showMap}
            className={`remote-camera-panel ${RemoteCameraPanelStyles} ${showMap ? "pointer-events-none fixed top-0 left-0 size-px overflow-hidden opacity-0" : ""}`}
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
                <span>{replaying ? "Local video" : "Preview"}</span>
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
              startup={tracker.startup}
              resumePreview={tracker.resumePreview}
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
                <span>{previewStatus}</span>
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
            <div
              hidden={
                (native && !ready) || (step === 5 && resultView === "Check")
              }
              className={`remote-head-panel ${RemoteHeadPanelStyles} [&[hidden]]:hidden`}
            >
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
            {projection?.changed && (
              <p role="status">
                Window adjusted.{" "}
                {viewChanged
                  ? "Check accuracy here or recenter with one dot. Save profiles and refine areas in the original window."
                  : "Using this window’s coordinates."}
              </p>
            )}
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
            {tracker.resumePreview && (
              <p role="status">
                Camera access granted. Choose Play preview to continue.
              </p>
            )}
            {tracker.cameraDenial !== undefined && cameraHelp && (
              <div key={tracker.cameraDenial}>{cameraHelp(start)}</div>
            )}
            {tracker.error && (
              <div
                className={`remote-alert ${RemoteAlertStyles} error`}
                role="alert"
              >
                {tracker.error}
              </div>
            )}
            {notice && !tracker.error && (
              <div
                className={`remote-alert ${RemoteAlertStyles}`}
                role="status"
              >
                {notice}
              </div>
            )}
            {step === 1 && (
              <>
                <h2 className={native ? "native-setup-title" : undefined}>
                  {native ? "Set up your camera" : "Camera"}
                </h2>
                {native ? (
                  <>
                    <p>
                      {mobile
                        ? "Rest your phone on a support."
                        : "Center the lens above or below your display."}{" "}
                      Allow camera access when prompted, then follow five dots
                      to calibrate.
                    </p>
                    {permission}
                  </>
                ) : (
                  <p>
                    {tracker.cameraAccess === "granted"
                      ? "Select a camera."
                      : "Start the camera, then allow access in your browser."}
                  </p>
                )}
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
                    {native
                      ? "Allow camera access in system settings."
                      : "Allow camera access in your browser."}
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
                  {(!native || tracker.cameraAccess === "granted") && (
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
                  )}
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
                      (tracker.status === "loading" &&
                        !tracker.resumePreview) ||
                      tracker.cameraAccess === "requesting"
                    }
                    onClick={tracker.resumePreview ?? start}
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
                      calibration ? resumeLabel : "Continue to calibration"
                    }
                    icon={ArrowRight}
                    primary={ready}
                    className={ready ? "" : "hidden!"}
                    disabled={!ready}
                    onClick={() => {
                      if (calibration) {
                        if (
                          (native || mode === "webcam") &&
                          !pendingVerification
                        ) {
                          setResultView("Live")
                          setShowGaze(true)
                        }
                        setStep(pendingVerification ? 4 : 5)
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
            {step === 3 && !replaying && (
              <>
                <h2>Calibration</h2>
                <p>Look at the center of each dot until it moves.</p>
              </>
            )}
            {step >= 3 && !replaying && (
              <div
                hidden={
                  (step === 5 && resultView !== "Tools") ||
                  (step === 3 &&
                    !calibration &&
                    !profiles.profiles.length &&
                    !profiles.error)
                }
              >
                {account && (
                  <p
                    className={RemoteMutedStyles}
                    style={{ overflowWrap: "anywhere" }}
                  >
                    Local profiles for <strong>{account.label}</strong>
                    <br />
                    {inputWidth} × {inputHeight} ·{" "}
                    {positions[placement.position as keyof typeof positions]} ·{" "}
                    {WEBCAM_TILTS[placement.tilt]}
                  </p>
                )}
                <CalibrationProfileControls
                  controller={
                    projection?.changed
                      ? {
                          ...profiles,
                          disabled: true,
                          canSave: false,
                          canLoad: false,
                        }
                      : profiles
                  }
                  sceneLabels={false}
                />
              </div>
            )}
            {step === 3 && !replaying && (
              <>
                {fiveDotSetup && (
                  <>
                    <p>
                      {mobile
                        ? "Rest your phone in the orientation you’ll use. Choose the edge with the selfie camera."
                        : "Keep the lens centered above or below the display you are looking at. Keep both eyes visible as you turn."}
                    </p>
                    <div
                      className={`grid ${native ? "grid-cols-1" : "grid-cols-2"} gap-2 [&>label]:min-w-0`}
                    >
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
                              tilt: event.target
                                .value as WebcamPlacement["tilt"],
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
                    </div>
                  </>
                )}
                {cameraResolution}
                {calibration && !pendingVerification && (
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
                {recordCalibration && (
                  <p className={`remote-muted ${RemoteMutedStyles}`}>
                    Camera video, target labels and results in one ZIP.
                    Temporary in this tab until downloaded or discarded.
                    Includes the validation test.
                  </p>
                )}
                <div className={`remote-actions ${RemoteActionsStyles}`}>
                  <Hint
                    label={
                      fiveDotSetup
                        ? "Five setup dots"
                        : "Nine setup dots at the center, corners and edges"
                    }
                  >
                    <Crosshair size={16} />
                    <span>{fiveDotSetup ? 5 : 9} dots</span>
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
                {fiveDotSetup && calibration && (
                  <p className={RemoteMutedStyles}>
                    Starting a new calibration replaces this session’s map and
                    quarter corrections. To measure the current map, choose
                    Five-dot check in Results.
                  </p>
                )}
              </>
            )}
            {step === 4 && (
              <>
                <h2>Validation</h2>
                {!pendingVerification && (
                  <IconButton
                    label="Quick check · 3 comfortable dots"
                    icon={Crosshair}
                    disabled={!valid || !activeCalibration}
                    onClick={() => setCapture("check")}
                  />
                )}
                {!fiveDotSetup && (
                  <IconButton
                    label="Trial grid repair · 5 inset dots over this calibration"
                    icon={RefreshCcw}
                    disabled={!valid || !activeCalibration || !profileContext}
                    onClick={() => setCapture("repair")}
                  />
                )}
                <p>Look at five new dots to measure your accuracy.</p>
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
                  <button
                    type="button"
                    className={`primary ${EyeButtonStyles}`}
                    disabled={!valid || !activeCalibration}
                    onClick={() => setCapture("validate")}
                  >
                    Start five-dot check
                  </button>
                  {!pendingVerification && (
                    <IconButton
                      label="Use unverified preview"
                      icon={Eye}
                      disabled={!activeCalibration}
                      onClick={() => setStep(5)}
                    />
                  )}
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
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h2>Results</h2>
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center gap-2 text-sm text-[var(--dim)] hover:text-[var(--ink)]"
                    aria-label="Export results"
                    onClick={exportResults}
                  >
                    <Download size={16} />
                    Export results
                  </button>
                </div>
                <div
                  role="group"
                  aria-label="Results view"
                  className={`mb-4 grid ${hasLiveView ? "grid-cols-4" : "grid-cols-3"} rounded-[14px] bg-[var(--background)] p-1 text-sm`}
                >
                  {[
                    ...(hasLiveView ? ["Live"] : []),
                    "Check",
                    "Adjust",
                    "Tools",
                  ].map((view) => (
                    <button
                      type="button"
                      key={view}
                      aria-pressed={view === resultView}
                      className="min-h-11 rounded-[10px] text-[var(--dim)] hover:text-[var(--ink)] aria-pressed:bg-[var(--secondary)] aria-pressed:text-[var(--ink)] aria-pressed:shadow-sm"
                      onClick={() => {
                        setResultView(view)
                        if (view === "Live") {
                          setShowGaze(true)
                        }
                      }}
                    >
                      {view}
                    </button>
                  ))}
                </div>
                {tools?.length && resultView === "Tools" ? (
                  <div className="mb-4 grid gap-2 sm:grid-cols-2">
                    {tools.map((tool) => (
                      <button
                        key={tool.label}
                        type="button"
                        className={`eye-button primary w-full ${EyeButtonStyles}`}
                        disabled={!activeCalibration || !!capture}
                        onClick={() => setOpenTool(tool.label)}
                      >
                        {tool.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div hidden={resultView !== "Check"}>
                  <RemoteValidationSummary
                    validation={validation}
                    adjustedSinceValidation={adjustedSinceValidation}
                    previousTrackingSession={previousTrackingSession}
                    outsideCheckedPose={!withinCheckedPose}
                    webcam={fiveDotSetup}
                    assessment={assessment}
                  />
                  {currentCheck &&
                    currentCheck.result !== retainedCheck?.result &&
                    profiles.canSave &&
                    !projection?.changed && (
                      <button
                        type="button"
                        className={`eye-button ${EyeButtonStyles}`}
                        onClick={() => {
                          const selected = profiles.profiles.find(
                            (item) => item.id === profiles.selectedId
                          )
                          if (selected) {
                            void profiles.save(selected.name, selected.id)
                          } else {
                            setNotice(rememberCheck(currentCheck))
                          }
                        }}
                      >
                        {profiles.selectedId
                          ? "Update profile with this check"
                          : "Keep this check on this device"}
                      </button>
                    )}
                </div>
                {fiveDotSetup && (
                  <div
                    className={`remote-actions flex-wrap ${RemoteActionsStyles}`}
                  >
                    <button
                      type="button"
                      className={`eye-button ${EyeButtonStyles}`}
                      disabled={!point || !valid || singleEye || !!capture}
                      onClick={() => {
                        setNotice("")
                        setCapture("recenter")
                      }}
                    >
                      <Crosshair size={16} aria-hidden="true" />
                      Recenter eye tracking
                    </button>
                    {lastRecenter?.model === calibration &&
                      lastRecenter.before &&
                      lastRecenter.after === offset && (
                        <button
                          type="button"
                          className={`eye-button ${EyeButtonStyles}`}
                          disabled={!!capture}
                          onClick={undoRecenter}
                        >
                          Undo recenter
                        </button>
                      )}
                  </div>
                )}
                {singleEye && (
                  <p className={RemoteMutedStyles} role="status">
                    {point
                      ? "Using one visible eye · lower accuracy"
                      : "One eye visible · this profile needs both eyes"}
                  </p>
                )}
                {activeCalibration &&
                  (fiveDotSetup || headSamples.length > 0) &&
                  !hasRemoteHeadCompensation(activeCalibration) && (
                    <p className={`remote-muted ${RemoteMutedStyles}`}>
                      {fiveDotSetup
                        ? "Automatic head compensation is off. The five setup dots did not produce a reliable head correction."
                        : "Head compensation was not learned. Use Learn head correction if gaze shifts when you move."}
                    </p>
                  )}
                {!withinTrackingRange &&
                  (!fiveDotSetup || (valid && point)) && (
                    <div
                      className={`remote-alert ${RemoteAlertStyles}`}
                      role="status"
                    >
                      Outside the supported head range · accuracy may be lower.
                    </div>
                  )}
                <div
                  hidden={
                    !!point && resultView !== "Tools" && resultView !== "Live"
                  }
                  className={`remote-live-status ${RemoteLiveStatusStyles} [&[hidden]]:hidden`}
                >
                  <span
                    className={`status-light ${StatusLightStyles} ${point ? "on" : ""}`}
                  />
                  {point
                    ? `${(point[0] * 100).toFixed(1)}%, ${(point[1] * 100).toFixed(1)}%`
                    : pausedGazeLabel}
                </div>
                {resultView === "Live" && (
                  <>
                    <p className={RemoteMutedStyles}>
                      Live preview shows your gaze on the screen. Open Check to
                      review your accuracy or Tools to save a profile.
                    </p>
                    {gazeButton}
                  </>
                )}
                <div hidden={resultView !== "Check"}>
                  {suggestedShift && validation && validationSize && (
                    <button
                      type="button"
                      className={`eye-button mb-3 w-full ${EyeButtonStyles}`}
                      onClick={() => {
                        setBiasAdjustment({
                          check: validation,
                          applied: suggestedShift,
                        })
                        setOffset(suggestedShift)
                        setNotice(
                          "Offset applied. Run a fresh check to verify it."
                        )
                      }}
                    >
                      Correct consistent offset ·{" "}
                      {Math.round(
                        Math.hypot(
                          suggestedShift[0] * validationSize.width,
                          suggestedShift[1] * validationSize.height
                        )
                      )}{" "}
                      px
                    </button>
                  )}
                  {biasAdjustment &&
                    biasAdjustment.check === validation &&
                    biasAdjustment.applied === offset && (
                      <button
                        type="button"
                        className={`eye-button mb-3 w-full ${EyeButtonStyles}`}
                        onClick={() => {
                          setOffset(validationOffset)
                          setBiasAdjustment(null)
                          setNotice("")
                        }}
                      >
                        Undo offset correction
                      </button>
                    )}
                  {fiveDotSetup && (
                    <>
                      <button
                        type="button"
                        className={`eye-button primary w-full ${EyeButtonStyles}`}
                        disabled={!valid || !point || !activeCalibration}
                        onClick={() => {
                          setNotice("")
                          setCapture("free-motion")
                        }}
                      >
                        <Move3D size={18} />
                        Five-dot movement test
                      </button>
                      <button
                        type="button"
                        className={`eye-button mt-2 w-full ${EyeButtonStyles}`}
                        disabled={!valid || !point || !activeCalibration}
                        onClick={() => {
                          shiftStarts.current = []
                          setShiftTargets(gazeShiftTargets(window.innerWidth))
                          setNotice("")
                          setCapture("gaze-shifts")
                        }}
                      >
                        Eye shifts while turned
                      </button>
                      {shiftReport && <ShiftSummary report={shiftReport} />}
                      {calibration?.webcamTurnGain ? (
                        <button
                          type="button"
                          className={`eye-button mt-2 w-full ${EyeButtonStyles}`}
                          onClick={() => updateMovementCorrection()}
                        >
                          Remove turn correction
                        </button>
                      ) : null}
                      {benchmark?.turnGain &&
                      benchmark.calibration === activeCalibration &&
                      benchmark.presenceEpoch === presenceEpoch &&
                      !alignment &&
                      !projection?.changed &&
                      benchmark.offset.every(
                        (value, index) => value === offset[index]
                      ) ? (
                        <button
                          type="button"
                          className={`eye-button mt-2 w-full ${EyeButtonStyles}`}
                          disabled={!valid || !point}
                          onClick={() =>
                            updateMovementCorrection(benchmark.turnGain!)
                          }
                        >
                          Apply turn correction &amp; recheck
                        </button>
                      ) : null}
                      {benchmark && <MovementSummary benchmark={benchmark} />}
                    </>
                  )}
                  <div className={`remote-actions ${RemoteActionsStyles}`}>
                    {gazeButton}
                    {!fiveDotSetup && (
                      <>
                        <IconButton
                          label="Five-dot check"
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
                      </>
                    )}
                    {!fiveDotSetup && (
                      <IconButton
                        label="Learn head correction"
                        icon={Move3D}
                        disabled={!calibrationSignalReady}
                        onClick={() => setCapture("head")}
                      />
                    )}
                  </div>
                </div>
                {fiveDotSetup && (
                  <>
                    <div hidden={resultView !== "Adjust"}>
                      <AreaAccuracy
                        areas={alignment?.areas}
                        lastAttempt={lastRefinement}
                        repeatedCenterIssue={
                          lastCenterIssue !== null &&
                          lastCenterIssue.reason ===
                            lastRefinement?.centerIssue &&
                          lastCenterIssue.attempts > 1
                        }
                        comparison={areaComparison}
                        validation={validation}
                        expectedDots={validationRequirements.targetCount}
                        stale={
                          adjustedSinceValidation || previousTrackingSession
                        }
                        disabled={!valid || !point || !!projection?.changed}
                        restoreFiveDots={
                          (alignment?.areas &&
                            Object.keys(alignment.areas).length > 0) ||
                          offset.some((value) => value !== 0)
                            ? restoreFiveDotCalibration
                            : undefined
                        }
                        refine={(area) => {
                          setNotice("")
                          setRefiningArea(area)
                          setCapture("area")
                        }}
                      />
                    </div>
                    <div hidden={resultView !== "Check"}>
                      <details className={RemoteDetailsStyles}>
                        <summary>Accuracy checks</summary>
                        <div
                          className={`remote-actions flex-wrap ${RemoteActionsStyles}`}
                        >
                          <button
                            type="button"
                            className={`eye-button ${EyeButtonStyles}`}
                            disabled={!point || !valid}
                            onClick={() => setCapture("check")}
                          >
                            Three-dot check
                          </button>
                          <button
                            type="button"
                            className={EyeButtonStyles}
                            disabled={!valid}
                            onClick={() => setCapture("validate")}
                          >
                            Five-dot check
                          </button>
                          <button
                            type="button"
                            className={EyeButtonStyles}
                            disabled={!valid}
                            onClick={() => setCapture("detailed")}
                          >
                            Detailed check · 13 dots
                          </button>
                        </div>
                      </details>
                    </div>
                  </>
                )}
                <div hidden={resultView !== "Adjust"}>
                  <details className={RemoteDetailsStyles}>
                    <summary>Manual gaze adjustment</summary>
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
                  </details>
                  {fiveDotSetup && (
                    <HeadMovementCheckControls
                      applyCorrection={
                        movementReport?.candidate &&
                        !calibration.webcamTurnGain &&
                        !calibration.webcamDrift &&
                        !alignment &&
                        !projection?.changed &&
                        calibration.inputKind === "base-point"
                          ? () =>
                              updateMovementCorrection(
                                movementReport.candidate!
                              )
                          : undefined
                      }
                      removeCorrection={
                        calibration.webcamDrift
                          ? () => updateMovementCorrection()
                          : undefined
                      }
                      axis={movementAxis}
                      changeAxis={setMovementAxis}
                      start={() => setCapture("movement-check")}
                      disabled={!point || !valid}
                      result={movementReport}
                    />
                  )}
                </div>
                <div hidden={resultView !== "Tools"}>
                  {calibration && (
                    <CalibratedHeadRange calibration={calibration} />
                  )}
                </div>
              </>
            )}
            <div hidden={step !== 5 || resultView !== "Tools"}>
              <ScreenRecordingControls
                name="remote-eye-tracking"
                historyKind="remote"
                point={point}
                timestamp={observation?.timestamp}
                usable={valid && withinTrackingRange && !!point}
                invalidReason={remoteRecordingReason(
                  observation?.reason,
                  valid,
                  point,
                  withinTrackingRange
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
                width={screenGeometry.width}
                height={screenGeometry.height}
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
          Recording {recording.session ? "session" : "calibration"} ·{" "}
          {Math.floor(recording.elapsedMs / 1000)}s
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
          latest={latestReading}
          waitingMessage={pausedGazeLabel}
          requiredValidation={
            mode === "webcam" && pendingVerification && capture === "validate"
          }
          captureViewport={fiveDotSetup ? undefined : viewport}
          targets={
            capture === "gaze-shifts" ? shiftTargets : CHECK_TARGETS[capture]
          }
          startWithVideo={
            motionTest && recording.status === "idle"
              ? () => startRecording(true)
              : undefined
          }
          videoError={motionTest ? recording.error : undefined}
          {...checkInstructions(
            capture,
            refiningArea,
            movementAxis,
            centerHoldOptions,
            areaHoldOptions
          )}
          {...(motionTest &&
            recording.status === "recording" && {
              startButtonLabel: "Start with session recording",
            })}
          repairTargets={
            capture === "repair" ? PERSONAL_RESIDUAL_TARGETS : undefined
          }
          comfortableHold={capture === "check" || capture === "repair"}
          calibration={activeCalibration}
          onTargetEvent={
            capture === "gaze-shifts" || recording.status === "recording"
              ? (event) => {
                  if (
                    event.phase === "gaze-shifts" &&
                    event.status === "visible" &&
                    event.targetId !== null
                  ) {
                    shiftStarts.current[event.targetId] ??= event.atMs
                  }
                  if (recording.status === "recording") {
                    recording.target(event)
                  }
                }
              : undefined
          }
          capturePhase={CAPTURE_PHASES[capture]}
          onComplete={(samples, dimensions, attempts) => {
            finishCapture(samples, dimensions, attempts)
            setCapture(null)
          }}
          onCancel={() => {
            stopRecording("canceled", partialRecordingResults())
            setCapture(null)
            setNotice("Capture canceled.")
          }}
        />
      )}
      {showExperience && (
        <liveExperience.View
          key={openTool}
          sample={liveSample}
          point={projectedPoint}
          maxAge={previewAge}
          onClose={() => setOpenTool(null)}
        />
      )}
      {showGaze && !capture && !showExperience && (
        <GazeBubbleOverlay
          snapshotRef={gazeSnapshot}
          correction={
            activeCalibration
              ? {
                  onChange: (next) => setOffset(originalOffset(next)),
                  request: correctionRequest,
                }
              : undefined
          }
          stabilize={false}
          profile={fiveDotSetup ? "remote-webcam" : "remote-stable"}
          motion={recenterFixation ? undefined : cursorMotion}
          maxAgeMs={previewAge}
          point={recenterFixation?.point ?? point}
          timestamp={
            recenterFixation?.timestamp ?? liveSample?.timestamp ?? null
          }
          errorRadiusPx={bubbleError}
          size={bubbleSize}
          verified={accuracyVerified && !singleEye}
          resetKey={activeCalibration}
          trackingEpoch={fiveDotSetup ? tracker.webcamTrackingEpoch : undefined}
          offset={localOffset}
          markerClassName="remote-live-dot"
        />
      )}
    </main>
  )
}

function formatDrift(pixels: number | null) {
  return pixels === null ? "—" : Math.round(pixels)
}

function ShiftSummary({ report }: ShiftSummaryProps) {
  const { targets } = report
  const attempted = targets.reduce((sum, row) => sum + row.attempted, 0)
  const valid = targets.reduce((sum, row) => sum + row.raw.valid, 0)
  const accurate = targets.reduce((sum, row) => sum + row.raw.below100, 0)
  const small = targets.filter((row) => row.stepPx !== null && row.stepPx <= 41)
  const followed = small.filter(
    (row) =>
      row.cursor.responseErrorPx !== null &&
      row.cursor.responseErrorPx <= row.stepPx! * 0.35
  )
  if (!valid) {
    return (
      <p role="status">No valid settled estimates. Repeat the eye shifts.</p>
    )
  }
  return (
    <p role="status" className="mt-2 text-sm">
      Last eye shifts · {accurate}/{valid} settled estimates under 100 px ·{" "}
      {attempted - valid} missing · {followed.length}/{small.length} small
      cursor shifts matched
    </p>
  )
}

function MovementSummary({ benchmark }: MovementSummaryProps) {
  const complete = benchmark.targets.filter(
    (dot) => dot.coveredAxes.length === 6 && dot.driftP95Px !== null
  )
  return (
    <details className={RemoteDetailsStyles}>
      <summary>
        Last movement test · {complete.length}/{benchmark.targets.length} dots
        with all axes
      </summary>
      <p>
        Drift from still gaze in pixels · 95th percentile. Cursor uses replayed
        smoothing.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[285px] text-right text-xs tabular-nums">
          <thead>
            <tr>
              <th className="text-left">Dot</th>
              <th>Axes</th>
              <th>Valid</th>
              <th>Raw</th>
              <th>Cursor</th>
              <th>Return</th>
            </tr>
          </thead>
          <tbody>
            {benchmark.targets.map((dot) => (
              <tr key={dot.targetId} className="border-t border-[var(--line)]">
                <td className="py-2 text-left">{dot.targetId + 1}</td>
                <td>{dot.coveredAxes.length}/6</td>
                <td>
                  {dot.attempted
                    ? `${Math.round((100 * dot.valid) / dot.attempted)}%`
                    : "—"}
                </td>
                <td>{formatDrift(dot.driftP95Px)}</td>
                <td>{formatDrift(dot.cursorDriftP95Px)}</td>
                <td>{formatDrift(dot.returnDriftPx)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
