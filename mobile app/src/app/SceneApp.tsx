import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  Platform,
  useWindowDimensions,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { Asset } from "expo-asset"
import { WebView } from "@expo/dom-webview"
import type { DomWebViewRef } from "@expo/dom-webview"
import {
  CameraPreview,
  cameraRuntime,
  cameraRuntimeAvailable,
} from "../../modules/camera-runtime/src"
import type {
  CameraMode,
  CameraRole,
  CameraRuntimeEvent,
  CameraSource,
  CameraSourceKind,
  CameraSourceStatus,
  EyeObservation,
  SceneObservation,
  VideoArtifact,
} from "../cameras/types"
import { orderCameraModes } from "../cameras/modes"
import { matchSavedCamera, savedCameraKey } from "../cameras/camera-preferences"
import { createStreamSource } from "../cameras/network/stream-url"
import { CameraModeSelector } from "./CameraModeSelector"
import { BinocularSceneApp } from "./BinocularSceneApp"
import { HeatmapRangeControls } from "./HeatmapRangeControls"
import { SavedHeatmaps } from "./SavedHeatmaps"
import { heatmapRecordingDuration, recordingElapsedMs, type HeatmapRange } from "../domain/heatmap"
import { EyeRegionEditor } from "./EyeRegionEditor"
import { LiveEyeTrackingOverlay } from "./EyeTrackingOverlay"
import { LatestEyeFrame } from "../vision/latest-eye-frame"
import { fitEyeRegion } from "../vision/eye-region-fit"
import { EyeObservationStore } from "./eye-observation-store"
import { transformCameraPoint } from "../vision/camera-transform"
import type { CameraTransform } from "../vision/camera-transform"
import {
  estimateOnePoint,
  fitCalibration,
  mapGaze,
  validateCalibration,
  type CalibrationModel,
  type Point,
} from "../domain/scene/calibration"
import { calibrationReference, readCalibrationSample, type CalibrationTarget } from "../domain/scene/calibration-capture"
import { shareHeatmap, shareSession, shareVideo } from "../domain/scene/export"
import { loadProfiles, saveProfile, type SceneProfile } from "../domain/scene/profile-store"
import {
  appendGazeRecord,
  createSession,
  MAX_HAND_OBSERVATIONS,
  MAX_SESSION_DURATION_MS,
  type CaptureGap,
  type CalibrationSample,
  type GazeRecord,
  type LocalSession,
} from "../domain/scene/session"
import { colors, spacing } from "../theme/tokens"

const stages = [
  { title: "Eye camera", help: "Connect the inward-facing camera." },
  { title: "Eye region", help: "Frame one eye." },
  { title: "Eye model", help: "Look around the frame to build the eye model." },
  { title: "Scene camera", help: "Connect and orient the outward camera." },
  { title: "Calibration", help: "Choose a hand, marker, or one-point reference." },
  { title: "Live scene gaze", help: "View, adjust, and record scene gaze." },
] as const

const initialStatuses: Record<CameraRole, CameraSourceStatus> = {
  eye: "disconnected",
  eye2: "disconnected",
  scene: "disconnected",
}

type ReceivedEye = { value: EyeObservation; receivedAt: number }
type ReceivedScene = { value: SceneObservation; receivedAt: number }
type CalibrationMethod = "fingertip" | "marker" | "one-point"
type PendingCalibrationPoint = {
  target: CalibrationTarget
  validation: boolean
  timeout: ReturnType<typeof setTimeout>
}
const calibrationCaptureWaitMs = 2_000
const initialCameraTransform: CameraTransform = { rotation: 0, mirrorX: false, mirrorY: false }
const resolutionPreferencesKey = "gazecore.scene-camera.modes.v1"
const scenePreferencesKey = "gazecore.scene-camera.preferences.v1"
type ScenePreferences = {
  eyeKey?: string; sceneKey?: string
  sourceKinds?: Record<CameraRole, CameraSourceKind>
  streamUrls?: Record<CameraRole, string>
  eyeRegion?: { x: number; y: number; width: number; height: number }
  eyeTransform?: CameraTransform; sceneTransform?: CameraTransform
  thresholdMode?: "auto" | "manual"; threshold?: number
  cameraFov?: number; eyeRadiusMm?: number; cameraDelayMs?: number; method?: CalibrationMethod
}

export function SceneApp({ onBack }: { onBack?: () => void }) {
  const [dualEye, setDualEye] = useState<boolean | null>(cameraRuntimeAvailable ? null : false)
  useEffect(() => {
    let active = true
    if (!cameraRuntimeAvailable) return
    void Promise.all([cameraRuntime.getCaptureJob(), AsyncStorage.getItem("gazecore.eye-workspace.mode")]).then(async ([job, savedMode]) => {
      let mode = savedMode === "binocular"
      if (job.mode === "eye-tracking" && job.recording && job.sessionId) {
        const metadata = await cameraRuntime.loadRecordingSession(job.sessionId)
        if (metadata) mode = (JSON.parse(metadata) as { trackingMode?: string }).trackingMode === "binocular"
      }
      if (active) setDualEye(mode)
    }).catch(() => { if (active) setDualEye(false) })
    return () => { active = false }
  }, [])
  if (!cameraRuntimeAvailable) {
    return <DevelopmentBuildNotice onBack={onBack} />
  }
  if (dualEye === null) return <View style={styles.safeArea}><ActivityIndicator color={colors.accent} /></View>
  const switchMode = (value: boolean) => { setDualEye(value); void AsyncStorage.setItem("gazecore.eye-workspace.mode", value ? "binocular" : "single") }
  return dualEye
    ? <BinocularSceneApp onBack={onBack} onSingle={() => switchMode(false)} />
    : <SceneAppContent onBack={onBack} onDual={() => switchMode(true)} />
}

function DevelopmentBuildNotice({ onBack }: { onBack?: () => void }) {
  const android = Platform.OS === "android"

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <View style={styles.header}>
          {onBack ? <Pressable accessibilityRole="button" accessibilityLabel="Back to home" onPress={onBack} style={styles.backHomeButton}><Text style={styles.backHomeGlyph}>‹</Text></Pressable> : null}
          <View style={styles.brandLockup}>
            <View style={styles.brandMark}><View style={styles.brandEye}><View style={styles.brandDot} /></View></View>
            <View>
              <Text style={styles.brand}>GazeCore</Text>
              <Text style={styles.brandSub}>SCENE CAMERA</Text>
            </View>
          </View>
        </View>
        <View style={styles.buildNotice}>
          <Text style={styles.stageEyebrow}>DEVELOPMENT BUILD REQUIRED</Text>
          <Text style={styles.title}>Open this in GazeCore Scene</Text>
          <Text style={styles.help}>
            Expo Go does not include this app’s native camera and UVC module. A matching Expo SDK version cannot add native modules.
          </Text>
          <View style={styles.sourceCard}>
            <Text style={styles.sectionLabel}>{android ? "ANDROID PHONE" : "IPHONE OR IPAD"}</Text>
            {android ? (
              <>
                <Text style={styles.bodyText}>1. Connect your phone with USB debugging enabled and accept the computer authorization prompt.</Text>
                <Text style={styles.bodyText}>2. Run <Text style={styles.inlineCode}>adb devices -l</Text>. Your phone must appear as <Text style={styles.inlineCode}>device</Text>.</Text>
                <Text style={styles.bodyText}>3. From the mobile app folder, run <Text style={styles.inlineCode}>bun run android --device</Text> and select your phone, not the emulator.</Text>
              </>
            ) : (
              <>
                <Text style={styles.bodyText}>1. From the mobile app folder, run <Text style={styles.inlineCode}>DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer bun run ios</Text> to build and install this app.</Text>
                <Text style={styles.bodyText}>2. Open GazeCore Scene on this device. Expo Go cannot load its camera module.</Text>
              </>
            )}
          </View>
          <Text style={styles.finePrint}>
            After the one-time install, run <Text style={styles.inlineCode}>bun run dev</Text> for JavaScript updates and open the QR in GazeCore Scene. If the terminal says “Switching to --go”, restart <Text style={styles.inlineCode}>bun run dev</Text> and keep the development build selected.
          </Text>
        </View>
      </View>
    </SafeAreaView>
  )
}

