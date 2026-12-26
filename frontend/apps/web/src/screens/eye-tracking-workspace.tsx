import { HeatmapHistory } from "@/features/gaze-recording/heatmap-history"
import { ScreenRecordingControls } from "@/features/gaze-recording/screen-recording-controls"
import { assessValidation } from "@/features/tracking-calibration/validation-assessment"
import { cameraGeometryIdentity } from "@/features/tracking-calibration/camera-geometry"
import { useScreenGeometry } from "@/features/tracking-calibration/use-screen-geometry"
import type {
  ValidationMetrics,
  ValidationReading,
} from "@/features/tracking-calibration/validation-metrics.types"
import { evaluateValidation } from "@/features/tracking-calibration/validation-metrics"
import { useSessionAlignment } from "@/features/tracking-calibration/use-session-alignment"
import {
  RETURN_CHECK_TARGETS,
  PERSONAL_RESIDUAL_TARGETS,
  alignGazePoint,
  evaluatePersonalResidual,
  evaluateReturnCheck,
} from "@/features/tracking-calibration/session-alignment"
import { CalibrationProfileControls } from "@/features/tracking-calibration/calibration-profile-controls"
import { useSavedCalibration } from "@/features/tracking-calibration/use-calibration-profiles"
import { useCameraIdentity } from "@/features/tracking-calibration/use-camera-identity"
import type {
  CalibrationContext,
  CalibrationPayload,
} from "@/features/tracking-calibration/calibration-profiles.types"
import { TrialMenu } from "@/features/tracking-ui/trial-menu"
import { CoffeeBreak } from "@/features/tracking-ui/coffee-break"
import { useRemoteTheme } from "@/features/tracking-ui/use-remote-theme"
import { ThemeToggle } from "@/features/account/account-frame"
import "@/features/tracking-ui/wearable.css"
import {
  evaluateScreenValidation,
  screenValidationReadings,
} from "@/features/eye-tracking/calibration"
import { CalibrationDiagnostics } from "@/features/eye-tracking/calibration-diagnostics"
import type { DiagnosticReadingInput } from "@/features/eye-tracking/calibration-diagnostics.types"
import { fitCalibrationInWorker } from "@/features/eye-tracking/calibration-fit"
import {
  DEFAULT_GAZE_ORIENTATION,
  SAMPLE_GAZE_ORIENTATION,
} from "@/features/eye-tracking/calibration-orientation"
import { CalibrationOverlay } from "@/features/eye-tracking/calibration-overlay"
import { screenProfileFeatureVersion } from "@/features/eye-tracking/calibration-profile-adapter"
import type { CalibrationFitResult } from "@/features/eye-tracking/calibration-result.types"
import type { GazeOrientation } from "@/features/eye-tracking/calibration.types"
import { EyePreview } from "@/features/eye-tracking/components/eye-preview"
import type { ManualCornerMode } from "@/features/eye-tracking/components/eye-preview.types"
import { EyeTooltipLayer } from "@/features/eye-tracking/components/eye-tooltip-layer"
import { PipelinePreviews } from "@/features/eye-tracking/components/pipeline-previews"
import { SetupStepNavigation } from "@/features/eye-tracking/components/setup-step-navigation"
import { SetupStepPanel } from "@/features/eye-tracking/components/setup-step-panel"
import { SpherePreview } from "@/features/eye-tracking/components/sphere-preview"
import { getTrackerModelLockStatus } from "@/features/eye-tracking/eye-model"
import type {
  Calibration,
  CalibrationSample,
  FrameSettings,
  Point,
  Rect,
} from "@/features/eye-tracking/eye-tracking.types"
import { applyGazeOffset } from "@/features/eye-tracking/gaze-offset"
import { HeadControls } from "@/features/eye-tracking/head-tracking/head-controls"
import { HeadPreview } from "@/features/eye-tracking/head-tracking/head-preview"
import { useHeadTracking } from "@/features/eye-tracking/head-tracking/use-head-tracking"
import { LiveGazeOverlay } from "@/features/eye-tracking/live-gaze-overlay"
import { CalibrationControls } from "@/features/eye-tracking/steps/calibration-controls"
import { LiveControls } from "@/features/eye-tracking/steps/live-controls"
import { ModelControls } from "@/features/eye-tracking/steps/model-controls"
import { RegionControls } from "@/features/eye-tracking/steps/region-controls"
import { SourceControls } from "@/features/eye-tracking/steps/source-controls"
import { ThresholdControls } from "@/features/eye-tracking/threshold-controls"
import { useCalibratedGaze } from "@/features/eye-tracking/use-calibrated-gaze"
import { useGazeAdjustment } from "@/features/eye-tracking/use-gaze-adjustment"
import { useTracker } from "@/features/eye-tracking/use-tracker"
import type { TrackerController } from "@/features/eye-tracking/use-tracker.types"
import {
  SceneWorkspace,
  type SceneStatus,
} from "@/features/scene-eye-tracking/scene-workspace"
import { ArrowLeft, ArrowRight, Eye, ScanEye } from "lucide-react"
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  DualEyePreviewCardStyles,
  DualEyePreviewColumnStyles,
  DualEyeWorkspaceStyles,
  EyeAppStyles,
  EyeBottomBarStyles,
  EyeFormatsStyles,
  EyeLocalStyles,
  EyePreviewCardStyles,
  EyePreviewColumnStyles,
  EyePreviewStackStyles,
  EyeTitleRowStyles,
  EyeWorkspaceStyles,
  StatusLightStyles,
} from "../features/tracking-ui/layout-styles"
import {
  EyeButtonStyles,
  EyeDetailsStyles,
} from "../features/tracking-ui/control-styles"
import {
  EyeHeaderRightStyles,
  EyeHeaderStyles,
} from "../features/tracking-ui/head-tracking-styles"
import {
  EyeModelLockStatusStyles,
  EyePipelineDetailsStyles,
} from "../features/tracking-ui/camera-styles"
import type {
  EyeTrackingWorkspaceProps,
  SetupStepName,
} from "./eye-tracking-workspace.types"
const STEPS: readonly SetupStepName[] = [
  "Camera",
  "Eye region",
  "Eye model",
  "Head tracker",
  "Calibrate",
  "Live gaze",
]
const STEP_HELP: readonly string[] = [
  "Connect a USB camera or paste an MJPEG / video stream URL. Processing stays in this browser.",
  "Frame one eye. Keep the pupil’s full movement inside the box, with dark frame edges outside.",
  "Look left, right, up and down, then around the edges to build the eye model.",
  "Optional: connect a front camera. Calibration includes a short head-movement pass.",
  "Look at each dot until it pops, then follow the next one. Keep your face visible if head tracking is enabled.",
  "Check your gaze, validate accuracy, recalibrate, or export a result.",
]
const SCENE_STEPS = [
  "Camera",
  "Eye region",
  "Eye model",
  "Scene camera",
  "Calibration",
  "Live scene gaze",
] as const
const SCENE_STEP_HELP = [
  ...STEP_HELP.slice(0, 3),
  "Connect and orient the outward scene camera.",
  "Choose a hand, marker, or one-point reference to calibrate the scene.",
  "View, adjust, and record scene gaze.",
] as const
const EYE_NAMES = ["Left eye", "Right eye"] as const