function SceneAppContent({ onBack, onDual }: { onBack?: () => void; onDual: () => void }) {
  const { width, height } = useWindowDimensions()
  const wide = width >= 760 || width > height
  const [stageIndex, setStage] = useState(0)
  const workspaceScroll = useRef<ScrollViewInstance>(null)
  const [previewRole, setPreviewRole] = useState<CameraRole>("eye")
  const [editingRegion, setEditingRegion] = useState(false)
  useEffect(() => {
    workspaceScroll.current?.scrollTo({ y: 0, animated: false })
  }, [stageIndex])
  const setStageIndex = useCallback((next: number | ((current: number) => number)) => {
    setEditingRegion(false)
    setStage(next)
  }, [])
  const [cameraPickerRole, setCameraPickerRole] = useState<CameraRole | null>(null)
  const scenePreferencesRef = useRef<ScenePreferences>({})
  const scenePreferenceWritesRef = useRef<Promise<void>>(Promise.resolve())
  const [preferencesReady, setPreferencesReady] = useState(false)
  const [sources, setSources] = useState<CameraSource[]>([])
  const [eyeSource, setEyeSource] = useState<CameraSource | null>(null)
  const [sceneSource, setSceneSource] = useState<CameraSource | null>(null)
  const [preferredModes, setPreferredModes] = useState<Record<string, CameraMode>>({})
  const [sourceKinds, setSourceKinds] = useState<Record<CameraRole, CameraSourceKind>>({ eye: "builtin", eye2: "builtin", scene: "builtin" })
  const [streamUrls, setStreamUrls] = useState<Record<CameraRole, string>>({ eye: "", eye2: "", scene: "" })
  const [streamErrors, setStreamErrors] = useState<Record<CameraRole, string>>({ eye: "", eye2: "", scene: "" })
  const [statuses, setStatuses] = useState(initialStatuses)
  const [runtimeError, setRuntimeError] = useState("")
  const [isConnecting, setIsConnecting] = useState(false)
  const [eyeObservation, setEyeObservation] = useState<ReceivedEye | null>(null)
  const [sceneObservation, setSceneObservation] = useState<ReceivedScene | null>(null)
  const [cameraDimensions, setCameraDimensions] = useState<Record<CameraRole, { width: number; height: number }>>({
    eye: { width: 640, height: 480 },
    eye2: { width: 640, height: 480 },
    scene: { width: 640, height: 480 },
  })
  const [eyeObservationStore] = useState(() => new EyeObservationStore())
  const latestEyeObservationRef = useRef<ReceivedEye | null>(null)
  const lastEyeUiUpdateAtRef = useRef(0)
  const [modelLocked, setModelLocked] = useState(false)
  const [eyeRegion, setEyeRegion] = useState({ x: 48, y: 36, width: 544, height: 408 })
  const [eyeTransform, setEyeTransform] = useState<CameraTransform>({ rotation: 0, mirrorX: false, mirrorY: false })
  const [sceneTransform, setSceneTransform] = useState<CameraTransform>(initialCameraTransform)
  const [thresholdMode, setThresholdMode] = useState<"auto" | "manual">("auto")
  const [threshold, setThreshold] = useState(50)
  const [cameraFov, setCameraFov] = useState(45)
  const [cameraFovText, setCameraFovText] = useState("45")
  const [eyeRadiusMm, setEyeRadiusMm] = useState(12)
  const [eyeRadiusText, setEyeRadiusText] = useState("12")
  const [trackerAssetUri, setTrackerAssetUri] = useState<string | null>(null)
  const trackerViewRef = useRef<DomWebViewRef>(null)
  const trackerReadyRef = useRef(false)
  const eyeFramePump = useRef<LatestEyeFrame<Extract<CameraRuntimeEvent, { type: "eye-frame" }>> | null>(null)
  const modelLockedRef = useRef(false)
  const eyeRegionRef = useRef(eyeRegion)
  const eyeTransformRef = useRef(eyeTransform)
  const trackingSettingsRef = useRef({ thresholdMode, threshold, cameraFov, eyeRadiusMm })
  const [trackerMessage, setTrackerMessage] = useState("")
  const [method, setMethod] = useState<CalibrationMethod>("fingertip")
  const [calibrationSamples, setCalibrationSamples] = useState<CalibrationSample[]>([])
  const [validationSamples, setValidationSamples] = useState<CalibrationSample[]>([])
  const [calibration, setCalibration] = useState<CalibrationModel | null>(null)
  const [validationMode, setValidationMode] = useState(false)
  const [offset, setOffset] = useState<Point>([0, 0])
  const [cameraDelayMs, setCameraDelayMs] = useState(0)
  const [previewSize, setPreviewSize] = useState({ width: 1, height: 1 })
  const [profiles, setProfiles] = useState<SceneProfile[]>([])
  const [profileName, setProfileName] = useState("Scene calibration")
  const [activeSession, setActiveSession] = useState<LocalSession | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [validationSummary, setValidationSummary] = useState("")
  const [notice, setNotice] = useState("")
  const [sessionElapsedSeconds, setSessionElapsedSeconds] = useState(0)
  const recordingRef = useRef(false)
  const sessionRef = useRef<LocalSession | null>(null)
  const pendingGazeRowsRef = useRef<GazeRecord[]>([])
  const pendingHandRowsRef = useRef<LocalSession["handObservations"]>([])
  const pendingCaptureGapsRef = useRef<CaptureGap[]>([])
  const recordingWriteQueueRef = useRef<Promise<void>>(Promise.resolve())
  const persistRecordingBatchRef = useRef<() => Promise<void>>(async () => undefined)
  const stopRecordingRef = useRef<() => Promise<void>>(async () => undefined)
  const sceneObservationRef = useRef<ReceivedScene | null>(null)
  const calibrationRef = useRef<CalibrationModel | null>(null)
  const offsetRef = useRef<Point>([0, 0])
  const cameraDelayRef = useRef(0)
  const pendingCalibrationPoint = useRef<PendingCalibrationPoint | null>(null)
  const tryCalibrationCaptureRef = useRef<() => boolean>(() => false)
  const cancelPendingCalibrationPoint = useCallback(() => {
    const pending = pendingCalibrationPoint.current
    if (pending) clearTimeout(pending.timeout)
    pendingCalibrationPoint.current = null
  }, [])
  useEffect(() => cancelPendingCalibrationPoint, [
    cancelPendingCalibrationPoint, stageIndex, method, validationMode, modelLocked,
    eyeSource, sceneSource, eyeRegion, eyeTransform, sceneTransform, cameraDelayMs,
    threshold, thresholdMode, cameraFov, eyeRadiusMm, isRecording,
  ])

  useEffect(() => { calibrationRef.current = calibration }, [calibration])
  useEffect(() => { offsetRef.current = offset }, [offset])
  useEffect(() => { cameraDelayRef.current = cameraDelayMs }, [cameraDelayMs])
  useEffect(() => { setPreviewRole(stageIndex <= 2 ? "eye" : "scene") }, [stageIndex])
  eyeRegionRef.current = eyeRegion
  eyeTransformRef.current = eyeTransform
  trackingSettingsRef.current = { thresholdMode, threshold, cameraFov, eyeRadiusMm }
  modelLockedRef.current = modelLocked

  const sendTrackerMessage = useCallback((value: Record<string, unknown>) => {
    const encoded = JSON.stringify(value)
    trackerViewRef.current?.injectJavaScript(
      `window.gazeCoreTracker?.message(${encoded}); true;`,
    )
  }, [])

  if (!eyeFramePump.current) {
    eyeFramePump.current = new LatestEyeFrame((frame) => sendTrackerMessage({ type: "frame", frameId: frame.frameId, timestampNs: frame.timestampNs, jpegBase64: frame.jpegBase64 }))
  }

  const configureTracker = useCallback(() => sendTrackerMessage({
    type: "configure",
    settings: {
      format: "spatial",
      roi: eyeRegionRef.current,
      threshold: trackingSettingsRef.current.threshold,
      thresholdMode: trackingSettingsRef.current.thresholdMode,
      fov: trackingSettingsRef.current.cameraFov,
      radiusMm: trackingSettingsRef.current.eyeRadiusMm,
      corners: null,
      locked: modelLockedRef.current,
    },
    transform: eyeTransformRef.current,
  }), [sendTrackerMessage])

  const updateSceneTransform = (nextTransform: CameraTransform) => {
    setSceneTransform(nextTransform)
    setCalibration(null)
    setCalibrationSamples([])
    setValidationSamples([])
    setValidationMode(false)
    setOffset([0, 0])
    setValidationSummary("Camera orientation changed · calibrate again")
    setNotice("Scene camera orientation changed. Capture calibration points again.")
  }

  const transformPreview = (change: (current: CameraTransform) => CameraTransform) => {
    if (previewRole === "eye") {
      setEditingRegion(false)
      const next = change(eyeTransform)
      setEyeRegion((current) => transformEyeRegion(current, eyeTransform, next))
      setEyeTransform(next)
      return
    }
    updateSceneTransform(change(sceneTransform))
  }

  const resetPreviewTransform = () => transformPreview(() => ({ ...initialCameraTransform }))

  const acceptEyeObservationRef = useRef<(observation: EyeObservation) => void>(() => undefined)
  persistRecordingBatchRef.current = async () => {
    const session = sessionRef.current
    if (!session) return
    const records = pendingGazeRowsRef.current.splice(0)
    const handObservations = pendingHandRowsRef.current.splice(0)
    const captureGaps = pendingCaptureGapsRef.current.splice(0)
    if (!records.length && !handObservations.length && !captureGaps.length) {
      await recordingWriteQueueRef.current
      return
    }
    const batchJson = JSON.stringify({ records, handObservations, captureGaps })
    const write = recordingWriteQueueRef.current.then(() => cameraRuntime.appendRecordingBatch(session.id, batchJson))
    recordingWriteQueueRef.current = write.catch((error) => {
      const message = error instanceof Error ? error.message : "Could not save gaze data to this device."
      setRuntimeError(message)
      if (recordingRef.current) {
        recordingRef.current = false
        setIsRecording(false)
        void cameraRuntime.stopRecording("storage-error")
      }
    })
    await recordingWriteQueueRef.current
  }

  acceptEyeObservationRef.current = (observation) => {
    if (!recordingRef.current) {
      const current = eyeRegionRef.current
      const fitted = fitEyeRegion(current, observation.width, observation.height)
      if (fitted.x !== current.x || fitted.y !== current.y || fitted.width !== current.width || fitted.height !== current.height) {
        eyeRegionRef.current = fitted
        setEyeRegion(fitted)
        return
      }
    }
    const now = Date.now()
    const received = { value: observation, receivedAt: now }
    latestEyeObservationRef.current = received
    eyeObservationStore.publish(observation)
    tryCalibrationCaptureRef.current()
    const publishToWorkspace = now - lastEyeUiUpdateAtRef.current >= 120 || !eyeObservation
    if (publishToWorkspace) {
      lastEyeUiUpdateAtRef.current = now
      setEyeObservation(received)
    }
    const session = sessionRef.current
    if (!recordingRef.current || !session) return
    const next = appendObservedFrame(session, received, sceneObservationRef.current, calibrationRef.current, offsetRef.current, cameraDelayRef.current, sceneTransform)
    if (next === session) return
    pendingGazeRowsRef.current.push(...next.records.slice(session.records.length))
    pendingHandRowsRef.current.push(...next.handObservations.slice(session.handObservations.length))
    sessionRef.current = next
    if (publishToWorkspace) setActiveSession(next)
    if (pendingGazeRowsRef.current.length >= 24 || pendingHandRowsRef.current.length >= 24) {
      void persistRecordingBatchRef.current()
    }
    if (!next.stoppedAt || session.stoppedAt) return
    recordingRef.current = false
    setIsRecording(false)
    setNotice("The gaze-data limit was reached. Finalizing camera video files.")
    void persistRecordingBatchRef.current().then(() => cameraRuntime.stopRecording("session-limit")).then(async (videos) => {
      const savedJson = await cameraRuntime.loadRecordingSession(next.id)
      const saved = savedJson ? JSON.parse(savedJson) as LocalSession : sessionRef.current ?? next
      const final = { ...saved, videos: mergeVideos(saved.videos, videos) }
      sessionRef.current = final
      setActiveSession(final)
    }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not finalize camera videos."))
  }

  useEffect(() => {
    let active = true
    void Asset.fromModule(require("../../assets/eye-tracker.html"))
      .downloadAsync()
      .then((asset) => {
        if (active && asset.localUri) setTrackerAssetUri(asset.localUri)
      })
      .catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not load the bundled eye tracker."))
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    void AsyncStorage.getItem(resolutionPreferencesKey).then((stored) => {
      if (!active || !stored) return
      const decoded: unknown = JSON.parse(stored)
      if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) return
      const modes = Object.entries(decoded).filter(([, mode]: [string, unknown]) =>
        mode && typeof mode === "object" &&
        "width" in mode && Number.isInteger(mode.width) &&
        "height" in mode && Number.isInteger(mode.height) &&
        "fps" in mode && typeof mode.fps === "number" && Number.isFinite(mode.fps) && mode.fps > 0,
      )
      setPreferredModes(Object.fromEntries(modes))
    }).catch(() => undefined)
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (trackerReadyRef.current) configureTracker()
  }, [configureTracker, eyeRegion, eyeTransform, modelLocked, thresholdMode, threshold, cameraFov, eyeRadiusMm])

  const eyeReady = modelLocked && eyeObservation?.value.model?.ready === true && eyeObservation?.value.status === "tracking"
  const mappedGaze = useMemo(() => {
    const feature = eyeObservation?.value.gazeFeature
    if (!calibration || !feature || eyeObservation?.value.status !== "tracking") return null
    const mapped = mapGaze(calibration, [feature.x, feature.y])
    return [mapped[0] + offset[0], mapped[1] + offset[1]] as Point
  }, [calibration, eyeObservation, offset])

  useEffect(() => {
    let active = true
    const refresh = async () => {
      try {
        const [found, savedJson, job] = await Promise.all([
          cameraRuntime.discoverSources(),
          AsyncStorage.getItem(scenePreferencesKey).catch(() => null),
          cameraRuntime.getCaptureJob(),
        ])
        if (!active) return
        let saved: ScenePreferences = {}
        if (savedJson) {
          try { saved = JSON.parse(savedJson) as ScenePreferences } catch { /* Ignore malformed preferences. */ }
          if (!saved || typeof saved !== "object") saved = {}
        }
        scenePreferencesRef.current = saved
        const kinds = saved.sourceKinds
        const validKind = (kind: unknown): kind is CameraSourceKind => kind === "builtin" || kind === "uvc" || kind === "stream"
        if (kinds && validKind(kinds.eye) && validKind(kinds.scene)) setSourceKinds({ ...kinds, eye2: validKind(kinds.eye2) ? kinds.eye2 : "builtin" })
        if (saved.streamUrls && typeof saved.streamUrls.eye === "string" && typeof saved.streamUrls.scene === "string") setStreamUrls({ ...saved.streamUrls, eye2: typeof saved.streamUrls.eye2 === "string" ? saved.streamUrls.eye2 : "" })
        const region = saved.eyeRegion
        if (region && [region.x, region.y, region.width, region.height].every(Number.isFinite) && region.width > 0 && region.height > 0) setEyeRegion(region)
        const validTransform = (value: CameraTransform | undefined): value is CameraTransform => !!value && [0, 90, 180, 270].includes(value.rotation) && typeof value.mirrorX === "boolean" && typeof value.mirrorY === "boolean"
        if (validTransform(saved.eyeTransform)) setEyeTransform(saved.eyeTransform)
        if (validTransform(saved.sceneTransform)) setSceneTransform(saved.sceneTransform)
        if (saved.thresholdMode === "auto" || saved.thresholdMode === "manual") setThresholdMode(saved.thresholdMode)
        if (typeof saved.threshold === "number" && Number.isFinite(saved.threshold)) setThreshold(saved.threshold)
        if (typeof saved.cameraFov === "number" && Number.isFinite(saved.cameraFov)) { setCameraFov(saved.cameraFov); setCameraFovText(String(saved.cameraFov)) }
        if (typeof saved.eyeRadiusMm === "number" && Number.isFinite(saved.eyeRadiusMm)) { setEyeRadiusMm(saved.eyeRadiusMm); setEyeRadiusText(String(saved.eyeRadiusMm)) }
        if (typeof saved.cameraDelayMs === "number" && Number.isFinite(saved.cameraDelayMs)) setCameraDelayMs(Math.max(-500, Math.min(500, saved.cameraDelayMs)))
        if (saved.method === "fingertip" || saved.method === "marker" || saved.method === "one-point") setMethod(saved.method)
        let merged = found
        setSources((previous) => {
          const manualStreams = previous.filter((source) => source.kind === "stream")
          merged = [...found, ...manualStreams.filter((stream) => !found.some((item) => item.id === stream.id))]
          return merged
        })
        const preferredEye = found.find((item) => item.facing === "front") ?? found[0] ?? null
        const preferredScene = found.find((item) => item.facing === "back") ?? found.find((item) => item.id !== preferredEye?.id) ?? null
        if (!(job.mode === "eye-tracking" && job.recording)) {
          setEyeSource(saved.eyeKey ? matchSavedCamera(saved.eyeKey, found) ?? null : preferredEye)
          setSceneSource(saved.sceneKey ? matchSavedCamera(saved.sceneKey, found) ?? null : preferredScene)
        }
        setPreferencesReady(true)
      } catch (error) {
        if (active) setRuntimeError(error instanceof Error ? error.message : "Could not discover camera sources.")
      }
    }
    void refresh().catch(() => { if (active) setPreferencesReady(true) })
    void cameraRuntime.getCaptureJob().then(async (job) => {
      if (!active || job.mode !== "eye-tracking" || !job.recording || !job.sessionId) return
      const savedJson = await cameraRuntime.loadRecordingSession(job.sessionId)
      if (!active || !savedJson) return
      const restored = JSON.parse(savedJson) as LocalSession
      if (restored.cameraSources) {
        setEyeSource(restored.cameraSources.eye as CameraSource)
        setSceneSource(restored.cameraSources.scene as CameraSource)
      }
      setCalibration(restored.calibration)
      setCalibrationSamples(restored.calibrationSamples)
      setValidationSamples(restored.validationSamples)
      setOffset(restored.gazeOffset)
      setStageIndex(5)
      setStatuses({ eye: "live", eye2: "disconnected", scene: "live" })
      sessionRef.current = restored
      recordingRef.current = true
      setActiveSession(restored)
      setIsRecording(true)
      setSessionElapsedSeconds(Math.max(0, Math.floor((Date.now() - restored.startedAt) / 1_000)))
      setNotice("The active eye recording was restored.")
    }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not restore the active recording."))
    void loadProfiles().then((saved) => { if (active) setProfiles(saved) })
    return () => { active = false }
  }, [setStageIndex])

  useEffect(() => {
    if (!preferencesReady) return
    const saved: ScenePreferences = {
      ...scenePreferencesRef.current,
      eyeKey: eyeSource ? savedCameraKey(eyeSource) : scenePreferencesRef.current.eyeKey,
      sceneKey: sceneSource ? savedCameraKey(sceneSource) : scenePreferencesRef.current.sceneKey,
      sourceKinds, streamUrls, eyeRegion, eyeTransform, sceneTransform,
      thresholdMode, threshold, cameraFov, eyeRadiusMm, cameraDelayMs, method,
    }
    scenePreferencesRef.current = saved
    scenePreferenceWritesRef.current = scenePreferenceWritesRef.current.catch(() => undefined).then(() => AsyncStorage.setItem(scenePreferencesKey, JSON.stringify(saved)))
  }, [preferencesReady, eyeSource, sceneSource, sourceKinds, streamUrls, eyeRegion, eyeTransform, sceneTransform, thresholdMode, threshold, cameraFov, eyeRadiusMm, cameraDelayMs, method])

  useEffect(() => {
    const unsubscribe = cameraRuntime.subscribe((event: CameraRuntimeEvent) => {
      if (event.type === "source-state") {
        setStatuses((current) => ({ ...current, [event.role]: event.status }))
        if (event.width && event.height) {
          setCameraDimensions((current) => ({
            ...current,
            [event.role]: { width: event.width!, height: event.height! },
          }))
        }
        return
      }
      if (event.type === "eye-frame") {
        eyeFramePump.current!.offer(event)
        return
      }
      if (event.type === "eye-observation") {
        acceptEyeObservationRef.current(event.observation)
        return
      }
      if (event.type === "scene-observation") {
        const received = { value: event.observation, receivedAt: Date.now() }
        sceneObservationRef.current = received
        setSceneObservation(received)
        tryCalibrationCaptureRef.current()
        return
      }
      if (event.type === "recording-stopped") {
        recordingRef.current = false
        setIsRecording(false)
        const current = sessionRef.current
        if (current) {
          void persistRecordingBatchRef.current().then(async () => {
            const savedJson = await cameraRuntime.loadRecordingSession(current.id)
            const saved = savedJson ? JSON.parse(savedJson) as LocalSession : current
            const finished = {
              ...saved,
              stoppedAt: saved.stoppedAt ?? Date.now(),
              videos: mergeVideos(saved.videos, event.videos),
            }
            sessionRef.current = finished
            setActiveSession(finished)
          }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not recover the saved recording."))
        }
        setNotice(event.reason === "limit" ? "Recording reached a local time or file-size limit and was saved." : "Camera video recording was finalized.")
        if (event.message) setRuntimeError(event.message)
        return
      }
      if (event.type === "mjpeg-clients") return
      if (event.type === "capture-job") {
        if (event.state.mode === "idle" && recordingRef.current) {
          recordingRef.current = false
          setIsRecording(false)
          const current = sessionRef.current
          if (current) {
            void persistRecordingBatchRef.current().then(async () => {
              const savedJson = await cameraRuntime.loadRecordingSession(current.id)
              if (!savedJson) return
              const saved = JSON.parse(savedJson) as LocalSession
              const finished = { ...saved, stoppedAt: saved.stoppedAt ?? Date.now() }
              sessionRef.current = finished
              setActiveSession(finished)
              setNotice("The background recording was finalized and saved on this device.")
            }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not recover the saved recording."))
          }
        }
        return
      }
      if (event.type === "capture-gap") {
        if (event.mode !== "eye-tracking" || !recordingRef.current) return
        const current = sessionRef.current
        if (!current) return
        const timestamp = event.timestamp * 1_000
        if (event.phase === "paused") {
          const gap: CaptureGap = {
            id: `gap-${Math.round(timestamp)}-${Math.random().toString(36).slice(2, 6)}`,
            mode: event.mode,
            startedAt: timestamp,
            resumedAt: null,
            durationMs: null,
          }
          const next = { ...current, captureGaps: [...current.captureGaps, gap] }
          sessionRef.current = next
          setActiveSession(next)
        } else {
          const lastOpen = [...current.captureGaps].reverse().find((gap) => gap.resumedAt === null)
          const durationMs = event.durationMs ?? 0
          const gap: CaptureGap = lastOpen
            ? { ...lastOpen, resumedAt: timestamp, durationMs }
            : {
                id: `gap-${Math.round(timestamp)}-${Math.random().toString(36).slice(2, 6)}`,
                mode: event.mode,
                startedAt: timestamp - durationMs,
                resumedAt: timestamp,
                durationMs,
              }
          const next = {
            ...current,
            captureGaps: lastOpen
              ? current.captureGaps.map((item) => item.id === lastOpen.id ? gap : item)
              : [...current.captureGaps, gap],
          }
          sessionRef.current = next
          setActiveSession(next)
          pendingCaptureGapsRef.current.push(gap)
          void persistRecordingBatchRef.current()
          const seconds = Math.max(1, Math.round(durationMs / 1_000))
          setNotice(`Recording resumed after a ${seconds}s background pause.`)
        }
        return
      }
      if (event.type === "mjpeg-recording-error") return
      setRuntimeError(event.message)
      if (event.code === "SOURCE_LIST_CHANGED") {
        void cameraRuntime.discoverSources().then((found) => {
          setSources((previous) => [...found, ...previous.filter((item) => item.kind === "stream")])
        }).catch(() => setRuntimeError("Could not refresh the camera list."))
      }
    })
    return () => {
      unsubscribe()
      if (!recordingRef.current) void cameraRuntime.close()
    }
  }, [])

  const onTrackerMessage = (event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as {
        type: "ready" | "frame" | "frame-complete" | "error"
        message?: string
      } & Partial<EyeObservation>
      if (message.type === "ready") {
        trackerReadyRef.current = true
        setTrackerMessage("")
        configureTracker()
        eyeFramePump.current!.setReady(true)
      } else if (message.type === "frame-complete") {
        if (message.frameId !== undefined) { void cameraRuntime.acknowledgeEyeFrame?.("eye", message.frameId).catch(() => undefined); eyeFramePump.current!.complete(message.frameId) }
      } else if (message.type === "frame") {
        if (message.frameId !== undefined) { void cameraRuntime.acknowledgeEyeFrame?.("eye", message.frameId).catch(() => undefined); eyeFramePump.current!.complete(message.frameId) }
        acceptEyeObservationRef.current(message as EyeObservation)
      } else if (message.type === "error") {
        setTrackerMessage(message.message ?? "Eye tracking failed.")
        if (recordingRef.current) {
          setNotice("The eye-tracking worker stopped. Finalizing the partial recording.")
          void stopRecordingRef.current()
        }
      }
    } catch (error) {
      setTrackerMessage(error instanceof Error ? error.message : "Could not read an eye tracker result.")
    }
  }

  useEffect(() => {
    if (!isRecording) return
    const timer = setInterval(() => {
      setSessionElapsedSeconds(Math.floor((Date.now() - (activeSession?.startedAt ?? Date.now())) / 1000))
      const latestSession = sessionRef.current
      if (latestSession) setActiveSession(latestSession)
      void persistRecordingBatchRef.current()
    }, 1000)
    return () => clearInterval(timer)
  }, [activeSession?.startedAt, isRecording])

  const selectSource = (role: CameraRole, source: CameraSource) => {
    void cameraRuntime.close()
    setStatuses(initialStatuses)
    setRuntimeError("")
    setStreamErrors((current) => ({ ...current, [role]: "" }))
    setSourceKinds((current) => ({ ...current, [role]: source.kind }))
    if (role === "eye") setEyeSource(source)
    else setSceneSource(source)
  }

  const selectedSource = (role: CameraRole) => {
    const source = role === "eye" ? eyeSource : sceneSource
    return source && source.kind !== "stream"
      ? { ...source, selectedMode: preferredModes[savedCameraKey(source)] ?? preferredModes[source.id] }
      : source
  }

  const selectResolution = (role: CameraRole, source: CameraSource, selectedMode?: CameraMode) => {
    const modes = { ...preferredModes }
    if (selectedMode) modes[savedCameraKey(source)] = selectedMode
    else { delete modes[savedCameraKey(source)]; delete modes[source.id] }
    setPreferredModes(modes)
    void AsyncStorage.setItem(resolutionPreferencesKey, JSON.stringify(modes)).catch(() => undefined)
    selectSource(role, source)
    setCalibration(null)
    setCalibrationSamples([])
    setValidationSamples([])
    setValidationMode(false)
    setValidationSummary("")
    setOffset([0, 0])
    if (role === "eye") {
      setModelLocked(false)
      setStageIndex(0)
    } else {
      setStageIndex(3)
    }
    setNotice("Connect the camera at the new resolution and calibrate again.")
  }

  const setSelectedSource = (role: CameraRole, source: CameraSource | null) => {
    if (role === "eye") setEyeSource(source)
    else setSceneSource(source)
  }

  const changeSourceKind = (role: CameraRole, kind: CameraSourceKind) => {
    void cameraRuntime.close()
    setStatuses(initialStatuses)
    setRuntimeError("")
    setStreamErrors((current) => ({ ...current, [role]: "" }))
    setSourceKinds((current) => ({ ...current, [role]: kind }))
    if (kind === "stream") scenePreferencesRef.current = { ...scenePreferencesRef.current, [role === "eye" ? "eyeKey" : "sceneKey"]: undefined }
    const currentSource = selectedSource(role)
    const nextSource = kind === "stream"
      ? null
      : currentSource?.kind === kind
        ? currentSource
        : sources.find((source) => source.kind === kind) ?? null
    setSelectedSource(role, nextSource)
  }

  const setStreamUrl = (role: CameraRole, value: string) => {
    setStreamUrls((current) => ({ ...current, [role]: value }))
    setStreamErrors((current) => ({ ...current, [role]: "" }))
  }

  const resolveSource = (role: CameraRole): CameraSource => {
    if (sourceKinds[role] === "stream") {
      const source = createStreamSource(streamUrls[role])
      setSources((current) => current.some((item) => item.id === source.id) ? current : [...current, source])
      setSelectedSource(role, source)
      return source
    }
    const source = selectedSource(role)
    if (!source || source.kind !== sourceKinds[role]) {
      throw new Error("Select a camera.")
    }
    return source
  }

  const connectEyeCamera = async () => {
    let source: CameraSource
    try {
      source = resolveSource("eye")
    } catch (error) {
      setStreamErrors((current) => ({ ...current, eye: error instanceof Error ? error.message : "Enter a valid stream URL." }))
      return
    }
    setIsConnecting(true)
    setRuntimeError("")
    try {
      if (!(await cameraRuntime.requestPermission(source.id))) {
        throw new Error("Camera access was not granted for " + source.label + ".")
      }
      await cameraRuntime.openSource("eye", source)
      setNotice("")
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not connect the eye camera.")
    } finally {
      setIsConnecting(false)
    }
  }

  const connectPair = async () => {
    const eye = selectedSource("eye")
    if (!eye) {
      setRuntimeError("Connect the eye camera first.")
      return
    }
    let scene: CameraSource
    try {
      scene = resolveSource("scene")
    } catch (error) {
      setStreamErrors((current) => ({ ...current, scene: error instanceof Error ? error.message : "Enter a valid stream URL." }))
      return
    }
    setIsConnecting(true)
    setRuntimeError("")
    try {
      const capability = await cameraRuntime.canOpenPair(eye, scene)
      if (!capability.supported) throw new Error(capability.reason ?? "This camera pair is not supported.")
      for (const source of [eye, scene]) {
        if (!(await cameraRuntime.requestPermission(source.id))) {
          throw new Error("Camera access was not granted for " + source.label + ".")
        }
      }
      await cameraRuntime.openPair({ eye, scene })
      setNotice("Waiting for fresh frames from both cameras.")
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not connect both camera sources.")
    } finally {
      setIsConnecting(false)
    }
  }

  const saveCalibrationPoint = (sample: CalibrationSample, validation: boolean) => {
    if (validation) {
      const next = [...validationSamples, sample]
      setValidationSamples(next)
      setNotice("Accuracy point saved.")
      if (next.length >= 5 && calibration) {
        const result = validateCalibration(calibration, next.slice(-5), sceneOutputWidth, sceneOutputHeight)
        if (result) {
          setValidationSummary(result.passed
            ? "Accuracy checked · " + result.rmsPixels.toFixed(1) + " px RMS"
            : "Accuracy check did not pass · " + result.rmsPixels.toFixed(1) + " px RMS · adjust and check again")
          setCalibration((current) => current ? { ...current, verified: result.passed } : current)
          setValidationMode(false)
        }
      }
      return
    }
    if (method === "one-point") {
      setCalibration(estimateOnePoint(sample))
      setCalibrationSamples([sample])
      setValidationSamples([])
      setValidationSummary("One-point estimate · accuracy not measured")
      setNotice("One-point estimate created. Accuracy still needs a five-point check.")
      return
    }
    const next = [...calibrationSamples, sample]
    setCalibrationSamples(next)
    setNotice("Calibration point saved.")
    if (next.length >= 9) {
      const fitted = fitCalibration(next.slice(-9), method)
      if (!fitted) {
        setNotice("The samples did not span enough gaze positions. Capture points across the scene.")
        return
      }
      setCalibration(fitted)
      setValidationSamples([])
      setValidationSummary("Mapping fitted · run five independent points to check accuracy")
      setNotice("Mapping fitted. Start a fresh five-point accuracy check.")
    }
  }

  tryCalibrationCaptureRef.current = () => {
    const pending = pendingCalibrationPoint.current
    if (!pending || !modelLockedRef.current || (pending.validation ? stageIndex !== 5 || !validationMode : stageIndex !== 4)) return false
    const sample = readCalibrationSample(
      latestEyeObservationRef.current,
      sceneObservationRef.current,
      pending.target,
      sceneTransform,
      cameraDelayMs,
      Date.now()
    )
    if (!sample) return false
    const last = (pending.validation ? validationSamples : calibrationSamples).at(-1)
    if (last && (sample.eyeTimestampNs <= last.eyeTimestampNs || sample.sceneTimestampNs <= last.sceneTimestampNs)) return false
    cancelPendingCalibrationPoint()
    saveCalibrationPoint(sample, pending.validation)
    return true
  }

  const onScenePreviewPress = (event: { nativeEvent: { locationX: number; locationY: number } }) => {
    const validation = stageIndex === 5 && validationMode
    if (stageIndex !== 4 && !validation) return
    if (!modelLockedRef.current) {
      setNotice("Finish eye-model setup and lock the model before capturing points.")
      return
    }
    cancelPendingCalibrationPoint()
    const previewPoint: Point = [
      Math.max(0, Math.min(1, event.nativeEvent.locationX / previewSize.width)),
      Math.max(0, Math.min(1, event.nativeEvent.locationY / previewSize.height)),
    ]
    const tapPoint = previewPointToCamera(previewPoint, orientedSceneWidth, orientedSceneHeight, previewSize.width, previewSize.height)
    const reference = sceneObservationRef.current
    if (!reference || Date.now() - reference.receivedAt > 250) {
      setNotice("Wait for a fresh scene frame before capturing this point.")
      return
    }
    const point = calibrationReference(reference.value, { point: tapPoint, kind: method }, sceneTransform)
    if (!point) {
      setNotice(method === "marker" ? "Keep the printed marker in view and tap again." : "Keep your index fingertip in view and tap again.")
      return
    }
    const timeout = setTimeout(() => {
      pendingCalibrationPoint.current = null
      setNotice("Point timed out. Hold the target in view and tap again.")
    }, calibrationCaptureWaitMs)
    pendingCalibrationPoint.current = { target: { point, kind: method }, validation, timeout }
    if (!tryCalibrationCaptureRef.current()) setNotice("Hold your gaze and target steady. Waiting for synchronized camera frames.")
  }

  const startRecording = async () => {
    if (!eyeSource || !sceneSource) return
    const session = {
      ...createSession(eyeSource.label, sceneSource.label, calibration, {
        cameraSources: { eye: eyeSource, scene: sceneSource },
        gazeOffset: offset,
      }),
      calibrationSamples: calibrationSamples.slice(),
      validationSamples: validationSamples.slice(),
    }
    try {
      const notificationPermission = await cameraRuntime.requestBackgroundPermission()
      if (!notificationPermission) throw new Error("Allow notifications before starting a background recording.")
      pendingGazeRowsRef.current = []
      pendingHandRowsRef.current = []
      pendingCaptureGapsRef.current = []
      recordingWriteQueueRef.current = Promise.resolve()
      const sceneSnapshotUri = await cameraRuntime.captureSceneSnapshot(session.id).catch(() => null)
      const savedMetadata = { ...session, sceneSnapshotUri, sceneDimensions: cameraDimensions.scene, sceneOrientation: sceneTransform }
      const recording = await cameraRuntime.startRecording(session.id, JSON.stringify(savedMetadata))
      const started = {
        ...savedMetadata,
        recordingStartedAtNs: recording.startedAtNs ?? null,
        recordingStartedAtWallMs: recording.startedAtWallMs ?? Date.now(),
      }
      sessionRef.current = started
      recordingRef.current = true
      setActiveSession(started)
      setSessionElapsedSeconds(0)
      setIsRecording(true)
      setNotice("Eye and scene video plus gaze data are recording locally.")
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not start local video recording.")
    }
  }

  const stopRecording = async () => {
    recordingRef.current = false
    setIsRecording(false)
    try {
      await persistRecordingBatchRef.current()
      await recordingWriteQueueRef.current
      const videos = await cameraRuntime.stopRecording("user")
      const current = sessionRef.current
      if (current) {
        const savedJson = await cameraRuntime.loadRecordingSession(current.id)
        const saved = savedJson ? JSON.parse(savedJson) as LocalSession : current
        const finished = {
          ...saved,
          stoppedAt: saved.stoppedAt ?? Date.now(),
          videos: mergeVideos(saved.videos, videos),
          calibrationSamples: calibrationSamples.slice(),
          validationSamples: validationSamples.slice(),
        }
        sessionRef.current = finished
        setActiveSession(finished)
      }
      setNotice("Eye and scene videos and gaze data were saved on this device.")
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not finalize camera videos.")
    }
  }
  stopRecordingRef.current = stopRecording

  const saveCurrentProfile = async () => {
    if (!calibration) return
    try {
      const profile = await saveProfile({
        id: "scene-" + calibration.fittedAt,
        name: profileName.trim() || "Scene calibration",
        model: calibration,
        updatedAt: Date.now(),
      })
      setProfiles(profile)
      setNotice("Calibration profile saved on this device.")
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not save this profile.")
    }
  }

  const applyProfile = (profile: SceneProfile) => {
    setCalibration(profile.model)
    setMethod(profile.model.method)
    setCalibrationSamples([])
    setValidationSamples([])
    setValidationSummary("Saved profile loaded · accuracy must be checked again on this device.")
    setCalibration((current) => current ? { ...current, verified: false } : current)
    setNotice("Saved scene profile loaded. Its accuracy check has not been re-used.")
  }

  const share = async (kind: "json" | "csv" | "heatmap", range?: HeatmapRange) => {
    if (!activeSession) return
    try {
      if (kind === "heatmap") await shareHeatmap(sessionRef.current ?? activeSession, range)
      else await shareSession(activeSession, kind)
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not export session data.")
    }
  }

  const shareRecordedVideo = async (video: VideoArtifact) => {
    try {
      await shareVideo(video)
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not share the camera video.")
    }
  }

  const canContinue = stageIndex === 0
    ? statuses.eye === "live"
    : stageIndex === 2
      ? eyeReady
      : stageIndex === 3
        ? statuses.eye === "live" && statuses.scene === "live"
        : stageIndex === 4
          ? !!calibration
          : true
  const stage = stages[stageIndex] ?? stages[0]
  const sourceRole = previewRole
  const roleSource = selectedSource(sourceRole)
  const secondaryRole: CameraRole = previewRole === "eye" ? "scene" : "eye"
  const previewStatus = statuses[previewRole]
  const editingEyeRegion = editingRegion && stageIndex === 1 && previewRole === "eye" && !isRecording
  const previewHeight = wide ? Math.max(210, Math.min(480, height - 200)) : Math.max(196, Math.min(320, height * 0.38))
  const secondaryStatus = statuses[secondaryRole]
  const secondaryObservation = secondaryRole === "eye" ? eyeObservation : null
  const eyeSourceWidth = cameraDimensions.eye.width
  const eyeSourceHeight = cameraDimensions.eye.height
  const eyeFrameWidth = eyeObservation?.value.width ?? (eyeTransform.rotation % 180 === 0 ? eyeSourceWidth : eyeSourceHeight)
  const eyeFrameHeight = eyeObservation?.value.height ?? (eyeTransform.rotation % 180 === 0 ? eyeSourceHeight : eyeSourceWidth)
  const eyeAspect = eyeFrameWidth / eyeFrameHeight
  const eyeOutputWidth = Math.max(1, Math.min(previewSize.width, previewSize.height * eyeAspect))
  const eyeOutputHeight = eyeOutputWidth / eyeAspect
  const eyeInputWidth = eyeTransform.rotation % 180 === 0 ? eyeOutputWidth : eyeOutputHeight
  const eyeInputHeight = eyeTransform.rotation % 180 === 0 ? eyeOutputHeight : eyeOutputWidth
  const sceneSourceWidth = cameraDimensions.scene.width
  const sceneSourceHeight = cameraDimensions.scene.height
  const sceneOutputWidthInFrame = sceneTransform.rotation % 180 === 0 ? sceneSourceWidth : sceneSourceHeight
  const sceneOutputHeightInFrame = sceneTransform.rotation % 180 === 0 ? sceneSourceHeight : sceneSourceWidth
  const sceneAspect = sceneOutputWidthInFrame / sceneOutputHeightInFrame
  const sceneOutputWidth = Math.max(1, previewSize.width, previewSize.height * sceneAspect)
  const sceneOutputHeight = sceneOutputWidth / sceneAspect
  const sceneInputWidth = sceneTransform.rotation % 180 === 0 ? sceneOutputWidth : sceneOutputHeight
  const sceneInputHeight = sceneTransform.rotation % 180 === 0 ? sceneOutputHeight : sceneOutputWidth
  const sceneInputLeft = (previewSize.width - sceneInputWidth) / 2
  const sceneInputTop = (previewSize.height - sceneInputHeight) / 2
  const orientedSceneWidth = sceneTransform.rotation % 180 === 0 ? sceneSourceWidth : sceneSourceHeight
  const orientedSceneHeight = sceneTransform.rotation % 180 === 0 ? sceneSourceHeight : sceneSourceWidth
  const eyeOutputLeft = (previewSize.width - eyeOutputWidth) / 2
  const eyeOutputTop = (previewSize.height - eyeOutputHeight) / 2
  const eyeInputLeft = (previewSize.width - eyeInputWidth) / 2
  const eyeInputTop = (previewSize.height - eyeInputHeight) / 2
  const eyePreviewStyle = eyeTransform.rotation !== 0 || eyeTransform.mirrorX || eyeTransform.mirrorY
    ? { transform: [
        { scaleX: eyeTransform.mirrorX ? -1 : 1 },
        { scaleY: eyeTransform.mirrorY ? -1 : 1 },
        { rotate: `${eyeTransform.rotation}deg` },
      ] }
    : undefined
  const scenePreviewStyle = sceneTransform.rotation !== 0 || sceneTransform.mirrorX || sceneTransform.mirrorY
    ? { transform: [
        { scaleX: sceneTransform.mirrorX ? -1 : 1 },
        { scaleY: sceneTransform.mirrorY ? -1 : 1 },
        { rotate: `${sceneTransform.rotation}deg` },
      ] }
    : undefined
  const mappedGazePreview = mappedGaze
    ? cameraPointToPreview(mappedGaze, orientedSceneWidth, orientedSceneHeight, previewSize.width, previewSize.height)
    : null
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <View style={styles.header}>
          {onBack ? <Pressable accessibilityRole="button" accessibilityLabel="Back to home" onPress={onBack} style={styles.backHomeButton}><Text style={styles.backHomeGlyph}>‹</Text></Pressable> : null}
          <View style={styles.brandLockup}>
            <View style={styles.brandMark}><View style={styles.brandEye}><View style={styles.brandDot} /></View></View>
            <View>
              <Text style={styles.brand}>GazeCore</Text>
              <Text style={styles.brandSub}>SCENE CAMERA</Text>
            </View>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Use dual-eye tracking" disabled={isRecording} onPress={onDual}><Text style={styles.linkText}>Dual eye</Text></Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.stageNavigation} contentContainerStyle={styles.stageNavigationContent}>
          {stages.map((item, index) => (
            <Pressable
              key={item.title}
              accessibilityRole="button"
              accessibilityState={{ selected: index === stageIndex, disabled: index > stageIndex }}
              disabled={index > stageIndex}
              onPress={() => setStageIndex(index)}
              style={styles.stageNavigationItem}
            >
              <Text style={[styles.stageNavigationNumber, index === stageIndex && styles.stageNavigationActive]}>{String(index + 1).padStart(2, "0")}</Text>
              <Text style={[styles.stageNavigationLabel, index === stageIndex && styles.stageNavigationActive, index > stageIndex && styles.stageNavigationDisabled]}>{item.title}</Text>
              {index < stages.length - 1 ? <Text style={styles.stageNavigationDivider}>›</Text> : null}
            </Pressable>
          ))}
        </ScrollView>

        <ScrollView
          ref={workspaceScroll}
          style={styles.workspaceScroll}
          removeClippedSubviews={false}
          keyboardShouldPersistTaps="handled"
        >
        <View style={[styles.workspace, wide && styles.workspaceWide]}>
          <View style={[styles.previewColumn, wide && styles.previewColumnWide]}>
            <View
              style={[styles.scenePreview, { height: previewHeight }]}
              onLayout={(event) => setPreviewSize({
                width: Math.max(1, event.nativeEvent.layout.width),
                height: Math.max(1, event.nativeEvent.layout.height),
              })}
            >
              {previewRole === "eye" ? (
                <>
                  <View pointerEvents="none" style={{ position: "absolute", left: eyeInputLeft, top: eyeInputTop, width: eyeInputWidth, height: eyeInputHeight }}>
                    <CameraPreview role="eye" mirror={false} style={[StyleSheet.absoluteFill, eyePreviewStyle]} />
                  </View>
                  <View pointerEvents="box-none" style={{ position: "absolute", left: eyeOutputLeft, top: eyeOutputTop, width: eyeOutputWidth, height: eyeOutputHeight }}>
                    {eyeObservation ? <LiveEyeTrackingOverlay
                      store={eyeObservationStore}
                      width={eyeFrameWidth}
                      height={eyeFrameHeight}
                      showRegion={stageIndex !== 1}
                      showStatus={!editingEyeRegion}
                    /> : null}
                    {stageIndex === 1 ? <EyeRegionEditor
                      region={eyeRegion}
                      frameWidth={eyeFrameWidth}
                      frameHeight={eyeFrameHeight}
                      previewWidth={eyeOutputWidth}
                      previewHeight={eyeOutputHeight}
                      editing={editingEyeRegion}
                      onCommit={setEyeRegion}
                    /> : null}
                  </View>
                </>
              ) : (
                <View pointerEvents="none" style={{ position: "absolute", left: sceneInputLeft, top: sceneInputTop, width: sceneInputWidth, height: sceneInputHeight }}>
                  <CameraPreview role="scene" mirror={false} style={[StyleSheet.absoluteFill, scenePreviewStyle]} />
                </View>
              )}
              {mappedGazePreview && previewRole === "scene" && stageIndex === 5 ? (
                <View pointerEvents="none" style={[
                  styles.gazeDot,
                  { left: `${mappedGazePreview[0] * 100}%`, top: `${mappedGazePreview[1] * 100}%` },
                ]} />
              ) : null}
              {previewRole === "scene" && stageIndex === 4 && method === "fingertip" && sceneObservation?.value.hands[0]?.landmarks[8] ? (() => {
                const fingertip = sceneObservation.value.hands[0].landmarks[8]
                const transformed = transformCameraPoint([fingertip.x, fingertip.y], sceneTransform)
                const point = cameraPointToPreview(transformed, orientedSceneWidth, orientedSceneHeight, previewSize.width, previewSize.height)
                return <View pointerEvents="none" style={[styles.referenceDot, { left: `${point[0] * 100}%`, top: `${point[1] * 100}%` }]} />
              })() : null}
              {previewRole === "scene" && stageIndex === 4 && method === "marker" && sceneObservation?.value.marker ? (() => {
                const marker = sceneObservation.value.marker.center
                const transformed = transformCameraPoint([marker.x, marker.y], sceneTransform)
                const point = cameraPointToPreview(transformed, orientedSceneWidth, orientedSceneHeight, previewSize.width, previewSize.height)
                return <View pointerEvents="none" style={[styles.referenceDot, styles.markerDot, { left: `${point[0] * 100}%`, top: `${point[1] * 100}%` }]} />
              })() : null}
              {previewStatus !== "live" ? (
                <View pointerEvents="none" style={styles.emptyPreview}>
                  <View style={styles.emptyCameraIcon}>
                    <View style={styles.cameraGlyphTop} />
                    <View style={styles.cameraGlyphBody}><View style={styles.cameraGlyphLens} /></View>
                  </View>
                  <Text style={styles.emptyPreviewText}>No camera connected</Text>
                </View>
              ) : null}
              {previewRole === "scene" && (stageIndex === 4 || stageIndex === 5) ? <Pressable
                accessibilityRole="button"
                accessibilityLabel={stageIndex === 4 ? "Capture gaze point at this scene location" : "Capture validation point at this scene location"}
                onPress={onScenePreviewPress}
                style={StyleSheet.absoluteFill}
              /> : null}
              {!editingEyeRegion ? <View style={styles.previewToolbar} pointerEvents="box-none">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Change ${previewRole === "eye" ? "eye" : "scene"} camera source`}
                  onPress={() => setCameraPickerRole(previewRole)}
                  style={styles.previewSourceChip}
                >
                  <View style={[styles.liveDot, previewStatus === "live" && styles.liveDotOn]} />
                  <View style={styles.previewSourceCopy}>
                    <Text style={styles.previewSourceRole}>{previewRole === "eye" ? "Eye" : "Scene"}</Text>
                    <Text style={styles.previewSourceName} numberOfLines={1}>{roleSource?.label ?? "Choose camera"}</Text>
                  </View>
                  <Text style={styles.previewSourceChevron}>⌄</Text>
                </Pressable>
                <IconButton glyph="⇄" label="Switch preview camera" onPress={() => {
                  setEditingRegion(false)
                  setPreviewRole((current) => current === "eye" ? "scene" : "eye")
                }} />
                <IconButton glyph="⟳" label="Refresh camera list" onPress={() => void cameraRuntime.discoverSources().then((found) => {
                  setSources((current) => [...found, ...current.filter((item) => item.kind === "stream")])
                }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not refresh cameras."))} />
              </View> : null}
              {!editingEyeRegion ? <View style={styles.previewTransformToolbar} pointerEvents="box-none">
                <IconButton glyph="↺" label="Rotate camera counterclockwise 90 degrees" disabled={isRecording} onPress={() => transformPreview((current) => ({ ...current, rotation: (current.rotation + 270) % 360 }))} />
                <IconButton glyph="↻" label="Rotate camera clockwise 90 degrees" disabled={isRecording} onPress={() => transformPreview((current) => ({ ...current, rotation: (current.rotation + 90) % 360 }))} />
                <IconButton glyph="⇋" label="Mirror camera horizontally" disabled={isRecording} onPress={() => transformPreview((current) => ({ ...current, mirrorX: !current.mirrorX }))} />
                <IconButton glyph="↕" label="Flip camera vertically" disabled={isRecording} onPress={() => transformPreview((current) => ({ ...current, mirrorY: !current.mirrorY }))} />
                <IconButton glyph="⟲" label="Reset camera orientation" disabled={isRecording} onPress={resetPreviewTransform} />
              </View> : null}
            </View>
            {previewRole === "eye" && stageIndex === 1 && !isRecording ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: editingEyeRegion }}
                onPress={() => setEditingRegion((editing) => !editing)}
                style={styles.editRegionButton}
              >
                <Text style={styles.linkText}>{editingEyeRegion ? "Done" : "Edit ROI"}</Text>
              </Pressable>
            ) : null}
            {stageIndex >= 3 ? <View style={styles.eyeTile}>
              <View pointerEvents="none" style={styles.eyePreview}>
                <CameraPreview role={secondaryRole} mirror={false} style={[StyleSheet.absoluteFill, secondaryRole === "eye" ? eyePreviewStyle : undefined]} />
                {secondaryRole === "eye" && secondaryObservation ? <LiveEyeTrackingOverlay
                  store={eyeObservationStore}
                  width={secondaryObservation.value.width}
                  height={secondaryObservation.value.height}
                  showRegion={false}
                  showStatus={false}
                /> : null}
              </View>
              <View style={styles.eyeTileCopy}>
                <Text style={styles.eyeTileTitle}>{secondaryRole === "eye" ? "Eye camera" : "Scene camera"}</Text>
                <Text style={styles.eyeTileStatus}>{secondaryObservation?.value.status === "tracking"
                  ? "Pupil " + Math.round((secondaryObservation.value.pupil?.confidence ?? 0) * 100) + "%"
                  : statusText(secondaryStatus)}</Text>
              </View>
              <View style={[styles.statusPill, secondaryStatus === "live" && styles.statusPillOn]}>
                <Text style={[styles.statusPillText, secondaryStatus === "live" && styles.statusPillTextOn]}>{secondaryStatus === "live" ? "LIVE" : statusText(secondaryStatus).toUpperCase()}</Text>
              </View>
            </View> : null}
          </View>

          <View style={[styles.controlsContent, wide && styles.controlsColumnWide]}>
            <Text style={styles.title}>{stage.title}</Text>
            {stageIndex !== 0 && stageIndex !== 3 ? <Text style={styles.help}>{stage.help}</Text> : null}
            {stageIndex === 0 ? <SavedHeatmaps kind="single" activeId={isRecording ? activeSession?.id : null} /> : null}

            {stageIndex === 1 ? (
              <View style={styles.sourceCard}>
                <Text style={styles.sectionLabel}>EYE REGION</Text>
                <Text style={styles.bodyText}>{editingEyeRegion
                  ? "Drag inside to move, drag a handle to resize, or drag outside to draw a new region."
                  : "Tap Edit ROI on the eye preview to adjust the region."}</Text>
                <View style={styles.buttonRow}>
                  <ActionButton label="Full frame" subtle onPress={() => setEyeRegion({ x: 0, y: 0, width: eyeFrameWidth, height: eyeFrameHeight })} />
                  <ActionButton label="Reset" subtle onPress={() => setEyeRegion({
                    x: Math.round(eyeFrameWidth * 0.075),
                    y: Math.round(eyeFrameHeight * 0.075),
                    width: Math.round(eyeFrameWidth * 0.85),
                    height: Math.round(eyeFrameHeight * 0.85),
                  })} />
                </View>
                <Text style={styles.sectionLabel}>PUPIL DETECTION</Text>
                <View style={styles.chipRow}>
                  <MethodChip label="Auto threshold" selected={thresholdMode === "auto"} onPress={() => setThresholdMode("auto")} />
                  <MethodChip label="Manual" selected={thresholdMode === "manual"} onPress={() => setThresholdMode("manual")} />
                </View>
                {thresholdMode === "manual" ? <View style={styles.offsetRow}>
                  <Text style={styles.offsetLabel}>THRESHOLD</Text>
                  <Pressable style={styles.smallButton} onPress={() => setThreshold((value) => Math.max(0, value - 5))}><Text style={styles.smallButtonText}>−</Text></Pressable>
                  <Text style={styles.offsetValue}>{threshold}</Text>
                  <Pressable style={styles.smallButton} onPress={() => setThreshold((value) => Math.min(255, value + 5))}><Text style={styles.smallButtonText}>+</Text></Pressable>
                </View> : null}
                {trackerMessage ? <View style={styles.errorCard}><Text style={styles.errorText}>{trackerMessage}</Text></View> : null}
              </View>
            ) : null}

            {stageIndex === 2 ? (
              <View style={styles.sourceCard}>
                <Text style={styles.sectionLabel}>SPATIAL EYE MODEL</Text>
                <Text style={styles.bodyText}>{eyeObservation?.value.model
                  ? `${eyeObservation.value.model.samples} frames · ${Math.round(eyeObservation.value.model.coverage * 100)}% movement coverage`
                  : "Look around the camera view to fit the model."}</Text>
                <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${eyeObservation?.value.model?.progress ?? 0}%` }]} /></View>
                <Text style={styles.noticeText}>{eyeObservation?.value.model?.ready
                  ? "The eye model is ready to lock. Keep your head still while exploring the edge of the eye region."
                  : "Keep your head still and move your pupil toward different edges and corners."}</Text>
                <View style={styles.buttonRow}>
                  <ActionButton label={modelLocked ? "Unlock model" : "Lock eye model"} disabled={!modelLocked && !eyeObservation?.value.model?.ready} onPress={() => {
                    const nextLocked = !modelLocked
                    modelLockedRef.current = nextLocked
                    setModelLocked(nextLocked)
                    configureTracker()
                    setNotice(nextLocked ? "Eye model locked." : "Eye model unlocked. Move your pupil to rebuild it.")
                  }} />
                  <ActionButton label="Rebuild" subtle onPress={() => {
                    modelLockedRef.current = false
                    setModelLocked(false)
                    setEyeObservation(null)
                    eyeFramePump.current!.reset()
                    sendTrackerMessage({ type: "reset" })
                    setNotice("Model cleared. Move your pupil across the eye region to rebuild it.")
                  }} />
                </View>
                <Text style={styles.sectionLabel}>CAMERA GEOMETRY</Text>
                <View style={styles.numberFieldRow}>
                  <Text style={styles.bodyText}>Field of view · °</Text>
                  <TextInput keyboardType="decimal-pad" value={cameraFovText} onChangeText={(value) => {
                    setCameraFovText(value)
                    const next = Number(value)
                    if (value.trim() && next >= 10 && next <= 140) setCameraFov(next)
                  }} onEndEditing={() => setCameraFovText(String(cameraFov))} style={styles.numberInput} accessibilityLabel="Eye camera field of view" />
                </View>
                <View style={styles.numberFieldRow}>
                  <Text style={styles.bodyText}>Eye radius · mm</Text>
                  <TextInput keyboardType="decimal-pad" value={eyeRadiusText} onChangeText={(value) => {
                    setEyeRadiusText(value)
                    const next = Number(value)
                    if (value.trim() && next >= 8 && next <= 16) setEyeRadiusMm(next)
                  }} onEndEditing={() => setEyeRadiusText(String(eyeRadiusMm))} style={styles.numberInput} accessibilityLabel="Eye radius in millimeters" />
                </View>
                <View style={styles.noticeCard}><Text style={styles.noticeText}>{eyeReady ? "Eye model locked · fresh gaze rays enabled" : trackerMessage || eyeObservation?.value.lossReason || "Waiting for the shared web tracker to analyze eye frames."}</Text></View>
              </View>
            ) : null}

            {stageIndex === 4 ? (
              <View style={styles.sourceCard}>
                <Text style={styles.sectionLabel}>CALIBRATION METHOD</Text>
                <View style={styles.chipRow}>
                  <MethodChip label="Fingertip" selected={method === "fingertip"} onPress={() => { setMethod("fingertip"); setCalibrationSamples([]); setCalibration(null) }} />
                  <MethodChip label="Marker" selected={method === "marker"} onPress={() => { setMethod("marker"); setCalibrationSamples([]); setCalibration(null) }} />
                  <MethodChip label="One point" selected={method === "one-point"} onPress={() => { setMethod("one-point"); setCalibrationSamples([]); setCalibration(null) }} />
                </View>
                <View style={styles.noticeCard}>
                  <Text style={styles.noticeText}>{method === "one-point"
                    ? "Tap one known point where you are looking. This creates an unverified estimate."
                    : method === "fingertip"
                      ? "Hold one fingertip in view and tap anywhere in the preview to capture its detected position. Capture nine positions across the view."
                      : "Hold the printed calibration marker in view and tap anywhere in the preview to capture its detected center. Capture nine positions across the view."}</Text>
                </View>
                <Text style={styles.bodyText}>Calibration points: {calibrationSamples.length} / {method === "one-point" ? 1 : 9}</Text>
                {calibration ? <Text style={styles.readyText}>Mapping fitted · {calibration.sampleCount} samples</Text> : null}
                {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}
              </View>
            ) : null}

            {stageIndex === 5 ? (
              <View style={styles.sourceCard}>
                <Text style={styles.sectionLabel}>LIVE MAPPING</Text>
                <Text style={styles.bodyText}>{validationSummary || (calibration?.verified ? "Accuracy checked" : "Accuracy not checked")}</Text>
                <Text style={styles.bodyText}>Gaze: {mappedGaze ? (mappedGaze[0] * previewSize.width).toFixed(0) + " × " + (mappedGaze[1] * previewSize.height).toFixed(0) + " px" : "unavailable"}</Text>
                <View style={styles.buttonRow}>
                  <ActionButton label={validationMode ? "Capturing · tap preview" : "Check five points"} disabled={!calibration} onPress={() => { setValidationMode(true); setValidationSamples([]); setValidationSummary("Tap five fresh reference locations in the scene view.") }} />
                  <ActionButton label="Save profile" disabled={!calibration} subtle onPress={() => void saveCurrentProfile()} />
                </View>
                <TextInput value={profileName} onChangeText={setProfileName} placeholder="Profile name" placeholderTextColor={colors.muted} style={styles.input} accessibilityLabel="Calibration profile name" />
                {profiles.length > 0 ? <Text style={styles.sectionLabel}>SAVED PROFILES</Text> : null}
                {profiles.map((profile) => <Pressable key={profile.id} onPress={() => applyProfile(profile)} style={styles.profileRow}><Text style={styles.profileName}>{profile.name}</Text><Text style={styles.profileMeta}>{profile.model.method} · {new Date(profile.updatedAt).toLocaleDateString()}</Text></Pressable>)}
                <Text style={styles.sectionLabel}>LIVE OFFSET</Text>
                <Text style={styles.sectionLabel}>CAMERA DELAY · {cameraDelayMs} MS</Text>
                <View style={styles.offsetRow}>
                  <Text style={styles.offsetLabel}>PAIRING</Text>
                  <Pressable style={styles.smallButton} accessibilityRole="button" accessibilityLabel="Decrease camera delay" onPress={() => setCameraDelayMs((value) => Math.max(-500, value - 25))}><Text style={styles.smallButtonText}>−</Text></Pressable>
                  <Text style={styles.offsetValue}>{cameraDelayMs} ms</Text>
                  <Pressable style={styles.smallButton} accessibilityRole="button" accessibilityLabel="Increase camera delay" onPress={() => setCameraDelayMs((value) => Math.min(500, value + 25))}><Text style={styles.smallButtonText}>+</Text></Pressable>
                </View>
                <View style={styles.offsetRow}>
                  <Text style={styles.offsetLabel}>X</Text><Pressable style={styles.smallButton} onPress={() => setOffset(([x, y]) => [x - 0.01, y])}><Text style={styles.smallButtonText}>−</Text></Pressable><Text style={styles.offsetValue}>{offset[0].toFixed(2)}</Text><Pressable style={styles.smallButton} onPress={() => setOffset(([x, y]) => [x + 0.01, y])}><Text style={styles.smallButtonText}>+</Text></Pressable>
                  <Text style={styles.offsetLabel}>Y</Text><Pressable style={styles.smallButton} onPress={() => setOffset(([x, y]) => [x, y - 0.01])}><Text style={styles.smallButtonText}>−</Text></Pressable><Text style={styles.offsetValue}>{offset[1].toFixed(2)}</Text><Pressable style={styles.smallButton} onPress={() => setOffset(([x, y]) => [x, y + 0.01])}><Text style={styles.smallButtonText}>+</Text></Pressable>
                </View>
                <View style={styles.recordCard}>
                  <Text style={styles.recordTitle}>{isRecording ? "Recording eye + scene video" : activeSession ? "Local session ready" : "No local session"}</Text>
                  <Text style={styles.recordMeta}>{activeSession ? activeSession.records.length + " gaze rows · " + Math.min(10, Math.floor(sessionElapsedSeconds / 60)) + " min / " + Math.floor(MAX_SESSION_DURATION_MS / 60000) + " min" : "Data and video stay on this device."}</Text>
                  <ActionButton label={isRecording ? "Stop recording" : "Record session"} disabled={statuses.eye !== "live" || statuses.scene !== "live"} onPress={() => void (isRecording ? stopRecording() : startRecording())} />
                  {activeSession && !isRecording ? <View style={styles.chipRow}>
                    <MethodChip label="JSON" onPress={() => void share("json")} />
                    <MethodChip label="CSV" onPress={() => void share("csv")} />
                  </View> : null}
                  {activeSession ? <HeatmapRangeControls key={activeSession.id} durationMs={heatmapRecordingDuration(activeSession)} onExport={(range) => void share("heatmap", range)} /> : null}
                  <SavedHeatmaps kind="single" activeId={isRecording ? activeSession?.id : null} />
                  {activeSession?.videos.map((video) => <Pressable key={video.uri} onPress={() => void shareRecordedVideo(video)} style={styles.profileRow}><Text style={styles.profileName}>{video.role === "eye" ? "Eye camera video" : "Scene camera video"}</Text><Text style={styles.profileMeta}>{(video.sizeBytes / (1024 * 1024)).toFixed(1)} MB · Share</Text></Pressable>)}
                  <Text style={styles.finePrint}>{activeSession ? `${activeSession.handObservations.length} hand observations · ${activeSession.videos.length} video files` : "Eye and scene videos are encoded locally when recording starts."}</Text>
                </View>
              </View>
            ) : null}

            {runtimeError ? <View style={styles.errorCard}><Text style={styles.errorText}>{runtimeError}</Text></View> : null}
            {notice && stageIndex !== 4 ? <Text style={styles.noticeText}>{notice}</Text> : null}
          </View>
        </View>
        </ScrollView>

        <Modal
          visible={cameraPickerRole !== null}
          transparent
          animationType="slide"
          onRequestClose={() => setCameraPickerRole(null)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setCameraPickerRole(null)}>
            <Pressable style={styles.sourceSheet} onPress={(event) => event.stopPropagation()}>
              {cameraPickerRole ? <SourceControls
                role={cameraPickerRole}
                kind={sourceKinds[cameraPickerRole]}
                selectedSource={selectedSource(cameraPickerRole)}
                excludeSourceId={cameraPickerRole === "scene" ? eyeSource?.id : undefined}
                sources={sources}
                streamUrl={streamUrls[cameraPickerRole]}
                streamError={streamErrors[cameraPickerRole]}
                status={statuses[cameraPickerRole]}
                isConnecting={isConnecting}
                canConnect={sourceKinds[cameraPickerRole] === "stream"
                  ? streamUrls[cameraPickerRole].trim().length > 0
                  : selectedSource(cameraPickerRole)?.kind === sourceKinds[cameraPickerRole]}
                onKindChange={(kind) => changeSourceKind(cameraPickerRole, kind)}
                onSourceSelect={selectSource}
                onResolutionSelect={selectResolution}
                onStreamUrlChange={(value) => setStreamUrl(cameraPickerRole, value)}
                onRefresh={() => void cameraRuntime.discoverSources().then((found) => {
                  setSources((current) => [...found, ...current.filter((item) => item.kind === "stream")])
                }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not refresh cameras."))}
                onConnect={() => {
                  setCameraPickerRole(null)
                  void (cameraPickerRole === "eye" ? connectEyeCamera() : connectPair())
                }}
                onDisconnect={() => { setCameraPickerRole(null); void cameraRuntime.close(); setStatuses(initialStatuses) }}
                onClose={() => setCameraPickerRole(null)}
                connectLabel={statuses[cameraPickerRole] === "live" ? "Reconnect" : "Connect"}
              /> : null}
            </Pressable>
          </Pressable>
        </Modal>

        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to previous step"
            disabled={stageIndex === 0}
            onPress={() => setStageIndex((index) => Math.max(0, index - 1))}
            style={[styles.backButton, stageIndex === 0 && styles.buttonDisabled]}
          >
            <Text style={styles.backText}>Back</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go to next step"
            disabled={stageIndex === stages.length - 1 || !canContinue}
            onPress={() => setStageIndex((index) => Math.min(stages.length - 1, index + 1))}
            style={[styles.nextButton, (stageIndex === stages.length - 1 || !canContinue) && styles.buttonDisabled]}
          >
            <Text style={styles.nextText}>{stageIndex === stages.length - 1 ? "Done" : "Continue"}</Text>
            <Text style={styles.nextArrow}>›</Text>
          </Pressable>
        </View>
        {trackerAssetUri ? (
          <WebView
            ref={trackerViewRef}
            source={{ uri: trackerAssetUri }}
            style={styles.trackerWebView}
            containerStyle={styles.trackerWebView}
            onMessage={onTrackerMessage}
            allowFileAccess
            allowFileAccessFromFileURLs
            originWhitelist={["file://", "about:"]}
          />
        ) : null}
      </View>
    </SafeAreaView>
  )
}

type SourceControlsProps = {
  role: CameraRole
  kind: CameraSourceKind
  selectedSource: CameraSource | null
  excludeSourceId?: string
  sources: CameraSource[]
  streamUrl: string
  streamError: string
  status: CameraSourceStatus
  isConnecting: boolean
  canConnect: boolean
  onKindChange: (kind: CameraSourceKind) => void
  onSourceSelect: (role: CameraRole, source: CameraSource) => void
  onResolutionSelect: (role: CameraRole, source: CameraSource, mode?: CameraMode) => void
  onStreamUrlChange: (value: string) => void
  onRefresh: () => void
  onConnect: () => void
  onDisconnect: () => void
  onClose: () => void
  connectLabel: string
}

function SourceControls(props: SourceControlsProps) {
  const [cameraListOpen, setCameraListOpen] = useState(false)
  const availableSources = props.sources.filter((source) => source.kind === props.kind)
  const kindOptions: { value: CameraSourceKind; label: string }[] = [
    { value: "builtin", label: "Phone" },
    { value: "uvc", label: "USB" },
    { value: "stream", label: "MJPEG URL" },
  ]

  return (
    <View style={styles.sourceCard}>
      <View style={styles.cardHeadingRow}>
        <Text style={styles.pickerTitle}>{props.role === "eye" ? "Eye camera" : "Scene camera"}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close camera source selector" onPress={props.onClose} hitSlop={8}>
          <Text style={styles.linkText}>Done</Text>
        </Pressable>
      </View>
      <View style={styles.sourceTypeRow} accessibilityRole="radiogroup" accessibilityLabel="Camera source type">
        {kindOptions.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: props.kind === option.value }}
            onPress={() => props.onKindChange(option.value)}
            style={[styles.sourceTypeButton, props.kind === option.value && styles.sourceTypeButtonSelected]}
          >
            <Text style={[styles.sourceTypeText, props.kind === option.value && styles.sourceTypeTextSelected]}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
      {props.kind === "stream" ? (
        <>
          <TextInput
            value={props.streamUrl}
            onChangeText={props.onStreamUrlChange}
            placeholder="http://192.168.1.20:81/stream"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="MJPEG stream URL"
            style={styles.input}
          />
          {props.streamError ? <Text style={styles.errorText}>{props.streamError}</Text> : null}
        </>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Select camera"
            accessibilityHint="Opens the list of detected cameras"
            accessibilityState={{ expanded: cameraListOpen }}
            onPress={() => setCameraListOpen((open) => !open)}
            style={styles.cameraDropdown}
          >
            <Text style={[styles.cameraDropdownText, !props.selectedSource && styles.cameraDropdownPlaceholder]} numberOfLines={1}>
              {props.selectedSource?.kind === props.kind ? props.selectedSource.label : "Select camera"}
            </Text>
            <Text style={styles.cameraDropdownMeta}>{props.status === "live" ? "Connected" : cameraListOpen ? "⌃" : "⌄"}</Text>
          </Pressable>
          {cameraListOpen ? <View style={styles.cameraPickerList}>
            {availableSources.length ? availableSources.map((source) => {
              const excluded = source.id === props.excludeSourceId
              return (
                <Pressable
                  key={source.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: props.selectedSource?.id === source.id, disabled: excluded }}
                  disabled={excluded}
                  onPress={() => { props.onSourceSelect(props.role, source); setCameraListOpen(false) }}
                  style={[styles.cameraOption, excluded && styles.cameraOptionDisabled]}
                >
                  <Text style={styles.cameraOptionName}>{source.label}</Text>
                  <Text style={styles.cameraOptionMeta}>{excluded ? "Eye camera" : props.selectedSource?.id === source.id ? "✓" : source.facing === "front" ? "Front" : source.facing === "back" ? "Back" : "Camera"}</Text>
                </Pressable>
              )
            }) : <Text style={styles.placeholderText}>{props.kind === "uvc" ? "No USB cameras detected." : "No phone cameras detected."}</Text>}
          </View> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Refresh camera list" onPress={props.onRefresh} style={styles.linkButton}>
            <Text style={styles.linkText}>Refresh camera list</Text>
          </Pressable>
        </>
      )}
      {props.kind === "stream" ? <Text style={styles.finePrint}>Paste an HTTP(S) MJPEG stream URL that your device can play.</Text> : null}
      {props.selectedSource?.kind === props.kind && props.kind !== "stream" ? (
        <SourceResolution
          key={props.selectedSource.id}
          source={props.selectedSource}
          disabled={props.isConnecting || ["live", "connecting", "reconnecting"].includes(props.status)}
          onSelect={(source, mode) => props.onResolutionSelect(props.role, source, mode)}
        />
      ) : null}
      <View style={styles.sourceActions}>
        <Pressable
          accessibilityRole="button"
          disabled={props.isConnecting || !props.canConnect}
          onPress={props.onConnect}
          style={[styles.actionButton, styles.connectButton, (props.isConnecting || !props.canConnect) && styles.buttonDisabled]}
        >
          {props.isConnecting ? <ActivityIndicator color={colors.background} /> : <Text style={styles.actionText}>{props.connectLabel}</Text>}
        </Pressable>
        {["live", "connecting", "reconnecting", "stalled"].includes(props.status) ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Disconnect camera" onPress={props.onDisconnect} style={styles.disconnectButton}>
            <Text style={styles.actionTextSubtle}>Disconnect</Text>
          </Pressable>
        ) : null}
      </View>

    </View>
  )
}