function useEyeSetup(
  tracker: TrackerController,
  step: number,
  previewActive: boolean,
  clearCalibration: () => void,
  setNotice: (message: string) => void,
  onRegionChanged: () => void,
  onSourceChanged: () => void
) {
  const { configure, frame, settings, source, setPreviewMasksEnabled } = tracker
  const [corner, setCorner] = useState<Point | null>(null)
  const [manualCornerMode, setManualCornerMode] =
    useState<ManualCornerMode | null>(null)
  const [pipelineOpen, setPipelineOpen] = useState(false)
  const [thresholdViewOpen, setThresholdViewOpen] = useState(false)
  const cornerMode =
    step === 2 && settings.format === "classic" && !settings.locked
      ? (manualCornerMode ?? (settings.corners ? "edit" : "create"))
      : null
  useEffect(() => {
    setPreviewMasksEnabled(
      previewActive &&
        !!source &&
        (thresholdViewOpen || (pipelineOpen && step >= 2))
    )
  }, [
    pipelineOpen,
    previewActive,
    setPreviewMasksEnabled,
    source,
    step,
    thresholdViewOpen,
  ])
  const update = useCallback(
    (next: Partial<FrameSettings>) => {
      configure(next)
      clearCalibration()
    },
    [configure, clearCalibration]
  )
  function resetCorners() {
    setCorner(null)
    setManualCornerMode(null)
  }
  function resetSource() {
    resetCorners()
    onSourceChanged()
  }
  function chooseRegion(roi: Rect) {
    if (
      roi.x === settings.roi.x &&
      roi.y === settings.roi.y &&
      roi.width === settings.roi.width &&
      roi.height === settings.roi.height
    ) {
      return
    }
    update({ roi, corners: null })
    resetCorners()
    onRegionChanged()
  }
  function chooseCorner(point: Point) {
    if (!corner) {
      setCorner(point)
      setNotice("")
      return
    }
    if (Math.hypot(point[0] - corner[0], point[1] - corner[1]) < 12) {
      setNotice("Place the corners farther apart.")
      return
    }
    update({ corners: [corner, point] })
    setCorner(null)
    setManualCornerMode("edit")
  }
  function changeCornerMode(mode: ManualCornerMode) {
    if (mode === "edit" && !settings.corners) {
      return
    }
    setCorner(null)
    setNotice("")
    setManualCornerMode(mode)
  }
  return {
    tracker,
    corner,
    cornerMode,
    resetCorners,
    resetSource,
    chooseRegion,
    chooseCorner,
    changeCornerMode,
    setCorner,
    update,
    pipelineOpen,
    setPipelineOpen,
    setThresholdViewOpen,
    modelLockStatus: getTrackerModelLockStatus(
      settings,
      tracker.dimensions,
      frame?.model ?? null
    ),
  }
}