function modeKey(mode?: CameraMode) {
  return mode ? `${mode.width}x${mode.height}-${mode.fps}-${mode.format ?? ""}-${mode.interval100ns ?? ""}` : ""
}

function SourceResolution({ source, disabled, onSelect }: {
  source: CameraSource
  disabled: boolean
  onSelect: (source: CameraSource, mode?: CameraMode) => void
}) {
  const [open, setOpen] = useState(false)
  const [modes, setModes] = useState<CameraMode[] | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!open || modes) return
    let cancelled = false
    void (async () => {
      try {
        if (!(await cameraRuntime.requestPermission(source.id))) throw new Error("Camera access was not granted.")
        const found = orderCameraModes(await cameraRuntime.getCameraModes(source.id))
        if (!cancelled) setModes(found.filter((mode) => mode.format !== "camera-jpeg"))
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not read camera modes.")
      }
    })()
    return () => { cancelled = true }
  }, [open, source.id, modes])
  const selected = modeKey(source.selectedMode)
  const choose = (mode?: CameraMode) => {
    if (modeKey(mode) !== selected) onSelect(source, mode)
    setOpen(false)
  }
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open, disabled }} disabled={disabled} onPress={() => {
        setError("")
        setOpen(!open)
      }} style={styles.linkButton}>
        <Text style={styles.linkText}>Resolution & FPS {open ? "⌃" : "⌄"}</Text>
      </Pressable>
      <Text style={styles.finePrint}>{source.selectedMode
        ? `${source.selectedMode.width} × ${source.selectedMode.height} · ${Number(source.selectedMode.fps.toFixed(3))} FPS`
        : "Automatic"}</Text>
      {disabled ? <Text style={styles.finePrint}>Disconnect the camera to change its mode.</Text> : null}
      {open && !disabled ? (
        <ScrollView style={styles.cameraPickerList} nestedScrollEnabled>
          {error ? <Text style={styles.errorText}>{error}</Text> : !modes ? <ActivityIndicator color={colors.muted} /> : null}
          {modes?.length ? <CameraModeSelector modes={modes} selected={source.selectedMode}
            onApply={(mode) => choose(mode)} onAutomatic={() => choose()} /> : null}
          {modes && !modes.length ? <Text style={styles.placeholderText}>No supported modes reported.</Text> : null}
        </ScrollView>
      ) : null}
    </View>
  )
}

function MethodChip({ label, selected = false, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.chip, selected && styles.chipSelected]}>
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </Pressable>
  )
}

function IconButton({ glyph, label, onPress, disabled = false }: { glyph: string; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={[styles.previewIconButton, disabled && styles.buttonDisabled]}
    >
      <Text style={styles.previewIconGlyph}>{glyph}</Text>
    </Pressable>
  )
}

function ActionButton({ label, onPress, disabled = false, subtle = false }: { label: string; onPress: () => void; disabled?: boolean; subtle?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.actionButton, subtle && styles.actionButtonSubtle, disabled && styles.buttonDisabled]}>
      <Text style={[styles.actionText, subtle && styles.actionTextSubtle]}>{label}</Text>
    </Pressable>
  )
}

function statusText(status: CameraSourceStatus): string {
  switch (status) {
    case "available": return "available"
    case "permission-required": return "permission needed"
    case "connecting": return "connecting"
    case "live": return "live"
    case "reconnecting": return "reconnecting"
    case "stalled": return "stalled"
    case "unsupported": return "unsupported"
    default: return "disconnected"
  }
}

function cameraPointToPreview(point: Point, sourceWidth: number, sourceHeight: number, previewWidth: number, previewHeight: number): Point {
  if (sourceWidth <= 0 || sourceHeight <= 0 || previewWidth <= 0 || previewHeight <= 0) return point
  const sourceAspect = sourceWidth / sourceHeight
  const previewAspect = previewWidth / previewHeight
  if (sourceAspect > previewAspect) {
    const visibleWidth = previewAspect / sourceAspect
    return [(point[0] - (1 - visibleWidth) / 2) / visibleWidth, point[1]]
  }
  const visibleHeight = sourceAspect / previewAspect
  return [point[0], (point[1] - (1 - visibleHeight) / 2) / visibleHeight]
}