export function EyeTrackingWorkspace({
  sceneMode = false,
}: EyeTrackingWorkspaceProps) {
  const steps = sceneMode ? SCENE_STEPS : STEPS
  const stepHelp = sceneMode ? SCENE_STEP_HELP : STEP_HELP
  const [sceneStatus, setSceneStatus] = useState<SceneStatus>({
    connected: false,
    calibrated: false,
  })
  const [startupProfiles, setStartupProfiles] = useState<HTMLDivElement | null>(
    null
  )
  const [eyeRevision, setEyeRevision] = useState(0)
  const [diagnostics] = useState(() => new CalibrationDiagnostics())
  const [diagnosticsAvailable, setDiagnosticsAvailable] = useState(false)
  const recordDiagnosticReading = useCallback(
    (reading: DiagnosticReadingInput) => {
      diagnostics.recordReading(reading)
      setDiagnosticsAvailable(true)
    },
    [diagnostics]
  )
  const pendingFit = useRef<AbortController | null>(null)
  const [fitting, setFitting] = useState(false)
  useEffect(() => () => pendingFit.current?.abort(), [])
  const screenGeometry = useScreenGeometry()
  const [sceneActions, setSceneActions] = useState<HTMLDivElement | null>(null)
  const [dual, setDual] = useState(false)
  const tracker = useTracker()
  const secondary = useTracker(dual, "second-eye")
  const appearance = useRemoteTheme()
  const secondTracker = dual ? secondary : undefined
  const { settings, configure, source, frame } = tracker
  const head = useHeadTracking(
    !sceneMode && !dual && (!!source || settings.locked)
  )
  const [orientation, setOrientation] = useState<GazeOrientation>(
    DEFAULT_GAZE_ORIENTATION
  )
  let activeOrientation = orientation
  if (source?.kind === "sample") {
    activeOrientation = SAMPLE_GAZE_ORIENTATION
  }
  const [step, setStep] = useState(0)
  const cameraGuide = sceneMode
    ? "Choose your eye camera first. We’ll set up the scene camera next."
    : "Choose your camera to preview your eye."
  const standby = step === 0 && !source && !secondTracker?.source
  const previewWorkspace = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const workspace = previewWorkspace.current
    if (!dual || !workspace) {
      return
    }
    workspace.scrollTop = 0
    for (const panel of workspace.querySelectorAll(
      ".eye-preview-column, .eye-controls-body"
    )) {
      panel.scrollTop = 0
    }
  }, [dual, step])
  const [regionStepComplete, setRegionStepComplete] = useState(false)
  const [calibration, setCalibration] = useState<Calibration | null>(null)
  const [previewCandidate, setPreviewCandidate] = useState<Calibration | null>(
    null
  )
  const [validation, setValidation] = useState<number | null>(null)
  const [validationMetrics, setValidationMetrics] =
    useState<ValidationMetrics | null>(null)
  const [capture, setCapture] = useState<
    "calibration" | "validation" | "check" | "repair" | null
  >(null)
  const [focusCorrection, setFocusCorrection] = useState(false)
  const [focus, setFocus] = useState(false)
  const [notice, setNotice] = useState("")
  const [savedGazeGrid, setSavedGazeGrid] = useState<CalibrationSample[]>([])
  const [retryHeadPass, setRetryHeadPass] = useState(false)
  const resetCalibrationState = useCallback(() => {
    setEyeRevision((revision) => revision + 1)
    setFitting(false)
    setCalibration(null)
    setPreviewCandidate(null)
    setValidation(null)
    setValidationMetrics(null)
    setCapture(null)
    setFocus(false)
    setNotice("")
    setSavedGazeGrid([])
    setRetryHeadPass(false)
    setDiagnosticsAvailable(false)
  }, [])
  const clearCalibration = useCallback(() => {
    pendingFit.current?.abort()
    diagnostics.clear()
    resetCalibrationState()
  }, [diagnostics, resetCalibrationState])
  const modelsLocked = settings.locked && (!dual || secondary.settings.locked)
  const camerasConnected = !!source && (!dual || !!secondary.source)
  if (dual && step >= 3 && !modelsLocked) {
    setStep(camerasConnected ? 2 : 0)
    resetCalibrationState()
  } else if (calibration && !modelsLocked) {
    resetCalibrationState()
  }
  useEffect(() => {
    if (!modelsLocked) {
      pendingFit.current?.abort()
      diagnostics.clear()
    }
  }, [modelsLocked, diagnostics])
  const primaryGeometry = cameraGeometryIdentity(source, tracker.dimensions)
  const secondaryGeometry = cameraGeometryIdentity(
    secondary.source,
    secondary.dimensions
  )
  const measuredGeometry =
    dual && secondaryGeometry
      ? JSON.stringify([primaryGeometry, secondaryGeometry])
      : primaryGeometry
  const [calibrationGeometry, setCalibrationGeometry] =
    useState(measuredGeometry)
  const geometry = measuredGeometry ?? calibrationGeometry
  if (calibrationGeometry !== geometry) {
    setCalibrationGeometry(geometry)
    resetCalibrationState()
  }
  useEffect(() => {
    pendingFit.current?.abort()
    diagnostics.clear()
  }, [diagnostics, geometry])
  function onRegionChanged() {
    setStep(1)
    setRegionStepComplete(false)
  }
  function onSourceChanged() {
    head.stop()
    clearCalibration()
    setRegionStepComplete(false)
  }
  const firstSetup = useEyeSetup(
    tracker,
    step,
    !sceneMode || step < 3,
    clearCalibration,
    setNotice,
    onRegionChanged,
    onSourceChanged
  )
  const secondSetup = useEyeSetup(
    secondary,
    step,
    dual && (!sceneMode || step < 3),
    clearCalibration,
    setNotice,
    onRegionChanged,
    onSourceChanged
  )
  const eyeSetups = dual ? [firstSetup, secondSetup] : [firstSetup]
  // Opening the first USB feed can reveal labels and IDs in this browser.
  const devices = tracker.devices.some((device) => device.deviceId)
    ? tracker.devices
    : secondary.devices
  function changeCameraCount(next: boolean) {
    if (dual === next) {
      return
    }
    if (!next) {
      secondary.stop()
    }
    secondSetup.resetSource()
    setDual(next)
  }
  const usable = eyeSetups.every(
    ({ tracker: eye }) =>
      !!eye.frame?.detection.ellipse &&
      (eye.settings.format === "classic" ||
        eye.frame.detection.tracking === "tracking")
  )
  const modelLockStatus =
    eyeSetups.find((setup) => !setup.modelLockStatus.ready)?.modelLockStatus ??
    firstSetup.modelLockStatus
  const autoLockRig =
    sceneMode &&
    dual &&
    sceneStatus.measuredRig &&
    sceneStatus.measuredEyesReady &&
    step === 2 &&
    regionStepComplete &&
    modelLockStatus.ready &&
    settings.format === "spatial"
  useEffect(() => {
    if (!autoLockRig) {
      return
    }
    if (!settings.locked) {
      configure({ locked: true }, false)
    }
    if (!secondary.settings.locked) {
      secondary.configure({ locked: true }, false)
    }
  }, [autoLockRig, settings.locked, configure, secondary])
  if (autoLockRig && modelsLocked) {
    setStep(4)
  }
  const gazeReading = useCalibratedGaze({
    calibration: modelsLocked ? calibration : null,
    eye: tracker.latest,
    secondEye: secondTracker?.latest,
    head: head.latest,
    headHistory: head.history,
    onDiagnosticReading: recordDiagnosticReading,
  })
  const { offset, setOffset } = useGazeAdjustment(calibration)
  const { alignment, setAlignment } = useSessionAlignment(calibration)
  const cameraIdentity = useCameraIdentity(
    source?.deviceId ?? source?.url ?? ""
  )
  const secondCameraIdentity = useCameraIdentity(
    secondTracker?.source?.deviceId ?? secondTracker?.source?.url ?? ""
  )
  const secondEyeModel = secondTracker?.frame?.model
  const headDeviceId =
    head.stream?.getVideoTracks()[0]?.getSettings().deviceId ?? ""
  const headIdentity = useCameraIdentity(
    head.enabled ? headDeviceId : "eye-only"
  )
  const headCaptureSize =
    head.enabled && head.captureSize
      ? `${head.captureSize.width}x${head.captureSize.height}`
      : undefined
  const eyeCaptureSize =
    source?.captureSize?.width === tracker.dimensions.width &&
    source.captureSize.height === tracker.dimensions.height
      ? undefined
      : source?.captureSize
  let eyeModelKey = ""
  if (frame?.model?.ready && settings.locked) {
    eyeModelKey = JSON.stringify({
      center: frame.model.center,
      radius: frame.model.radius,
    })
  }
  const profileContext = useMemo<CalibrationContext | null>(() => {
    if (
      sceneMode ||
      source?.kind === "sample" ||
      source?.kind === "video" ||
      !eyeModelKey ||
      !cameraIdentity ||
      (dual && (!secondCameraIdentity || !secondEyeModel?.ready)) ||
      !headIdentity ||
      tracker.dimensions.width <= 0 ||
      !modelsLocked
    ) {
      return null
    }
    return {
      version: 1,
      tracker: "screen",
      featureVersion: screenProfileFeatureVersion(dual, head.enabled),
      cameraIdentity,
      width: tracker.dimensions.width,
      height: tracker.dimensions.height,
      inputTransform: JSON.stringify(tracker.transform),
      outputSpace: "screen",
      screenAspect: screenGeometry.aspectRatio,
      setupKey: JSON.stringify({
        eyeModel: eyeModelKey,
        captureSize: eyeCaptureSize,
        viewport: [screenGeometry.width, screenGeometry.height],
        format: settings.format,
        roi: settings.roi,
        corners: settings.corners,
        fov: settings.fov,
        radius: settings.radiusMm,
        orientation: activeOrientation,
        headIdentity,
        headCaptureSize,
        headTransform: head.enabled ? head.transform : null,
        ...(secondTracker && secondEyeModel
          ? {
              secondEye: {
                cameraIdentity: secondCameraIdentity,
                dimensions: secondTracker.dimensions,
                captureSize: secondTracker.source?.captureSize,
                transform: secondTracker.transform,
                settings: secondTracker.settings,
                center: secondEyeModel.center,
                radius: secondEyeModel.radius,
              },
            }
          : {}),
      }),
      geometryId: null,
    }
  }, [
    sceneMode,
    source?.kind,
    eyeCaptureSize,
    screenGeometry.width,
    screenGeometry.height,
    screenGeometry.aspectRatio,
    cameraIdentity,
    dual,
    modelsLocked,
    secondCameraIdentity,
    secondEyeModel,
    secondTracker,
    eyeModelKey,
    headIdentity,
    headCaptureSize,
    tracker.dimensions,
    tracker.transform,
    settings,
    activeOrientation,
    head.enabled,
    head.transform,
  ])
  const profilePayload = useMemo<CalibrationPayload | null>(
    () => (calibration ? { kind: "screen", model: calibration } : null),
    [calibration]
  )
  const profiles = useSavedCalibration({
    context: profileContext,
    payload: profilePayload,
    offset,
    alignment,
    ready: camerasConnected && modelsLocked,
    disabled: !!capture || fitting || sceneMode,
    loadIssue: (payload) =>
      payload.kind === "screen" && !!payload.model.binocular !== dual
        ? "Select the same number of eye cameras used for this profile."
        : "",
    onIncompatible: clearCalibration,
    onLoaded: (payload, savedOffset, savedAlignment) => {
      if (payload.kind !== "screen") {
        return
      }
      setPreviewCandidate(null)
      setCalibration(payload.model)
      setOffset(savedOffset, payload.model)
      setAlignment(savedAlignment, payload.model)
      setValidation(null)
      setValidationMetrics(null)
      setSavedGazeGrid([])
      setRetryHeadPass(false)
      setStep(5)
    },
  })
  const screenPoint = applyGazeOffset(
    alignGazePoint(gazeReading.point, alignment),
    offset
  )
  const onscreen = screenPoint && screenPoint.every((v) => v >= 0 && v <= 1)
  let allowed = [
    true,
    camerasConnected,
    regionStepComplete && camerasConnected,
    !dual && modelsLocked && camerasConnected,
    modelsLocked &&
      camerasConnected &&
      (dual || !head.enabled || head.status === "tracking"),
    !!calibration && camerasConnected && modelsLocked,
  ]
  if (sceneMode) {
    allowed = [
      true,
      camerasConnected,
      regionStepComplete && camerasConnected,
      modelsLocked && camerasConnected,
      modelsLocked && camerasConnected && sceneStatus.connected,
      modelsLocked &&
        camerasConnected &&
        sceneStatus.connected &&
        sceneStatus.calibrated,
    ]
  }
  let eyeDeviceId = ""
  if (source?.kind === "camera") {
    const activeCamera = tracker.devices.find(
      (device) => device.label === source.name
    )
    eyeDeviceId = source.deviceId || activeCamera?.deviceId || ""
  }
  let continueDisabled = false
  if (step === 0) {
    continueDisabled = !camerasConnected
  } else if (step === 2) {
    continueDisabled =
      !modelLockStatus.ready ||
      !!(sceneMode && sceneStatus.measuredRig && !sceneStatus.measuredEyesReady)
  } else if (step === 3) {
    continueDisabled = head.enabled && head.status !== "tracking"
  }
  const headRangeSupported = gazeReading.status !== "head-outside-range"
  let focusTitle = "Gaze outside this view"
  let stepDescription = stepHelp[step]
  if (dual && step === 0) {
    stepDescription =
      "Connect the camera facing your left eye, then connect the one facing your right eye."
  } else if (dual && step === 1) {
    stepDescription =
      "Frame each eye separately. Keep the pupil’s full movement inside each box."
  } else if (dual && step === 4 && !sceneMode) {
    stepDescription =
      "Follow the dots with both eyes. One calibration covers your near and far viewing positions."
  }
  if (!screenPoint || !headRangeSupported) {
    focusTitle = gazeReading.message
  } else if (onscreen) {
    focusTitle = "Look around."
  }
  if (step === 2 && settings.format === "classic") {
    stepDescription =
      "Create two eye-corner points, then use Edit to adjust their spacing."
  }
  const go = (index: number) => {
    if (allowed[index]) {
      setStep(index)
      setNotice("")
    }
  }
  const finishCapture = useCallback(
    async (samples: CalibrationSample[], attempts?: ValidationReading[]) => {
      if (capture === "repair" && calibration) {
        setCapture(null)
        const repaired = evaluatePersonalResidual(
          attempts?.length
            ? attempts
            : screenValidationReadings(calibration, samples),
          { width: window.innerWidth, height: window.innerHeight },
          !!profileContext
        )
        if (!repaired.alignment) {
          setNotice(repaired.issue)
          return
        }
        setAlignment(repaired.alignment)
        setOffset([0, 0])
        setValidation(null)
        setValidationMetrics(null)
        setNotice("Grid repaired · validate before use")
        return
      }
      if (capture === "check" && calibration) {
        setCapture(null)
        const currentReadings = attempts?.length
          ? attempts.map((reading) => ({
              ...reading,
              point: applyGazeOffset(
                alignGazePoint(reading.point, alignment),
                offset
              ),
            }))
          : screenValidationReadings(calibration, samples, offset, alignment)
        const viewport = {
          width: window.innerWidth,
          height: window.innerHeight,
        }
        const baselineMetrics = evaluateValidation(currentReadings, viewport)
        const checked = evaluateReturnCheck(currentReadings, viewport)
        if (!checked.offset || checked.metrics.rmsPixels === null) {
          setValidation(null)
          setValidationMetrics(baselineMetrics)
          setNotice(checked.issue)
          return
        }
        const correctedOffset: Point = [
          offset[0] + checked.offset[0],
          offset[1] + checked.offset[1],
        ]
        if (correctedOffset.some((value) => Math.abs(value) > 1)) {
          setValidation(null)
          setValidationMetrics(baselineMetrics)
          setNotice("Correction is outside the supported range. Recalibrate.")
          return
        }
        setOffset(correctedOffset)
        setValidationMetrics(checked.metrics)
        const assessment = assessValidation(
          checked.metrics,
          { width: window.innerWidth, height: window.innerHeight },
          3,
          4
        )
        setValidation(
          assessment.status === "checked" ? checked.metrics.rmsPixels : null
        )
        setNotice(assessment.message)
        setStep(5)
        return
      }
      if (capture === "validation" && calibration) {
        setCapture(null)
        const measured = attempts?.length
          ? evaluateValidation(
              attempts.map((reading) => ({
                ...reading,
                point: applyGazeOffset(
                  alignGazePoint(reading.point, alignment),
                  offset
                ),
              })),
              { width: window.innerWidth, height: window.innerHeight }
            )
          : evaluateScreenValidation(
              calibration,
              samples,
              { width: window.innerWidth, height: window.innerHeight },
              offset,
              alignment
            )
        setValidationMetrics(measured)
        const assessment = assessValidation(
          measured,
          { width: window.innerWidth, height: window.innerHeight },
          5
        )
        setValidation(
          assessment.status === "checked" ? measured.rmsPixels : null
        )
        setNotice(assessment.message)
        setStep(5)
        return
      }
      pendingFit.current?.abort()
      const controller = new AbortController()
      pendingFit.current = controller
      setFitting(true)
      const request = {
        samples,
        orientation: activeOrientation,
        screenAspectRatio: window.innerWidth / window.innerHeight,
      }
      const attempt = diagnostics.startFit(request)
      setDiagnosticsAvailable(true)
      let result: CalibrationFitResult
      try {
        result = await fitCalibrationInWorker(request, controller.signal)
      } catch (error) {
        if (controller.signal.aborted) {
          diagnostics.finishFit(attempt, null, "Calibration cancelled.")
          return
        }
        let message = "Calibration failed. Please retry."
        if (error instanceof Error) {
          message = error.message
        }
        diagnostics.finishFit(attempt, null, message)
        setNotice(message)
        setCapture(null)
        setFitting(false)
        pendingFit.current = null
        return
      }
      if (controller.signal.aborted) {
        return
      }
      diagnostics.finishFit(attempt, result)
      pendingFit.current = null
      setCapture(null)
      setFitting(false)
      setRetryHeadPass(false)
      if (!result.calibration) {
        setNotice(result.issue?.message ?? "Calibration could not be fitted.")
        return
      }
      if (result.issue && calibration) {
        setPreviewCandidate(result.calibration)
        setSavedGazeGrid(samples.slice(0, 9))
        setNotice(
          "Previous calibration retained. The new fit is available as an unverified preview."
        )
        return
      }
      setPreviewCandidate(null)
      setCalibration(result.calibration)
      setSavedGazeGrid(samples.slice(0, 9))
      setValidation(null)
      setValidationMetrics(null)
      setStep(5)
      setCapture("validation")
      if (result.issue) {
        setNotice(`Unverified eye-only preview. ${result.issue.message}`)
      } else {
        setNotice("Calibration saved for this session.")
      }
    },
    [
      capture,
      calibration,
      activeOrientation,
      diagnostics,
      offset,
      alignment,
      profileContext,
      setAlignment,
      setOffset,
    ]
  )
  const canRetryHead =
    head.enabled &&
    savedGazeGrid.length === 9 &&
    savedGazeGrid.every(
      (sample) => !!sample.headPose && sample.feature.every(Number.isFinite)
    )
  function retryHeadCalibration(): void {
    setFocus(false)
    setNotice("")
    setRetryHeadPass(true)
    setCapture("calibration")
  }
  useEffect(() => {
    const resized = () => {
      if (!calibration && !capture && !focus) {
        return
      }
      setStep((current) => Math.min(current, 4))
      clearCalibration()
      setNotice("Window size changed. Calibrate again for this view.")
    }
    window.addEventListener("resize", resized)
    return () => window.removeEventListener("resize", resized)
  }, [calibration, capture, focus, clearCalibration])
  function exportResult() {
    if (!frame && !diagnosticsAvailable) {
      return
    }
    const data = {
      format: settings.format === "classic" ? "Eye Tracker 1" : "Eye Tracker 2",
      simulated: source?.kind === "sample",
      timestamp: new Date().toISOString(),
      coordinates:
        "camera: +x right, +y down, +z away; screen: normalized viewport",
      settings,
      pupil: frame?.detection.ellipse ?? null,
      eyeModel: frame?.model ?? null,
      gaze: frame?.gaze ?? null,
      screenPosition: screenPoint,
      gazeOffset: offset,
      sessionAlignment: alignment,
      calibration,
      headPose: head.latest.current,
      validationErrorPixels: validation,
      validationMetrics,
      headCameraTransform: head.transform,
      eyeCameraOrientation: activeOrientation,
      eyeSourceKind: source?.kind ?? null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      diagnostics: diagnostics.snapshot(),
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
    )
    const a = document.createElement("a")
    a.href = url
    a.download = "gazecore-v2-result.json"
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <main
      data-theme={appearance.theme}
      data-step={step}
      className={
        sceneMode
          ? `eye-app ${EyeAppStyles} scene-mode`
          : `eye-app ${EyeAppStyles} screen-mode`
      }
    >
      <EyeTooltipLayer />
      <header className={`eye-header ${EyeHeaderStyles}`}>
        <TrialMenu current={sceneMode ? "scene" : "screen"} />
        <div className={`eye-header-right ${EyeHeaderRightStyles}`}>
          {sceneMode && <div ref={setSceneActions} />}
          <ThemeToggle {...appearance} />
          <span className={`eye-local ${EyeLocalStyles}`}>
            <span className={`status-light ${StatusLightStyles} on`} />
            On-device processing
          </span>
        </div>
      </header>
      <div className="studio-navigation">
        <div className={`eye-title-row ${EyeTitleRowStyles}`}>
          <div className="sr-only">
            <h1>
              {sceneMode ? "Scene camera eye tracking" : "Screen eye tracking"}
            </h1>
          </div>
          <div
            className={`eye-formats ${EyeFormatsStyles}`}
            aria-label="Tracker format"
          >
            {(["classic", "spatial"] as const).map((format, i) => (
              <button
                key={format}
                aria-label={`Eye Tracker ${i + 1}: ${i === 0 ? "Manual" : "Auto"} tracking`}
                title={i === 0 ? "Manual eye model" : "Automatic eye model"}
                aria-pressed={settings.format === format}
                onClick={() => {
                  if (format === settings.format) {
                    return
                  }
                  firstSetup.update({ format })
                  secondary.configure({ format })
                  setStep(0)
                  setRegionStepComplete(false)
                  eyeSetups.forEach((setup) => setup.resetCorners())
                }}
              >
                {i === 0 ? (
                  <Eye size={16} aria-hidden="true" />
                ) : (
                  <ScanEye size={16} aria-hidden="true" />
                )}
                <span>{i === 0 ? "Manual" : "Auto"}</span>
              </button>
            ))}
          </div>
        </div>
        <SetupStepNavigation
          steps={steps}
          activeStep={step}
          completedSteps={
            new Set(
              allowed.flatMap((canSelect, index) =>
                canSelect && index < step ? [index] : []
              )
            )
          }
          availableSteps={
            new Set(
              allowed.flatMap((canSelect, index) => (canSelect ? [index] : []))
            )
          }
          onSelectStep={go}
        />
      </div>
      {sceneMode && (
        <SceneWorkspace
          tracker={tracker}
          secondTracker={secondTracker}
          availableSecondTracker={secondary}
          startupProfiles={startupProfiles}
          sceneActions={sceneActions}
          onEnableRigCameras={() => {
            changeCameraCount(true)
            setStep(0)
          }}
          onFitWearer={() => {
            configure({ format: "spatial" })
            secondary.configure({ format: "spatial" })
            setRegionStepComplete(true)
            setStep(2)
          }}
          onRestoreCameraCount={(binocular) => {
            if (!binocular && dual) {
              secondary.stop()
            }
            setDual(binocular)
            setRegionStepComplete(true)
          }}
          step={step - 3}
          onStepChange={(next) => setStep(next + 3)}
          onStatus={setSceneStatus}
          eyeRevision={eyeRevision}
        />
      )}
      <div
        className={`eye-workspace ${EyeWorkspaceStyles} ${dual ? DualEyeWorkspaceStyles : ""}`}
        ref={previewWorkspace}
        hidden={sceneMode && step >= 3}
      >
        <section
          className={`eye-preview-column ${dual ? DualEyePreviewColumnStyles : EyePreviewColumnStyles}`}
          aria-label="Eye preview and tuning"
          data-standby={standby || undefined}
        >
          {standby && (
            <div className="camera-standby">
              <CoffeeBreak />
              <h2>
                Connect your <em>{sceneMode ? "glasses" : "eye camera"}</em>
              </h2>
              <span className="camera-guide">
                {dual ? "Choose a camera for each eye." : cameraGuide}
              </span>
            </div>
          )}
          {eyeSetups.map((setup, index) => {
            const eye = setup.tracker
            const threshold = (!dual || eye.source) && (
              <ThresholdControls
                tracker={eye}
                update={setup.update}
                compact={dual}
              />
            )
            const preview = (
              <div
                className={`eye-preview-card ${dual ? DualEyePreviewCardStyles : EyePreviewCardStyles} ${eye.source ? "has-source" : "is-empty"}`}
              >
                <EyePreview
                  tracker={eye}
                  compact={dual}
                  cameraLabel={dual ? `${EYE_NAMES[index]} camera` : undefined}
                  showModel={step >= 2}
                  selectRegion={step === 1}
                  cornerMode={setup.cornerMode}
                  pendingCorner={setup.corner}
                  onRegion={setup.chooseRegion}
                  onCorner={setup.chooseCorner}
                  onCornerModeChange={setup.changeCornerMode}
                  onMoveCorners={(corners) => setup.update({ corners })}
                  onMovePendingCorner={setup.setCorner}
                  onEditRegion={() => {
                    setStep(1)
                    setNotice("")
                  }}
                  onThresholdViewChange={setup.setThresholdViewOpen}
                  transformDisabled={sceneStatus.recording}
                  onTransformChange={() => {
                    setup.resetSource()
                    setStep(1)
                    setNotice(
                      "Camera orientation changed. Select the eye region and rebuild the eye model."
                    )
                  }}
                />
                <details
                  className={`eye-details ${EyeDetailsStyles} eye-pipeline-details ${EyePipelineDetailsStyles}`}
                  hidden={!eye.source || step < 2}
                  onToggle={(event) =>
                    setup.setPipelineOpen(event.currentTarget.open)
                  }
                >
                  <summary>
                    {eye.settings.format === "spatial"
                      ? "Threshold comparison"
                      : "Pupil segmentation"}
                    <span>
                      {eye.frame?.detection.ellipse
                        ? Math.round(
                            eye.frame.detection.ellipse.confidence * 100
                          ) + "% fit"
                        : "No pupil"}
                    </span>
                  </summary>
                  {setup.pipelineOpen && eye.source && step >= 2 && (
                    <PipelinePreviews frame={eye.frame} />
                  )}
                </details>
              </div>
            )
            return dual ? (
              <div className={EyePreviewStackStyles} key={index}>
                {preview}
                {threshold}
              </div>
            ) : (
              <Fragment key={index}>
                {threshold}
                {preview}
              </Fragment>
            )
          })}
        </section>
        {(!sceneMode || step < 3) && (
          <SetupStepPanel
            stepName={steps[step]}
            description={stepDescription}
            error={tracker.error || secondTracker?.error}
            message={notice}
          >
            {sceneMode && (
              <div ref={setStartupProfiles} className="empty:hidden" />
            )}
            {step === 0 && (
              <HeatmapHistory
                kind={sceneMode ? "scene" : "screen"}
                log={null}
                background={null}
                ready={false}
                fallbackWidth={screenGeometry.width || 640}
                fallbackHeight={screenGeometry.height || 480}
              />
            )}
            {previewCandidate && (
              <button
                className={`eye-button ${EyeButtonStyles} secondary`}
                onClick={() => {
                  setCalibration(previewCandidate)
                  setPreviewCandidate(null)
                  setValidation(null)
                  setValidationMetrics(null)
                  setNotice("Unverified preview · accuracy needs checking")
                  setStep(5)
                }}
              >
                Use unverified preview
              </button>
            )}
            {head.enabled && step !== 3 && !capture && !focus && (
              <HeadPreview head={head} inline />
            )}
            {step === 0 && (
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Eye camera count"
              >
                {[false, true].map((two) => (
                  <button
                    key={String(two)}
                    type="button"
                    className={`eye-button ${EyeButtonStyles} ${dual === two ? "primary" : "secondary"}`}
                    aria-pressed={dual === two}
                    disabled={sceneStatus.recording}
                    onClick={() => changeCameraCount(two)}
                  >
                    {two ? "Two cameras" : "Single camera"}
                  </button>
                ))}
              </div>
            )}
            {dual && step === 2 && (
              <figure className="mx-auto mb-4 grid w-full max-w-64 grid-cols-2 gap-3">
                <figcaption className="col-span-2 text-center text-xs text-[var(--dim)]">
                  {sceneStatus.eyeGeometry
                    ? "Eye directions in scene-camera axes"
                    : "Individual eye camera views"}
                </figcaption>
                {eyeSetups.map(({ tracker: eye }, index) => (
                  <SpherePreview
                    key={EYE_NAMES[index]}
                    eye={EYE_NAMES[index]}
                    frame={eye.frame}
                    pose={
                      index === 0
                        ? sceneStatus.eyeGeometry?.first
                        : sceneStatus.eyeGeometry?.second
                    }
                    eyeReflected={
                      index === 0
                        ? sceneStatus.eyeGeometry?.reflections?.first
                        : sceneStatus.eyeGeometry?.reflections?.second
                    }
                    sceneReflected={sceneStatus.eyeGeometry?.reflections?.scene}
                  />
                ))}
              </figure>
            )}
            {step < 3 &&
              eyeSetups.map(
                (
                  { tracker: eye, resetSource, chooseRegion, corner, update },
                  index
                ) => {
                  const other = index === 0 ? secondTracker : tracker
                  const label = dual ? EYE_NAMES[index] : undefined
                  const roles = sceneMode
                    ? (["scene-eye", "scene-second-eye"] as const)
                    : (["eye", "second-eye"] as const)
                  let controls
                  if (step === 0) {
                    controls = (
                      <SourceControls
                        tracker={eye}
                        devices={dual ? devices : undefined}
                        excludedDeviceId={
                          dual
                            ? [
                                other?.source?.deviceId ?? "",
                                sceneStatus.deviceId ?? "",
                              ]
                            : sceneStatus.deviceId
                        }
                        excludedUrls={
                          dual
                            ? [
                                other?.source?.url ?? "",
                                sceneStatus.url ?? "",
                              ].filter(Boolean)
                            : undefined
                        }
                        label={label ? `${label} camera` : undefined}
                        role={roles[index]}
                        disabled={!!other?.busy || (index === 1 && !source)}
                        resetSource={resetSource}
                      />
                    )
                  } else if (step === 1) {
                    controls = (
                      <RegionControls
                        tracker={eye}
                        chooseRegion={chooseRegion}
                      />
                    )
                  } else {
                    controls = (
                      <ModelControls
                        tracker={eye}
                        showPreview={!dual}
                        corner={corner}
                        update={update}
                        setNotice={setNotice}
                      />
                    )
                  }
                  return dual ? (
                    <fieldset className="grid min-w-0 gap-2" key={index}>
                      <legend className="mb-2 text-sm font-medium">
                        {label}
                      </legend>
                      {controls}
                    </fieldset>
                  ) : (
                    <Fragment key={index}>{controls}</Fragment>
                  )
                }
              )}
            {step === 3 && !dual && (
              <HeadControls
                head={head}
                devices={tracker.devices}
                eyeDeviceId={eyeDeviceId}
                simulated={source?.kind === "sample"}
                onConfigurationChange={clearCalibration}
                onSkip={() => {
                  head.stop()
                  clearCalibration()
                  setStep(4)
                }}
              />
            )}
            {(step === 4 || step === 5) && !sceneMode && (
              <CalibrationProfileControls
                controller={profiles}
                sceneLabels={false}
              />
            )}
            {step === 4 && canRetryHead && (
              <button
                className={`eye-button ${EyeButtonStyles} secondary`}
                disabled={head.status !== "tracking"}
                onClick={retryHeadCalibration}
              >
                Resume head movements from saved gaze dots
              </button>
            )}
            {step === 4 && (
              <CalibrationControls
                usable={usable}
                locked={modelsLocked}
                headReady={!head.enabled || head.status === "tracking"}
                headEnabled={head.enabled}
                onExportDiagnostics={
                  diagnosticsAvailable ? exportResult : undefined
                }
                orientation={activeOrientation}
                onOrientationChange={(next) => {
                  clearCalibration()
                  setOrientation(next)
                }}
                onStart={() => {
                  setPreviewCandidate(null)
                  setNotice("")
                  setRetryHeadPass(false)
                  setCapture("calibration")
                }}
              />
            )}
            {step === 5 && (
              <LiveControls
                tracker={tracker}
                calibration={calibration}
                screenPoint={screenPoint}
                validation={
                  gazeReading.status === "tracking" ? validation : null
                }
                measuredValidation={validationMetrics?.rmsPixels ?? null}
                validationStatus={
                  !headRangeSupported
                    ? gazeReading.message
                    : assessValidation(
                        validationMetrics,
                        {
                          width: window.innerWidth,
                          height: window.innerHeight,
                        },
                        validationMetrics?.attemptedTargetCount === 3 ? 3 : 5,
                        validationMetrics?.attemptedTargetCount === 3 ? 4 : 12
                      ).message
                }
                usable={usable}
                gazeMessage={gazeReading.message}
                headCompensated={!!calibration?.headCompensation}
                onRetryHeadCalibration={
                  canRetryHead ? retryHeadCalibration : undefined
                }
                retryHeadDisabled={head.status !== "tracking"}
                onFocus={() => {
                  setFocusCorrection(false)
                  setFocus(true)
                }}
                onCorrect={() => {
                  setFocusCorrection(true)
                  setFocus(true)
                }}
                onRepair={
                  profileContext ? () => setCapture("repair") : undefined
                }
                onQuickCheck={() => setCapture("check")}
                onValidate={() => setCapture("validation")}
                onRecalibrate={() => {
                  setRetryHeadPass(false)
                  setStep(4)
                }}
                offset={offset}
                onOffsetChange={(value) => {
                  setOffset(value)
                  setValidation(null)
                  setValidationMetrics(null)
                }}
                onExport={exportResult}
              />
            )}
            {!sceneMode && (
              <div hidden={step !== 5}>
                <ScreenRecordingControls
                  name="screen-eye-tracking"
                  historyKind="screen"
                  point={screenPoint}
                  timestamp={gazeReading.timestamp}
                  usable={gazeReading.status === "tracking" && !!onscreen}
                  confidence={Math.min(
                    tracker.frame?.detection.ellipse?.confidence ?? 0,
                    dual
                      ? (secondary.frame?.detection.ellipse?.confidence ?? 0)
                      : 1
                  )}
                  enabled={
                    step === 5 &&
                    !!calibration &&
                    camerasConnected &&
                    modelsLocked &&
                    !capture &&
                    !focus
                  }
                  width={screenGeometry.width}
                  height={screenGeometry.height}
                  calibration={calibration}
                  alignment={alignment}
                  offset={offset}
                  getSource={() => tracker.sourceCanvas.current}
                />
              </div>
            )}
          </SetupStepPanel>
        )}
      </div>
      <footer
        className={`eye-bottom-bar ${EyeBottomBarStyles} ${step === 2 ? "has-model-status" : ""}`}
      >
        <div>
          {step > 0 && (
            <button
              className={`eye-button ${EyeButtonStyles} secondary`}
              onClick={() =>
                setStep(dual && !sceneMode && step === 4 ? 2 : step - 1)
              }
            >
              <ArrowLeft size={15} />
              Back
            </button>
          )}
          {step === 2 && (
            <span
              className={`eye-model-lock-status ${EyeModelLockStatusStyles}`}
              id="eye-model-lock-status"
              role="status"
              aria-live="polite"
            >
              {modelLockStatus.blocker === "waiting" && "Waiting for pupil"}
              {modelLockStatus.blocker === "corners" &&
                "Place two separate eye corners"}
              {modelLockStatus.blocker === "samples" &&
                `Stable samples ${frame?.model?.samples ?? 0}/30`}
              {modelLockStatus.blocker === "coverage" &&
                `Coverage ${modelLockStatus.coveredDirections}/8 · needs ${modelLockStatus.requiredDirections}`}
              {modelLockStatus.blocker === "radius" &&
                "Check the eye region, then rebuild"}
              {modelLockStatus.blocker === "fit" && "Keep gaze steady"}
              {modelLockStatus.blocker === "ready" &&
                (dual ? "Both eye models ready" : "Model ready")}
            </span>
          )}
          {(step < 3 || (!sceneMode && step === 3)) && (
            <button
              className={`eye-button ${EyeButtonStyles} primary`}
              disabled={continueDisabled}
              aria-describedby={
                step === 2 ? "eye-model-lock-status" : undefined
              }
              onClick={() => {
                if (step === 1) {
                  setRegionStepComplete(true)
                }
                if (step === 2) {
                  configure({ locked: true }, false)
                  secondTracker?.configure({ locked: true }, false)
                }
                setStep(step === 2 && dual && !sceneMode ? 4 : step + 1)
              }}
            >
              {step !== 2 && "Continue"}
              {step === 2 && (dual ? "Lock both models" : "Lock model")}
              <ArrowRight size={16} />
            </button>
          )}
        </div>
      </footer>
      {capture && (
        <CalibrationOverlay
          key={capture}
          tracker={tracker}
          secondTracker={secondTracker}
          head={head}
          calibration={calibration}
          validation={capture !== "calibration"}
          targets={capture === "check" ? RETURN_CHECK_TARGETS : undefined}
          repairTargets={
            capture === "repair" ? PERSONAL_RESIDUAL_TARGETS : undefined
          }
          comfortableHold={capture === "check" || capture === "repair"}
          fitting={fitting}
          seedSamples={retryHeadPass ? savedGazeGrid : undefined}
          orientation={activeOrientation}
          onGridComplete={setSavedGazeGrid}
          onComplete={finishCapture}
          onDiagnosticReading={recordDiagnosticReading}
          onCancel={() => {
            pendingFit.current?.abort()
            setFitting(false)
            setCapture(null)
          }}
        />
      )}
      {focus && (
        <LiveGazeOverlay
          initiallyCorrecting={focusCorrection}
          onOffsetChange={(value) => {
            setOffset(value)
            setValidation(null)
            setValidationMetrics(null)
          }}
          point={screenPoint}
          timestamp={gazeReading.timestamp ?? null}
          validationErrorPixels={validationMetrics?.rmsPixels ?? null}
          verified={validation !== null && gazeReading.status === "tracking"}
          resetKey={calibration}
          offset={offset}
          title={focusTitle}
          simulated={source?.kind === "sample"}
          head={head}
          onClose={() => setFocus(false)}
        />
      )}
    </main>
  )
}