function previewPointToCamera(point: Point, sourceWidth: number, sourceHeight: number, previewWidth: number, previewHeight: number): Point {
  if (sourceWidth <= 0 || sourceHeight <= 0 || previewWidth <= 0 || previewHeight <= 0) return point
  const sourceAspect = sourceWidth / sourceHeight
  const previewAspect = previewWidth / previewHeight
  if (sourceAspect > previewAspect) {
    const visibleWidth = previewAspect / sourceAspect
    const margin = (1 - visibleWidth) / 2
    return [Math.max(0, Math.min(1, point[0] * visibleWidth + margin)), point[1]]
  }
  const visibleHeight = sourceAspect / previewAspect
  const margin = (1 - visibleHeight) / 2
  return [point[0], Math.max(0, Math.min(1, point[1] * visibleHeight + margin))]
}

function transformEyeRegion(
  region: { x: number; y: number; width: number; height: number },
  previous: CameraTransform,
  next: CameraTransform,
) {
  let result = { ...region }
  const turns = ((next.rotation - previous.rotation + 360) % 360) / 90
  const [baseWidth, baseHeight] = previous.rotation % 180 === 0 ? [640, 480] : [480, 640]
  let width = baseWidth
  let height = baseHeight
  for (let turn = 0; turn < turns; turn += 1) {
    result = { x: height - result.y - result.height, y: result.x, width: result.height, height: result.width }
    ;[width, height] = [height, width]
  }
  if (next.mirrorX !== previous.mirrorX) result.x = width - result.x - result.width
  if (next.mirrorY !== previous.mirrorY) result.y = height - result.y - result.height
  return result
}

function mergeVideos(existing: VideoArtifact[], incoming: VideoArtifact[]): VideoArtifact[] {
  const byUri = new Map(existing.map((video) => [video.uri, video]))
  for (const video of incoming) byUri.set(video.uri, video)
  return [...byUri.values()]
}

function appendObservedFrame(
  session: LocalSession,
  receivedEye: ReceivedEye,
  receivedScene: ReceivedScene | null,
  calibration: CalibrationModel | null,
  offset: Point,
  cameraDelayMs: number,
  sceneTransform: CameraTransform,
): LocalSession {
  const eye = receivedEye.value
  if (session.records.at(-1)?.eyeFrameId === eye.frameId) return session
  const startedAtNs = typeof session.recordingStartedAtNs === "number" ? session.recordingStartedAtNs : null
  if (startedAtNs !== null && eye.timestampNs < startedAtNs) return session
  const now = Date.now()
  const scene = receivedScene && now - receivedScene.receivedAt <= 250 && (startedAtNs === null || receivedScene.value.timestampNs >= startedAtNs) ? receivedScene.value : null
  const feature = eye.gazeFeature ? [eye.gazeFeature.x, eye.gazeFeature.y] as Point : null
  const mapped = calibration && feature ? mapGaze(calibration, feature) : null
  const gaze = mapped ? [mapped[0] + offset[0], mapped[1] + offset[1]] as Point : null
  const eyeFresh = now - receivedEye.receivedAt <= 250
  const inFrame = !!gaze && gaze.every((value) => value >= 0 && value <= 1)
  const record = {
    elapsedMs: recordingElapsedMs(scene?.timestampNs ?? eye.timestampNs, startedAtNs, now, session.recordingStartedAtWallMs ?? session.startedAt),
    eyeFrameId: eye.frameId,
    eyeTimestampNs: eye.timestampNs,
    sceneFrameId: scene?.frameId ?? null,
    sceneTimestampNs: scene?.timestampNs ?? null,
    confidence: eye.pupil?.confidence ?? 0,
    pupil: eye.pupil ? {
      x: eye.pupil.x,
      y: eye.pupil.y,
      major: eye.pupil.major,
      minor: eye.pupil.minor,
      angle: eye.pupil.angle,
    } : null,
    feature,
    gaze,
    scenePixels: gaze && scene
      ? [
          gaze[0] * (sceneTransform.rotation % 180 === 0 ? scene.width : scene.height),
          gaze[1] * (sceneTransform.rotation % 180 === 0 ? scene.height : scene.width),
        ] as Point
      : null,
    cameraDelayMs,
    valid: eyeFresh && eye.status === "tracking" && inFrame && !!calibration?.verified && !!scene,
    reason: !eyeFresh ? "Pupil frame stale" : eye.status !== "tracking" ? eye.lossReason ?? "Pupil unavailable" : !scene ? "Scene frame stale" : !calibration ? "Calibration unavailable" : !calibration.verified ? "Accuracy check required" : !inFrame ? "Gaze outside scene view" : "",
    extrapolated: !!feature && !!calibration && (
      feature[0] < calibration.bounds.min[0] || feature[0] > calibration.bounds.max[0] ||
      feature[1] < calibration.bounds.min[1] || feature[1] > calibration.bounds.max[1]
    ),
  }
  let next = appendGazeRecord(session, record)
  if (scene && scene.frameId !== session.handObservations.at(-1)?.frameId && session.handObservations.length < MAX_HAND_OBSERVATIONS) {
    const observations = scene.hands.map((hand) => ({
      elapsedMs: now - session.startedAt,
      frameId: scene.frameId,
      timestampNs: scene.timestampNs,
      confidence: hand.confidence,
      handedness: hand.handedness,
      landmarks: hand.landmarks,
    }))
    next = { ...next, handObservations: [...next.handObservations, ...observations].slice(0, MAX_HAND_OBSERVATIONS) }
  }
  return next
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  page: { flex: 1, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  trackerWebView: { position: "absolute", left: -2, bottom: -2, width: 1, height: 1, opacity: 0 },
  header: { height: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  backHomeButton: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center", marginRight: 10 },
  backHomeGlyph: { color: colors.text, fontSize: 28, lineHeight: 30, marginTop: -2 },
  brandLockup: { flexDirection: "row", alignItems: "center", gap: 11 },
  brandMark: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  brandEye: { width: 17, height: 12, borderWidth: 1.5, borderColor: colors.accentStrong, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  brandDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.accentStrong },
  brand: { color: colors.text, fontSize: 18, fontWeight: "600", letterSpacing: -0.3 },
  brandSub: { marginTop: 2, color: colors.muted, fontSize: 9, fontWeight: "600", letterSpacing: 1.2 },
  stageNavigation: { flexGrow: 0, height: 42, marginBottom: 5 },
  stageNavigationContent: { alignItems: "center", gap: 8, paddingRight: 8 },
  stageNavigationItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  stageNavigationNumber: { color: colors.muted, fontSize: 10, fontWeight: "700" },
  stageNavigationActive: { color: colors.accentStrong },
  stageNavigationLabel: { color: colors.text, fontSize: 11, fontWeight: "500" },
  stageNavigationDisabled: { color: colors.muted, opacity: 0.55 },
  stageNavigationDivider: { color: colors.border, fontSize: 16, marginLeft: 3 },
  workspaceScroll: { flex: 1 },
  workspace: { gap: spacing.sm },
  workspaceWide: { flexDirection: "row", alignItems: "flex-start", gap: spacing.lg },
  previewColumn: { minWidth: 0 },
  previewColumnWide: { flex: 1.5 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted },
  liveDotOn: { backgroundColor: colors.accentStrong },
  scenePreview: { borderRadius: 11, borderColor: colors.border, borderWidth: 1, backgroundColor: colors.preview, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  previewToolbar: { position: "absolute", top: 8, left: 8, right: 8, zIndex: 20, flexDirection: "row", alignItems: "center", gap: 5 },
  previewTransformToolbar: { position: "absolute", left: 8, right: 8, bottom: 8, zIndex: 20, flexDirection: "row", justifyContent: "flex-end", gap: 5 },
  editRegionButton: { alignSelf: "flex-start", minHeight: 44, paddingHorizontal: 12, marginTop: 6, justifyContent: "center", borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  previewSourceChip: { flex: 1, minWidth: 95, minHeight: 38, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 9, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", borderRadius: 8, backgroundColor: "rgba(8,11,14,0.82)" },
  previewSourceCopy: { flex: 1, minWidth: 0, gap: 1 },
  previewSourceRole: { color: "#D7E2DE", fontSize: 9, fontWeight: "700", letterSpacing: 0.5, textTransform: "uppercase" },
  previewSourceName: { color: "#FFF", fontSize: 11, fontWeight: "500" },
  previewSourceChevron: { color: "#FFF", fontSize: 15, marginLeft: 1 },
  previewIconButton: { width: 35, height: 38, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", borderRadius: 8, backgroundColor: "rgba(8,11,14,0.82)" },
  previewIconGlyph: { color: "#FFF", fontSize: 18, fontWeight: "500", lineHeight: 22 },
  emptyPreview: { position: "absolute", left: 16, right: 16, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: 14 },
  emptyCameraIcon: { width: 56, height: 56, borderRadius: 14, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  cameraGlyphTop: { position: "absolute", top: 17, left: 17, width: 9, height: 5, borderTopWidth: 1.5, borderLeftWidth: 1.5, borderRightWidth: 1.5, borderColor: colors.muted, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  cameraGlyphBody: { width: 25, height: 18, borderWidth: 1.5, borderColor: colors.muted, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  cameraGlyphLens: { width: 8, height: 8, borderWidth: 1.5, borderColor: colors.muted, borderRadius: 5 },
  emptyPreviewText: { color: colors.muted, fontSize: 13 },
  gazeDot: { position: "absolute", width: 17, height: 17, borderRadius: 9, marginLeft: -8, marginTop: -8, borderWidth: 2, borderColor: "#DDFCEF", backgroundColor: "#62E7B0", zIndex: 5 },
  referenceDot: { position: "absolute", width: 15, height: 15, borderRadius: 8, marginLeft: -7, marginTop: -7, borderWidth: 2, borderColor: "#FFF2CE", backgroundColor: "#FFC85B", zIndex: 6 },
  markerDot: { backgroundColor: "#F07878", borderColor: "#FFE0E0" },
  previewFooter: { position: "absolute", left: 10, right: 10, bottom: 8, flexDirection: "row", justifyContent: "space-between" },
  previewFooterText: { color: "#999", fontSize: 10, fontWeight: "600", letterSpacing: 0.5 },
  eyeTile: { minHeight: 56, marginTop: 8, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface },
  eyePreview: { width: 48, height: 40, borderRadius: 6, overflow: "hidden", backgroundColor: colors.preview },
  eyeTileCopy: { marginLeft: 10, gap: 3 },
  eyeTileTitle: { color: colors.text, fontSize: 12, fontWeight: "500" },
  eyeTileStatus: { color: colors.muted, fontSize: 11 },
  statusPill: { marginLeft: "auto", paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: colors.surfaceRaised },
  statusPillOn: { backgroundColor: "#17352C" },
  statusPillText: { color: colors.muted, fontSize: 9, fontWeight: "700", letterSpacing: 0.5 },
  statusPillTextOn: { color: colors.accentStrong },
  controlsColumnWide: { flex: 1, minWidth: 0 },
  controlsContent: { paddingTop: 6, paddingBottom: spacing.md },
  stageEyebrow: { color: colors.accentStrong, fontSize: 11, fontWeight: "600", letterSpacing: 0.8 },
  title: { marginTop: 5, color: colors.text, fontSize: 18, fontWeight: "500", letterSpacing: -0.2 },
  help: { marginTop: 6, color: colors.muted, fontSize: 13, lineHeight: 19 },
  buildNotice: { flex: 1, justifyContent: "center", gap: 12, paddingBottom: 28 },
  inlineCode: { color: colors.text, fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace", fontSize: 12 },
  sourceCard: { marginTop: 10, padding: 13, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 },
  cardHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionLabel: { color: colors.muted, fontSize: 11, fontWeight: "600", letterSpacing: 0.7 },
  bodyText: { color: "#DDD", fontSize: 13, lineHeight: 19 },
  placeholderText: { color: colors.muted, fontSize: 12 },
  input: { minHeight: 46, paddingHorizontal: 12, borderRadius: 6, borderColor: colors.border, borderWidth: 1, backgroundColor: colors.background, color: colors.text, fontSize: 14 },
  sourceTypeRow: { flexDirection: "row", padding: 3, borderRadius: 8, backgroundColor: colors.background, gap: 3 },
  sourceTypeButton: { flex: 1, minHeight: 37, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  sourceTypeButtonSelected: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  sourceTypeText: { color: colors.muted, fontSize: 12, fontWeight: "500" },
  sourceTypeTextSelected: { color: colors.accentStrong },
  cameraDropdown: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  cameraDropdownText: { flex: 1, color: colors.text, fontSize: 13 },
  cameraDropdownPlaceholder: { color: colors.muted },
  cameraDropdownMeta: { color: colors.accentStrong, fontSize: 12, fontWeight: "500" },
  sourceActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  connectButton: { flex: 1, marginTop: 0 },
  disconnectButton: { minWidth: 88, minHeight: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, borderRadius: 6, backgroundColor: colors.surfaceRaised },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", alignItems: "center", paddingHorizontal: 12, paddingBottom: 12, backgroundColor: "rgba(0,0,0,0.62)" },
  sourceSheet: { width: "100%", maxWidth: 480, overflow: "hidden", borderRadius: 12 },
  pickerTitle: { color: colors.text, fontSize: 16, fontWeight: "600" },
  cameraPickerList: { maxHeight: 210, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 6, backgroundColor: colors.background },
  cameraOption: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, borderTopWidth: 1, borderTopColor: colors.border },
  cameraOptionDisabled: { opacity: 0.4 },
  cameraOptionName: { flex: 1, color: colors.text, fontSize: 14 },
  cameraOptionMeta: { color: colors.accentStrong, fontSize: 12 },
  linkButton: { alignSelf: "flex-start", paddingVertical: 2 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { minHeight: 38, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, justifyContent: "center" },
  chipSelected: { borderColor: colors.accent, backgroundColor: "#a7d7c51a" },
  chipText: { color: colors.muted, fontSize: 12, fontWeight: "500" },
  chipTextSelected: { color: colors.accentStrong },
  actionButton: { minHeight: 44, paddingHorizontal: 14, borderRadius: 6, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", marginTop: 4 },
  actionButtonSubtle: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  actionText: { color: colors.background, fontSize: 13, fontWeight: "600" },
  actionTextSubtle: { color: colors.text },
  buttonRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  linkText: { color: colors.accentStrong, fontSize: 12, fontWeight: "500" },
  errorCard: { marginTop: 9, padding: 12, borderRadius: 6, borderWidth: 1, borderColor: "#573E3B", backgroundColor: "#2B1D1C" },
  errorText: { color: "#F0A79D", fontSize: 12, lineHeight: 18 },
  noticeCard: { padding: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  noticeText: { color: "#DDD", fontSize: 12, lineHeight: 18 },
  readyText: { color: colors.accentStrong, fontSize: 12, fontWeight: "500" },
  finePrint: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  roiAdjuster: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 68, paddingHorizontal: 12, borderRadius: 6, backgroundColor: colors.background },
  roiBox: { width: "55%", height: 40, borderWidth: 1, borderColor: colors.accentStrong, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  roiText: { color: colors.accentStrong, fontSize: 10, fontWeight: "600", letterSpacing: 0.6 },
  progressTrack: { height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: colors.border },
  progressFill: { height: "100%", backgroundColor: colors.accentStrong },
  numberFieldRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  numberInput: { minWidth: 76, paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: colors.border, borderRadius: 6, color: colors.text, textAlign: "right" },
  smallButton: { width: 34, height: 34, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised, alignItems: "center", justifyContent: "center" },
  smallButtonText: { color: colors.text, fontSize: 17, lineHeight: 20 },
  profileRow: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 10, borderRadius: 6, backgroundColor: colors.background },
  profileName: { color: colors.text, fontSize: 12, fontWeight: "500" },
  profileMeta: { color: colors.muted, fontSize: 11 },
  offsetRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  offsetLabel: { color: colors.muted, fontSize: 11, fontWeight: "600" },
  offsetValue: { minWidth: 40, textAlign: "center", color: colors.text, fontSize: 12 },
  recordCard: { marginTop: 5, padding: 12, borderRadius: 6, backgroundColor: colors.background, gap: 8 },
  recordTitle: { color: colors.text, fontSize: 13, fontWeight: "600" },
  recordMeta: { color: colors.muted, fontSize: 11 },
  footer: { minHeight: 62, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 8 },
  backButton: { minWidth: 85, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  backText: { color: colors.muted, fontSize: 13, fontWeight: "500" },
  nextButton: { minWidth: 124, minHeight: 44, paddingHorizontal: 15, borderRadius: 6, backgroundColor: colors.accent, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  nextText: { color: colors.background, fontSize: 13, fontWeight: "600" },
  nextArrow: { color: colors.background, fontSize: 19, lineHeight: 21 },
  buttonDisabled: { opacity: 0.35 },
})
