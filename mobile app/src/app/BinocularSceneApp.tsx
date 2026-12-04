import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { ActivityIndicator, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"
import { SafeAreaInsetsContext, SafeAreaView } from "react-native-safe-area-context"
import { Asset } from "expo-asset"
import AsyncStorage from "@react-native-async-storage/async-storage"
import * as FileSystem from "expo-file-system/legacy"
import * as Sharing from "expo-sharing"
import { WebView } from "@expo/dom-webview"
import type { DomWebViewRef } from "@expo/dom-webview"
import { CameraPreview, cameraRuntime } from "../../modules/camera-runtime/src"
import type { CameraMode, CameraRole, CameraRuntimeEvent, CameraSource, CameraSourceKind, CameraSourceStatus, EyeObservation } from "../cameras/types"
import { createStreamSource } from "../cameras/network/stream-url"
import { orderCameraModes, preferredCameraMode, resolveCameraMode } from "../cameras/modes"
import { matchSavedCamera, savedCameraKey } from "../cameras/camera-preferences"
import { MobileBinocularSession } from "../domain/binocular/session"
import { canUseSceneCalibration, compactSceneCalibration, FIVE_POINT_CALIBRATION_TARGETS, isSceneCalibrationProfile, type SceneProfile } from "../domain/binocular/web-scene-core"
import { BinocularRecorder } from "../domain/binocular/recorder"
import { binocularEyeCsv, binocularGazeCsv, binocularHeatmapSvg } from "../domain/binocular/export"
import { shareVideo } from "../domain/scene/export"
import { CameraModeSelector } from "./CameraModeSelector"
import { HeatmapRangeControls } from "./HeatmapRangeControls"
import { SavedHeatmaps } from "./SavedHeatmaps"
import type { HeatmapRange } from "../domain/heatmap"
import { EyeRegionEditor } from "./EyeRegionEditor"
import { EyeTrackingOverlay } from "./EyeTrackingOverlay"
import type { CameraTransform } from "../vision/camera-transform"
import { LatestEyeFrame } from "../vision/latest-eye-frame"
import { fitEyeRegion } from "../vision/eye-region-fit"
import { colors } from "../theme/tokens"

type EyeRole = "eye" | "eye2"
type Region = { x: number; y: number; width: number; height: number }
type EyeSettings = { roi: Region; transform: CameraTransform; thresholdMode: "auto" | "manual"; threshold: number; fov: number; radius: number; locked: boolean }
type SourceConfig = { source: CameraSource | null; modes: CameraMode[]; mode: CameraMode | null; url: string; kind: CameraSourceKind }
type EyeFrameEvent = Extract<CameraRuntimeEvent, { type: "eye-frame" }>
const roles: CameraRole[] = ["eye", "eye2", "scene"]
const labels: Record<CameraRole, string> = { eye: "First eye", eye2: "Second eye", scene: "Scene" }
const defaultEye = (): EyeSettings => ({ roi: { x: 48, y: 36, width: 544, height: 408 }, transform: { rotation: 0, mirrorX: false, mirrorY: false }, thresholdMode: "auto", threshold: 50, fov: 45, radius: 12, locked: false })
const emptySource = (): SourceConfig => ({ source: null, modes: [], mode: null, url: "", kind: "uvc" })
const preferencesKey = "gazecore.binocular.preferences.v1"
const profilesKey = "gazecore.binocular.profiles.v1"
type SavedPreferences = { sources?: Partial<Record<CameraRole, { key?: string; kind: CameraSourceKind; url: string; mode: CameraMode | null }>>; eyes?: Partial<Record<EyeRole, EyeSettings>>; method?: "hand" | "marker"; sceneOrientation?: CameraTransform; sceneFov?: string }
const emptyStatus: Record<CameraRole, CameraSourceStatus> = { eye: "disconnected", eye2: "disconnected", scene: "disconnected" }

export function BinocularSceneApp({ onBack, onSingle }: { onBack?: () => void; onSingle: () => void }) {
  const insets = useContext(SafeAreaInsetsContext)
  const [session] = useState(() => new MobileBinocularSession())
  const snapshot = useSyncExternalStore(session.engine.subscribe, session.engine.getSnapshot)
  const [sources, setSources] = useState<CameraSource[]>([])
  const [preferencesReady, setPreferencesReady] = useState(false)
  const savedKeys = useRef<Partial<Record<CameraRole, string>>>({})
  const preferenceWrites = useRef<Promise<void>>(Promise.resolve())
  const [configs, setConfigs] = useState<Record<CameraRole, SourceConfig>>({ eye: emptySource(), eye2: emptySource(), scene: emptySource() })
  const configsRef = useRef(configs)
  const [settings, setSettings] = useState<Record<EyeRole, EyeSettings>>({ eye: defaultEye(), eye2: defaultEye() })
  const settingsRef = useRef(settings)
  const [editingEye, setEditingEye] = useState<EyeRole | null>(null)
  const [statuses, setStatuses] = useState(emptyStatus)
  const [observations, setObservations] = useState<Record<EyeRole, EyeObservation | null>>({ eye: null, eye2: null })
  const framePumps = useRef<Record<EyeRole, LatestEyeFrame<EyeFrameEvent>> | null>(null)
  const workerReady = useRef<Record<EyeRole, boolean>>({ eye: false, eye2: false })
  const firstWorker = useRef<DomWebViewRef>(null)
  const secondWorker = useRef<DomWebViewRef>(null)
  const [assetUri, setAssetUri] = useState<string | null>(null)
  const [picker, setPicker] = useState<CameraRole | null>(null)
  const [modePicker, setModePicker] = useState<CameraRole | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [recording, setRecording] = useState(false)
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null)
  const [recordingSessionId, setRecordingSessionId] = useState<string | null>(null)
  const [recordingNow, setRecordingNow] = useState(0)
  useEffect(() => {
    if (!recording) return
    const timer = setInterval(() => setRecordingNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [recording])
  const recordingRef = useRef(false)
  const openGap = useRef<{ id: string; mode: "eye-tracking"; startedAt: number; resumedAt: number | null; durationMs: number | null } | null>(null)
  const stopRecordingRef = useRef<(reason?: string) => Promise<void>>(async () => undefined)
  const [finished, setFinished] = useState<Awaited<ReturnType<BinocularRecorder["stop"]>> | null>(null)
  const [recorder] = useState(() => new BinocularRecorder(cameraRuntime))
  useEffect(() => {
    recorder.setErrorHandler((reason) => {
      setError(reason instanceof Error ? reason.message : "Could not save the recording.")
      void stopRecordingRef.current("storage-error")
    })
    return () => recorder.setErrorHandler(() => undefined)
  }, [recorder])
  const [sceneSize, setSceneSize] = useState({ width: 1, height: 1 })
  const [sceneDimensions, setSceneDimensions] = useState({ width: 640, height: 480 })
  const [eyeSizes, setEyeSizes] = useState<Record<EyeRole, { width: number; height: number }>>({ eye: { width: 1, height: 1 }, eye2: { width: 1, height: 1 } })
  const [method, setMethod] = useState<"hand" | "marker">("hand")
  const [sceneFov, setSceneFov] = useState("")
  const [profileName, setProfileName] = useState("Dual-eye calibration")
  const [profiles, setProfiles] = useState<SceneProfile[]>([])
  const latestClock = useRef({ timestamp: 0, receivedAt: 0 })
  const [sceneOrientation, setSceneOrientation] = useState<CameraTransform>({ rotation: 0, mirrorX: false, mirrorY: false })
  const sceneTransform = useRef(sceneOrientation)
  useLayoutEffect(() => {
    configsRef.current = configs
    settingsRef.current = settings
    sceneTransform.current = sceneOrientation
  }, [configs, settings, sceneOrientation])
  const lastUiUpdate = useRef<Record<EyeRole, number>>({ eye: 0, eye2: 0 })

  const advanceClock = (timestampNs: number) => {
    const clock = latestClock.current
    const receivedAt = Date.now()
    const previous = clock.timestamp ? clock.timestamp + Math.max(0, receivedAt - clock.receivedAt) : 0
    const timestamp = Math.max(previous, timestampNs / 1_000_000)
    latestClock.current = { timestamp, receivedAt }
    return timestamp
  }
  const closeEyeGaps = useCallback(() => {
    const clock = latestClock.current
    if (clock.timestamp) recorder.closeEyeGaps((clock.timestamp + Math.max(0, Date.now() - clock.receivedAt)) * 1_000_000)
  }, [recorder])
  const send = useCallback((role: EyeRole, value: Record<string, unknown>) => {
    const target = role === "eye" ? firstWorker : secondWorker
    target.current?.injectJavaScript(`window.gazeCoreTracker?.message(${JSON.stringify(value)}); true;`)
  }, [])
  useLayoutEffect(() => {
    const createPump = (role: EyeRole) => new LatestEyeFrame<EyeFrameEvent>((frame) => send(role, { type: "frame", frameId: frame.frameId, timestampNs: frame.timestampNs, jpegBase64: frame.jpegBase64 }))
    framePumps.current = { eye: createPump("eye"), eye2: createPump("eye2") }
    return () => { framePumps.current = null }
  }, [send])
  const configure = useCallback((role: EyeRole) => {
    const value = settingsRef.current[role]
    send(role, { type: "configure", settings: { format: "spatial", roi: value.roi, threshold: value.threshold, thresholdMode: value.thresholdMode, fov: value.fov, radiusMm: value.radius, corners: null, locked: value.locked }, transform: value.transform })
  }, [send])
  const changeEye = (role: EyeRole, patch: Partial<EyeSettings>, reset = true) => {
    setSettings((current) => ({ ...current, [role]: { ...current[role], ...patch, ...(reset ? { locked: false } : {}) } }))
    if (reset) session.reset()
  }
  const refreshSources = async () => {
    const found = await cameraRuntime.discoverSources()
    setSources(found)
    setConfigs((current) => {
      const next = { ...current }
      for (const role of roles) {
        const key = savedKeys.current[role]
        if (key) next[role] = { ...current[role], source: matchSavedCamera(key, found) ?? null }
      }
      return next
    })
  }

  useEffect(() => {
    let active = true
    void Promise.all([cameraRuntime.discoverSources(), AsyncStorage.getItem(preferencesKey), cameraRuntime.getCaptureJob()]).then(async ([found, raw, job]) => {
      if (!active) return
      setSources(found)
      if (raw) {
        try {
          const saved = JSON.parse(raw) as SavedPreferences
          const next = { eye: emptySource(), eye2: emptySource(), scene: emptySource() }
          for (const role of roles) {
            const item = saved.sources?.[role]
            if (!item || !["builtin", "uvc", "stream"].includes(item.kind)) continue
            if (typeof item.key === "string") savedKeys.current[role] = item.key
            next[role] = { ...emptySource(), kind: item.kind, url: typeof item.url === "string" ? item.url : "", mode: item.mode ?? null, source: item.key ? matchSavedCamera(item.key, found) ?? null : null }
          }
          setConfigs(next)
          const validEye = (value: EyeSettings | undefined) => value && value.roi && value.transform && [value.roi.x, value.roi.y, value.roi.width, value.roi.height, value.fov, value.radius, value.threshold].every(Number.isFinite)
          setSettings({ eye: validEye(saved.eyes?.eye) ? { ...saved.eyes!.eye!, locked: false } : defaultEye(), eye2: validEye(saved.eyes?.eye2) ? { ...saved.eyes!.eye2!, locked: false } : defaultEye() })
          if (saved.method === "hand" || saved.method === "marker") { setMethod(saved.method); session.engine.setMethod(saved.method) }
          if (saved.sceneOrientation && [0, 90, 180, 270].includes(saved.sceneOrientation.rotation) && typeof saved.sceneOrientation.mirrorX === "boolean" && typeof saved.sceneOrientation.mirrorY === "boolean") setSceneOrientation(saved.sceneOrientation)
          if (typeof saved.sceneFov === "string") { setSceneFov(saved.sceneFov); const fov = Number(saved.sceneFov); if (saved.sceneFov.trim() && fov > 5 && fov < 150) session.engine.setHorizontalFov(fov) }
        } catch { /* Ignore damaged saved settings and keep defaults. */ }
      }
      if (job.mode === "eye-tracking" && job.recording && job.sessionId) {
        const metadataJson = await cameraRuntime.loadRecordingSession(job.sessionId)
        if (active && metadataJson) {
          const metadata = JSON.parse(metadataJson) as { id: string; startedAt: number; trackingMode?: string; records?: unknown[]; [key: string]: unknown }
          if (metadata.trackingMode === "binocular") {
            recorder.attach(metadata, Array.isArray(metadata.records) ? metadata.records.length : 0)
            setRecordingStartedAt(typeof metadata.recordingStartedAtWallMs === "number" ? metadata.recordingStartedAtWallMs : metadata.startedAt); setRecordingSessionId(metadata.id)
            recordingRef.current = true; setRecording(true)
            setError("Recording resumed. Video continues; recalibrate after stopping to resume gaze measurements.")
          }
        }
      }
      if (active) setPreferencesReady(true)
    }).catch((reason) => { if (active) { setError(reason instanceof Error ? reason.message : "Could not load camera settings."); setPreferencesReady(true) } })
    void AsyncStorage.getItem(profilesKey).then((raw) => {
      if (!active || !raw) return
      const data: unknown = JSON.parse(raw)
      if (Array.isArray(data)) setProfiles(data.filter(isSceneCalibrationProfile))
    }).catch(() => { if (active) setError("Could not load saved calibration profiles.") })
    void Asset.fromModule(require("../../assets/eye-tracker.html")).downloadAsync().then((asset) => { if (active && asset.localUri) setAssetUri(asset.localUri) }).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load eye tracker."))
    const unsubscribeMeasurements = session.engine.subscribe(() => {
      if (!recordingRef.current) return
      const measurement = session.engine.getSnapshot().measurement
      if (!measurement || measurement.eyeId === null) return
      const pair = session.getEyePair(measurement.eyeId)
      const evidence = session.getEyeEvidence(measurement.eyeId)
      recorder.append(measurement, pair ? { first: pair.feature, second: pair.secondEye, rays: pair.rays,
        ...(evidence ? { timestampsNs: [evidence[0].timestampNs, evidence[1].timestampNs], frameIds: [evidence[0].frameId, evidence[1].frameId], pupils: [evidence[0].pupil, evidence[1].pupil] } : {}) } : null)
    })
    const unsubscribe = cameraRuntime.subscribe((event) => {
      if (event.type === "source-state") {
        setStatuses((current) => ({ ...current, [event.role]: event.status }))
        if (event.role === "scene" && event.width && event.height) setSceneDimensions({ width: event.width, height: event.height })
        return
      }
      if (event.type === "eye-frame") {
        const role = event.role === "eye2" ? "eye2" : "eye"
        framePumps.current?.[role].offer(event)
        setStatuses((current) => current[role] === "live" ? current : { ...current, [role]: "live" })
        advanceClock(event.timestampNs)
        return
      }
      if (event.type === "scene-observation") {
        setStatuses((current) => current.scene === "live" ? current : { ...current, scene: "live" })
        const now = advanceClock(event.observation.timestampNs)
        if (recordingRef.current) recorder.appendHands(event.observation)
        session.addScene(event.observation, now, sceneTransform.current)
        return
      }
      if (event.type === "capture-gap" && event.mode === "eye-tracking" && recordingRef.current) {
        const at = event.timestamp * 1_000
        if (event.phase === "paused") openGap.current = { id: `gap-${Math.round(at)}`, mode: "eye-tracking", startedAt: at, resumedAt: null, durationMs: null }
        else {
          const gap = openGap.current ?? { id: `gap-${Math.round(at)}`, mode: "eye-tracking" as const, startedAt: at - (event.durationMs ?? 0), resumedAt: null, durationMs: null }
          recorder.appendGap({ ...gap, resumedAt: at, durationMs: event.durationMs ?? 0 }); openGap.current = null
        }
        return
      }
      if (event.type === "recording-stopped") {
        if (recordingRef.current) {
          recordingRef.current = false; setRecording(false)
          if (openGap.current) { recorder.appendGap(openGap.current); openGap.current = null }
          closeEyeGaps()
          void recorder.finishExternal(event.videos).then(setFinished).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not recover recording data."))
        }
        if (event.message) setError(event.message)
        return
      }
      if (event.type === "error") {
        if (event.code === "SOURCE_LIST_CHANGED") void refreshSources().catch(() => undefined)
        else setError(event.message)
      }
    })
    let lastFlush = Date.now()
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state !== "active" && recordingRef.current) void recorder.flush().catch((reason) => { setError(reason instanceof Error ? reason.message : "Could not save recording data."); void stopRecordingRef.current("storage-error") })
    })
    const timer = setInterval(() => {
      if (recordingRef.current && Date.now() - lastFlush >= 1000) { lastFlush = Date.now(); void recorder.flush().catch((reason) => { setError(reason instanceof Error ? reason.message : "Could not save recording data."); void stopRecordingRef.current("storage-error") }) }
      const clock = latestClock.current
      if (clock.timestamp) session.checkFreshness(clock.timestamp + Math.max(0, Date.now() - clock.receivedAt))
    }, 150)
    return () => { active = false; unsubscribe(); unsubscribeMeasurements(); appStateSubscription.remove(); clearInterval(timer); if (recordingRef.current) void recorder.flush().catch(() => undefined); else void cameraRuntime.close() }
  }, [session, recorder, closeEyeGaps])

  useEffect(() => { if (workerReady.current.eye) configure("eye"); if (workerReady.current.eye2) configure("eye2") }, [settings, configure])
  useEffect(() => {
    if (!preferencesReady) return
    const saved: SavedPreferences = { sources: {}, eyes: settings, method, sceneOrientation, sceneFov }
    for (const role of roles) saved.sources![role] = { key: configs[role].source ? savedCameraKey(configs[role].source!) : savedKeys.current[role], kind: configs[role].kind, url: configs[role].url, mode: configs[role].mode }
    const json = JSON.stringify(saved)
    preferenceWrites.current = preferenceWrites.current.catch(() => undefined).then(() => AsyncStorage.setItem(preferencesKey, json)).catch(() => { setError("Could not save camera settings.") })
  }, [preferencesReady, configs, settings, method, sceneOrientation, sceneFov])

  const onWorkerMessage = (role: EyeRole, event: { nativeEvent: { data: string } }) => {
    try {
      const message = JSON.parse(event.nativeEvent.data) as { type: "ready" | "frame" | "frame-complete" | "error"; message?: string } & Partial<EyeObservation>
      if (message.type === "ready") {
        workerReady.current[role] = true; configure(role)
        framePumps.current?.[role].setReady(true)
      } else if (message.type === "frame-complete") {
        if (message.frameId !== undefined) { void cameraRuntime.acknowledgeEyeFrame?.(role, message.frameId).catch(() => undefined); framePumps.current?.[role].complete(message.frameId) }
      } else if (message.type === "frame") {
        if (message.frameId !== undefined) { void cameraRuntime.acknowledgeEyeFrame?.(role, message.frameId).catch(() => undefined); framePumps.current?.[role].complete(message.frameId) }
        const eye = message as EyeObservation
        if (!recordingRef.current) {
          const current = settingsRef.current[role].roi
          const fitted = fitEyeRegion(current, eye.width, eye.height)
          if (fitted.x !== current.x || fitted.y !== current.y || fitted.width !== current.width || fitted.height !== current.height) {
            settingsRef.current[role] = { ...settingsRef.current[role], roi: fitted }
            changeEye(role, { roi: fitted })
            return
          }
        }
        if (recordingRef.current) recorder.appendEye(role, eye)
        const clock = latestClock.current
        const now = Math.max(eye.timestampNs / 1_000_000, clock.timestamp + Math.max(0, Date.now() - clock.receivedAt))
        session.addEye(role, eye, settingsRef.current[role].locked, now)
        if (Date.now() - lastUiUpdate.current[role] >= 120) { lastUiUpdate.current[role] = Date.now(); setObservations((current) => ({ ...current, [role]: eye })) }
      } else {
        setError(message.message ?? "Eye tracker failed.")
        if (recordingRef.current) void stopRecordingRef.current("tracker-error")
      }
    } catch { setError("Could not read an eye-tracking result.") }
  }

  const updateConfig = (role: CameraRole, patch: Partial<SourceConfig>) => {
    if ("source" in patch) {
      if (patch.source) savedKeys.current[role] = savedCameraKey(patch.source)
      else delete savedKeys.current[role]
    }
    setConfigs((current) => ({ ...current, [role]: { ...current[role], ...patch } }))
  }
  const resetEyeModels = (which: EyeRole[]) => {
    for (const role of which) { framePumps.current?.[role].reset(); send(role, { type: "reset" }) }
    const next = { ...settingsRef.current }
    for (const role of which) next[role] = { ...next[role], locked: false }
    settingsRef.current = next
    setSettings(next)
    setObservations((current) => { const result = { ...current }; for (const role of which) result[role] = null; return result })
    session.reset()
  }
  const selectSource = async (role: CameraRole, source: CameraSource) => {
    setBusy(true); setError("")
    try {
      if (source.kind === "uvc" && !await cameraRuntime.requestPermission(source.id)) throw new Error("Allow USB camera access to read its modes.")
      const modes = orderCameraModes(await cameraRuntime.getCameraModes(source.id))
      if (!modes.length) throw new Error("This camera did not report a usable video mode.")
      updateConfig(role, { source, modes, mode: preferredCameraMode(modes), kind: source.kind })
      if (role === "eye" || role === "eye2") resetEyeModels([role]); else session.reset()
      setPicker(null)
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not select camera.") }
    finally { setBusy(false) }
  }
  const openModePicker = async (role: CameraRole) => {
    const config = configsRef.current[role]
    if (!config.source) return
    setBusy(true); setError("")
    try {
      if (config.source.kind === "uvc" && !await cameraRuntime.requestPermission(config.source.id)) throw new Error("Allow USB camera access to read its modes.")
      const modes = config.modes.length ? config.modes : orderCameraModes(await cameraRuntime.getCameraModes(config.source.id))
      if (!modes.length) throw new Error("This camera did not report a usable video mode.")
      const mode = config.mode ? resolveCameraMode(config.mode, modes) : null
      updateConfig(role, { modes, mode: mode ?? preferredCameraMode(modes) })
      setPicker(null); setModePicker(role)
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load camera modes.") }
    finally { setBusy(false) }
  }
  const connect = async () => {
    setBusy(true); setError("")
    try {
      const selected = roles.map((role) => {
        const config = configsRef.current[role]
        return config.kind === "stream" ? createStreamSource(config.url) : config.source ? { ...config.source, selectedMode: config.mode ?? undefined } : null
      })
      if (selected.some((source) => !source)) throw new Error("Choose both eye cameras and the scene camera.")
      const [eye, eye2, scene] = selected as [CameraSource, CameraSource, CameraSource]
      for (const [first, second] of [[eye, eye2], [eye, scene], [eye2, scene]]) {
        const result = await cameraRuntime.canOpenPair(first!, second!)
        if (!result.supported) throw new Error(result.reason ?? "These cameras cannot be opened together.")
      }
      for (const source of [eye, eye2, scene]) {
        if (!await cameraRuntime.requestPermission(source.id)) throw new Error(`Allow camera access for ${source.label}.`)
        if (source.kind !== "stream" && source.selectedMode) {
          const modes = await cameraRuntime.getCameraModes(source.id)
          const resolved = resolveCameraMode(source.selectedMode, modes)
          if (!resolved) throw new Error(`The saved mode for ${source.label} is no longer supported. Choose another mode.`)
          source.selectedMode = resolved
        }
      }
      resetEyeModels(["eye", "eye2"])
      await cameraRuntime.openPair({ eye, eye2, scene })
      // Drop any in-flight frames from the previous cameras after native reopening.
      resetEyeModels(["eye", "eye2"])
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not open all three cameras.") }
    finally { setBusy(false) }
  }
  const disconnect = async () => { setBusy(true); try { await cameraRuntime.close(); setStatuses(emptyStatus); session.reset() } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not close cameras.") } finally { setBusy(false) } }
  const stopRecording = useCallback(async (reason = "user") => {
    if (!recordingRef.current) return
    recordingRef.current = false; setRecording(false); setBusy(true)
    if (openGap.current) { recorder.appendGap(openGap.current); openGap.current = null }
    closeEyeGaps()
    try { setFinished(await recorder.stop(reason)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Could not finish recording.") }
    finally { setBusy(false) }
  }, [recorder, closeEyeGaps])
  useLayoutEffect(() => {
    stopRecordingRef.current = stopRecording
  }, [stopRecording])
  const startRecording = async () => {
    if (!await cameraRuntime.requestBackgroundPermission()) { setError("Allow notifications to record in the background."); return }
    setBusy(true); setError("")
    try {
      const id = `binocular-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const selected = Object.fromEntries(roles.map((role) => [role, configsRef.current[role].kind === "stream" ? createStreamSource(configsRef.current[role].url) : configsRef.current[role].source]))
      const sceneSnapshotUri = await cameraRuntime.captureSceneSnapshot(id).catch(() => null)
      const startedAt = Date.now()
      const nativeStart = await recorder.start({ id, startedAt, trackingMode: "binocular", cameraSources: selected, sceneSnapshotUri, sceneDimensions, sceneOrientation,
        eyeSettings: settingsRef.current, sceneFov, cameraDelayMs: snapshot.delayMs, gazeOffset: snapshot.offset,
        videoOrientationApplied: false, calibration: snapshot.calibration, validation: snapshot.validation })
      setRecordingStartedAt(nativeStart.startedAtWallMs); setRecordingNow(Date.now()); setRecordingSessionId(id); setFinished(null); recordingRef.current = true; setRecording(true)
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not start recording.") }
    finally { setBusy(false) }
  }
  const finishedSession = () => finished
  const shareData = async (format: "json" | "gaze-csv" | "eye-csv" | "heatmap", range?: HeatmapRange) => {
    if (!FileSystem.documentDirectory) return
    try {
      const finished = recordingRef.current && format === "heatmap" ? await recorder.snapshot() : finishedSession()
      if (!finished || typeof finished.id !== "string") return
      const records = Array.isArray(finished.records) ? finished.records : []
      const eyes = Array.isArray(finished.eyeObservations) ? finished.eyeObservations : []
      const extension = format === "json" ? "json" : format === "heatmap" ? "svg" : "csv"
      const uri = `${FileSystem.documentDirectory}${finished.id}-${format}.${extension}`
      let contents: string
      if (format === "json") contents = JSON.stringify({ schemaVersion: 1, ...finished }, null, 2)
      else if (format === "gaze-csv") contents = binocularGazeCsv(records)
      else if (format === "eye-csv") contents = binocularEyeCsv(eyes)
      else {
        const snapshotUri = typeof finished.sceneSnapshotUri === "string" ? finished.sceneSnapshotUri : null
        const image = snapshotUri ? await FileSystem.readAsStringAsync(snapshotUri, { encoding: FileSystem.EncodingType.Base64 }).catch(() => "") : ""
        const size = finished.sceneDimensions && typeof finished.sceneDimensions === "object" ? finished.sceneDimensions as { width: number; height: number } : { width: 640, height: 480 }
        const orientation = finished.sceneOrientation && typeof finished.sceneOrientation === "object" ? finished.sceneOrientation as CameraTransform : { rotation: 0, mirrorX: false, mirrorY: false }
        contents = binocularHeatmapSvg(records, size, orientation, image, range)
      }
      await FileSystem.writeAsStringAsync(uri, contents, { encoding: FileSystem.EncodingType.UTF8 })
      if (!(await Sharing.isAvailableAsync())) throw new Error("File sharing is unavailable on this device.")
      await Sharing.shareAsync(uri, { mimeType: format === "json" ? "application/json" : format === "heatmap" ? "image/svg+xml" : "text/csv", dialogTitle: "Share binocular session" })
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not share recording data.") }
  }
  const fingerprint = () => JSON.stringify({
    cameras: roles.map((role) => { const config = configsRef.current[role]; return [config.kind, config.kind === "stream" ? config.url.trim() : config.source ? savedCameraKey(config.source) : null, config.mode] }),
    eyes: (["eye", "eye2"] as EyeRole[]).map((role) => { const value = settingsRef.current[role]; return [value.roi, value.transform, value.thresholdMode, value.threshold, value.fov, value.radius] }),
    sceneOrientation, sceneFov,
  })
  const modelFingerprint = () => JSON.stringify((["eye", "eye2"] as EyeRole[]).map((role) => { const model = observations[role]?.model; return model && [model.x, model.y, model.radius] }))
  const saveProfile = async () => {
    if (!snapshot.calibration || !eyesReady) return
    const createdAt = new Date()
    const profile: SceneProfile = { id: `dual-${createdAt.getTime()}`, name: profileName.trim().slice(0, 60) || "Dual-eye calibration", updatedAt: createdAt.toISOString(), method: snapshot.method, calibration: compactSceneCalibration(snapshot.calibration), offset: snapshot.offset, delayMs: snapshot.delayMs, unverified: !canUseSceneCalibration(snapshot), modelFingerprint: modelFingerprint(), setup: { trackerFormat: "spatial", binocular: true, fingerprint: fingerprint(), orientation: { eye: settings.eye.transform, scene: sceneOrientation } } }
    if (!isSceneCalibrationProfile(profile)) { setError("This calibration could not be saved safely."); return }
    const next = [profile, ...profiles].slice(0, 50)
    try { await AsyncStorage.setItem(profilesKey, JSON.stringify(next)); setProfiles(next) } catch { setError("Could not save the calibration profile.") }
  }
  const loadProfile = (profile: SceneProfile) => {
    if (!eyesReady || !live) { setError("Connect and lock both eye models before loading a profile."); return }
    if (profile.setup.fingerprint !== fingerprint()) { setError("Use the same two eye cameras, scene camera, and eye models as this profile."); return }
    const modelChanged = profile.modelFingerprint !== modelFingerprint()
    session.engine.restoreCalibration({ ...profile, unverified: !!profile.unverified || modelChanged })
    setMethod(profile.method === "marker" ? "marker" : "hand")
    setError(modelChanged ? "Eye models changed. Check accuracy before using this calibration." : "")
  }
  const deleteProfile = async (id: string) => {
    const next = profiles.filter((profile) => profile.id !== id)
    try { await AsyncStorage.setItem(profilesKey, JSON.stringify(next)); setProfiles(next) } catch { setError("Could not delete the calibration profile.") }
  }
  const live = roles.every((role) => statuses[role] === "live")
  const eyesReady = (Object.keys(settings) as EyeRole[]).every((role) => settings[role].locked && observations[role]?.model?.ready && observations[role]?.status === "tracking")
  const chosen = picker ? configs[picker] : null
  const modeConfig = modePicker ? configs[modePicker] : null
  const collection = snapshot.collection
  const automaticHandCapture = snapshot.fixedDistance && snapshot.capture === "calibration"
  const pointIndex = snapshot.fitFailure?.retryIndex ?? collection?.holds.length ?? 0
  let distanceHint = ""
  if (snapshot.fixedDistance) {
    distanceHint = automaticHandCapture
      ? "Look at your fingertip in each ring. Hold it at your working distance."
      : "Check at the same distance as calibration."
  } else if (snapshot.depthSweep) {
    distanceHint = "Look at your fingertip as you move it slowly closer and farther."
  } else if (snapshot.capture === "calibration" && method === "hand") {
    distanceHint = pointIndex % 2 === 0 ? "Closer distance." : "Farther distance."
    if (pointIndex === 0) distanceHint = "Start at your usual working distance."
  }
  const sceneWidth = sceneOrientation.rotation % 180 ? sceneDimensions.height : sceneDimensions.width
  const sceneHeight = sceneOrientation.rotation % 180 ? sceneDimensions.width : sceneDimensions.height
  const widthAtSceneHeight = sceneSize.height * sceneWidth / sceneHeight
  const sceneOutputWidth = Math.max(1, snapshot.capture && snapshot.fixedDistance
    ? Math.min(sceneSize.width, widthAtSceneHeight)
    : Math.max(sceneSize.width, widthAtSceneHeight))
  const sceneOutputHeight = sceneOutputWidth * sceneHeight / sceneWidth
  const sceneInputWidth = sceneOrientation.rotation % 180 ? sceneOutputHeight : sceneOutputWidth
  const sceneInputHeight = sceneOrientation.rotation % 180 ? sceneOutputWidth : sceneOutputHeight
  const sceneInputStyle = { position: "absolute" as const, left: (sceneSize.width - sceneInputWidth) / 2, top: (sceneSize.height - sceneInputHeight) / 2, width: sceneInputWidth, height: sceneInputHeight }
  const previewPoint = (point: [number, number]) => [(point[0] * sceneOutputWidth + (sceneSize.width - sceneOutputWidth) / 2) / sceneSize.width, (point[1] * sceneOutputHeight + (sceneSize.height - sceneOutputHeight) / 2) / sceneSize.height]
  const gaze = snapshot.measurement?.position ? previewPoint(snapshot.measurement.position) : null
  const target = snapshot.capture && collection?.target ? previewPoint(collection.target) : null
  const changeSceneOrientation = (value: CameraTransform) => { setSceneOrientation(value); session.reset() }
  return <SafeAreaView style={styles.safe}><View style={styles.header}>
    <Pressable onPress={onBack} accessibilityLabel="Back to home"><Text style={styles.headerButton}>‹</Text></Pressable>
    <Text style={styles.title}>Dual-eye tracking</Text>
    <Pressable disabled={recording} onPress={onSingle}><Text style={{ color: colors.accent }} numberOfLines={1}>Single eye</Text></Pressable>
  </View><ScrollView removeClippedSubviews={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    <View style={styles.scene} onLayout={(event) => setSceneSize(event.nativeEvent.layout)}>
      <View pointerEvents="none" style={sceneInputStyle}><CameraPreview role="scene" style={[StyleSheet.absoluteFill, { transform: [{ scaleX: sceneOrientation.mirrorX ? -1 : 1 }, { scaleY: sceneOrientation.mirrorY ? -1 : 1 }, { rotate: `${sceneOrientation.rotation}deg` }] }]} /></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Choose scene camera" disabled={busy || live || recording} onPress={() => setPicker("scene")} style={styles.sourceChip}><Text numberOfLines={1} style={styles.sourceChipText}>Scene · {configs.scene.source?.label ?? (configs.scene.url ? "MJPEG" : "Choose")}</Text></Pressable>
      {target && target.every((value) => value >= 0 && value <= 1) ? <View pointerEvents="none" style={[styles.target, { left: target[0]! * sceneSize.width - 12, top: target[1]! * sceneSize.height - 12 }]} /> : null}
      {gaze && gaze.every((value) => value >= 0 && value <= 1) ? <View pointerEvents="none" style={[styles.dot, { left: gaze[0]! * sceneSize.width - 7, top: gaze[1]! * sceneSize.height - 7 }]} /> : null}
    </View>
    <View style={styles.inline}><Text style={styles.caption}>SCENE</Text>
      <Pressable disabled={recording} style={styles.action} onPress={() => changeSceneOrientation({ ...sceneOrientation, rotation: (sceneOrientation.rotation + 270) % 360 })}><Text style={styles.actionText}>↶</Text></Pressable>
      <Pressable disabled={recording} style={styles.action} onPress={() => changeSceneOrientation({ ...sceneOrientation, rotation: (sceneOrientation.rotation + 90) % 360 })}><Text style={styles.actionText}>↷</Text></Pressable>
      <Pressable disabled={recording} style={styles.action} onPress={() => changeSceneOrientation({ ...sceneOrientation, mirrorX: !sceneOrientation.mirrorX })}><Text style={styles.actionText}>↔</Text></Pressable>
      <Pressable disabled={recording} style={styles.action} onPress={() => changeSceneOrientation({ ...sceneOrientation, mirrorY: !sceneOrientation.mirrorY })}><Text style={styles.actionText}>↕</Text></Pressable>
    </View>
    <View style={styles.eyes}>{(["eye", "eye2"] as EyeRole[]).map((role) => {
      const observed = observations[role]
      const size = eyeSizes[role]
      const orientation = settings[role].transform
      const canEdit = !recording && !busy && !settings[role].locked
      const editing = canEdit && editingEye === role
      const width = observed?.width ?? (orientation.rotation % 180 ? 480 : 640)
      const height = observed?.height ?? (orientation.rotation % 180 ? 640 : 480)
      const outputWidth = Math.min(size.width, size.height * width / height)
      const outputHeight = outputWidth * height / width
      const inputWidth = orientation.rotation % 180 ? outputHeight : outputWidth
      const inputHeight = orientation.rotation % 180 ? outputWidth : outputHeight
      return <View key={role} style={styles.eyeColumn}>
        <Text style={styles.caption}>{labels[role]} · {statuses[role]}</Text>
        <View style={styles.eyePreview} onLayout={(event) => setEyeSizes((current) => ({ ...current, [role]: event.nativeEvent.layout }))}>
          <View pointerEvents="none" style={{ position: "absolute", width: inputWidth, height: inputHeight, left: (size.width - inputWidth) / 2, top: (size.height - inputHeight) / 2 }}><CameraPreview role={role} style={[StyleSheet.absoluteFill, { transform: [{ scaleX: orientation.mirrorX ? -1 : 1 }, { scaleY: orientation.mirrorY ? -1 : 1 }, { rotate: `${orientation.rotation}deg` }] }]} /></View>
          <View pointerEvents="box-none" style={{ position: "absolute", width: outputWidth, height: outputHeight, left: (size.width - outputWidth) / 2, top: (size.height - outputHeight) / 2 }}>
            <EyeTrackingOverlay observation={observed} width={width} height={height} showRegion={false} showStatus={false} />
            {!settings[role].locked ? <EyeRegionEditor region={settings[role].roi} editing={editing} frameWidth={width} frameHeight={height} previewWidth={outputWidth} previewHeight={outputHeight} onCommit={(roi) => changeEye(role, { roi })} /> : null}
          </View>
          {!editing ? <Pressable accessibilityRole="button" accessibilityLabel={`Choose ${labels[role]} camera`} disabled={busy || live || recording} onPress={() => setPicker(role)} style={styles.sourceChip}><Text numberOfLines={1} style={styles.sourceChipText}>{configs[role].source?.label ?? (configs[role].url ? "MJPEG" : "Choose camera")}</Text></Pressable> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${editing ? "Finish editing" : "Edit"} ${labels[role].toLowerCase()} ROI`}
          accessibilityState={{ selected: editing, disabled: !canEdit }}
          disabled={!canEdit}
          onPress={() => setEditingEye(editing ? null : role)}
          style={[styles.action, editing && styles.selected, !canEdit && styles.disabled]}
        >
          <Text style={styles.actionText}>{editing ? "Done" : "Edit ROI"}</Text>
        </Pressable>
        <View style={styles.inline}>{(["ccw", "cw", "horizontal", "vertical"] as const).map((action) => <Pressable key={action} disabled={recording} style={styles.action} onPress={() => {
          setEditingEye(null)
          const next = { ...orientation, rotation: action === "ccw" ? (orientation.rotation + 270) % 360 : action === "cw" ? (orientation.rotation + 90) % 360 : orientation.rotation, mirrorX: action === "horizontal" ? !orientation.mirrorX : orientation.mirrorX, mirrorY: action === "vertical" ? !orientation.mirrorY : orientation.mirrorY }
          const nextWidth = next.rotation % 180 ? 480 : 640; const nextHeight = next.rotation % 180 ? 640 : 480
          changeEye(role, { transform: next, roi: { x: Math.round(nextWidth * 0.075), y: Math.round(nextHeight * 0.075), width: Math.round(nextWidth * 0.85), height: Math.round(nextHeight * 0.85) } })
        }}><Text style={styles.actionText}>{action === "ccw" ? "↶" : action === "cw" ? "↷" : action === "horizontal" ? "↔" : "↕"}</Text></Pressable>)}
          <Pressable accessibilityRole="button" accessibilityLabel={`Reset ${labels[role]} eye region`} disabled={recording || settings[role].locked} style={styles.action} onPress={() => changeEye(role, { roi: { x: 0, y: 0, width, height } })}><Text style={styles.actionText}>⛶</Text></Pressable>
        </View>
        <Pressable disabled={recording || (!settings[role].locked && (!observed?.model?.ready || observed?.status !== "tracking"))} onPress={() => {
          setEditingEye(null)
          changeEye(role, { locked: !settings[role].locked }, settings[role].locked)
        }} style={[styles.action, (recording || (!settings[role].locked && (!observed?.model?.ready || observed?.status !== "tracking"))) && styles.disabled]}><Text style={styles.actionText}>{settings[role].locked ? "Unlock model" : "Lock model"}</Text></Pressable>
        <Text style={styles.caption}>{observed?.model?.ready ? "Model ready" : `Model ${Math.round(observed?.model?.progress ?? 0)}%`}</Text>
        <View style={styles.inline}><Pressable disabled={recording} style={styles.action} onPress={() => changeEye(role, { thresholdMode: settings[role].thresholdMode === "auto" ? "manual" : "auto" })}><Text style={styles.actionText}>{settings[role].thresholdMode === "auto" ? "Threshold · Auto" : "Threshold · Manual"}</Text></Pressable>
        {settings[role].thresholdMode === "manual" ? <><Pressable disabled={recording} style={styles.action} onPress={() => changeEye(role, { threshold: Math.max(0, settings[role].threshold - 5) })}><Text style={styles.actionText}>−</Text></Pressable><Text style={styles.caption}>{settings[role].threshold}</Text><Pressable disabled={recording} style={styles.action} onPress={() => changeEye(role, { threshold: Math.min(255, settings[role].threshold + 5) })}><Text style={styles.actionText}>+</Text></Pressable></> : null}</View>
        <View style={styles.inline}><Text style={styles.caption}>FOV</Text><TextInput editable={!recording} keyboardType="decimal-pad" defaultValue={String(settings[role].fov)} key={`${role}-fov-${settings[role].fov}`} onEndEditing={(event) => { const value = Number(event.nativeEvent.text); if (value >= 10 && value <= 150 && value !== settings[role].fov) changeEye(role, { fov: value }) }} style={styles.shortInput} /></View>
        <View style={styles.inline}><Text style={styles.caption}>Radius mm</Text><TextInput editable={!recording} keyboardType="decimal-pad" defaultValue={String(settings[role].radius)} key={`${role}-radius-${settings[role].radius}`} onEndEditing={(event) => { const value = Number(event.nativeEvent.text); if (value >= 8 && value <= 16 && value !== settings[role].radius) changeEye(role, { radius: value }) }} style={styles.shortInput} /></View>
      </View>
    })}</View>
    <View style={styles.card}><Text style={styles.section}>CAMERAS</Text>{roles.map((role) => <Pressable key={role} onPress={() => setPicker(role)} disabled={busy || live || recording} style={styles.row}><Text style={styles.rowName}>{labels[role]}</Text><Text style={styles.link} numberOfLines={1}>{configs[role].source?.label ?? (configs[role].kind === "stream" && configs[role].url ? "MJPEG URL" : "Choose")}</Text></Pressable>)}
      <Pressable disabled={busy || recording} style={styles.primary} onPress={() => void (roles.some((role) => statuses[role] === "live") ? disconnect() : connect())}>{busy ? <ActivityIndicator color="#09251b" /> : <Text style={styles.primaryText}>{roles.some((role) => statuses[role] === "live") ? "Disconnect cameras" : "Connect cameras"}</Text>}</Pressable>
    </View>
    <View style={styles.card}><Text style={styles.section}>CALIBRATION</Text>
      <View style={styles.inline}><Text style={styles.caption}>Camera delay {snapshot.delayMs} ms</Text><Pressable disabled={recording || !!snapshot.capture} style={styles.action} onPress={() => session.engine.setDelay(snapshot.delayMs - 25)}><Text style={styles.actionText}>−</Text></Pressable><Pressable disabled={recording || !!snapshot.capture} style={styles.action} onPress={() => session.engine.setDelay(snapshot.delayMs + 25)}><Text style={styles.actionText}>+</Text></Pressable></View>
      <View style={styles.inline}><Text style={styles.caption}>Scene FOV (optional)</Text><TextInput editable={!recording && !snapshot.capture} value={sceneFov} keyboardType="decimal-pad" placeholder="Auto" placeholderTextColor={colors.muted} style={styles.shortInput} onChangeText={setSceneFov} onEndEditing={() => { const value = Number(sceneFov); if (!sceneFov.trim()) session.engine.setHorizontalFov(undefined); else if (value > 5 && value < 150) session.engine.setHorizontalFov(value); else setError("Enter a scene field of view between 5° and 150°.") }} /></View><View style={styles.inline}>{(["hand", "marker"] as const).map((item) => <Pressable key={item} disabled={!!snapshot.capture || recording} style={[styles.action, method === item && styles.selected]} onPress={() => { setMethod(item); session.engine.setMethod(item) }}><Text style={styles.actionText}>{item === "hand" ? "Fingertip" : "Marker"}</Text></Pressable>)}</View>
      {!snapshot.capture ? <Pressable disabled={!live || !eyesReady || recording} style={[styles.primary, (!live || !eyesReady || recording) && styles.disabled]} onPress={() => session.engine.startCapture("calibration", { fixedDistance: true })}><Text style={styles.primaryText}>Start calibration</Text></Pressable> : <>
        <Text style={styles.body}>{collection?.hint || snapshot.notice || "Wait for synchronized eyes and a steady reference."}</Text>
        {distanceHint ? <Text style={styles.body}>{distanceHint}</Text> : null}
        {collection?.target ? <Text style={styles.body}>{automaticHandCapture ? `${collection.holds.length}/${FIVE_POINT_CALIBRATION_TARGETS.length} saved` : `Target ${Math.round(collection.target[0] * 100)}%, ${Math.round(collection.target[1] * 100)}%`} · {Math.round(collection.progress * 100)}%</Text> : null}
        {snapshot.depthSweep === "ready" ? <Pressable style={styles.action} onPress={() => session.engine.startDepthSweep()}><Text style={styles.actionText}>Start depth sweep</Text></Pressable> : null}
        {snapshot.depthSweep === "recording" ? <Pressable style={styles.action} onPress={() => session.engine.finishDepthSweep()}><Text style={styles.actionText}>Finish depth sweep · {snapshot.depthSweepSamples ?? 0}</Text></Pressable> : null}
        {snapshot.depthSweep ? <Pressable style={styles.action} onPress={() => session.engine.continueAtWorkingDistance()}><Text style={styles.actionText}>Continue at one distance</Text></Pressable> : null}
        {snapshot.distancePass === "move-farther" ? <Pressable style={styles.action} onPress={() => session.engine.continueAtFartherDistance()}><Text style={styles.actionText}>Continue farther away</Text></Pressable> : null}
        {!automaticHandCapture && !snapshot.depthSweep && snapshot.distancePass !== "move-farther" ? <Pressable disabled={!collection?.canLock} style={styles.action} onPress={() => session.engine.lockPoint()}><Text style={styles.actionText}>Lock point</Text></Pressable> : null}
        <Pressable style={styles.action} onPress={() => session.engine.cancelCapture()}><Text style={styles.actionText}>Cancel</Text></Pressable>
      </>}
      {snapshot.notice ? <Text style={styles.body}>{snapshot.notice}</Text> : null}
      {snapshot.fitFailure?.retryIndex != null && !snapshot.capture ? <Pressable disabled={recording} style={styles.action} onPress={() => session.engine.retryCalibrationPoint()}><Text style={styles.actionText}>Retry calibration point</Text></Pressable> : null}
      {snapshot.validation && !snapshot.validation.passed && snapshot.validation.retryIndex != null && !snapshot.capture ? <Pressable disabled={recording} style={styles.action} onPress={() => session.engine.retryValidationPoint()}><Text style={styles.actionText}>Retry accuracy point</Text></Pressable> : null}
      {snapshot.validation ? <Text style={styles.body}>{snapshot.validation.passed ? "Verified" : "Not verified"} · {snapshot.validation.pixelRms.toFixed(1)} px RMS</Text> : null}
      {snapshot.calibration && !snapshot.capture ? <><TextInput value={profileName} editable={!recording} onChangeText={setProfileName} maxLength={60} style={styles.input} accessibilityLabel="Calibration profile name" /><Pressable disabled={recording || !eyesReady} style={styles.action} onPress={saveProfile}><Text style={styles.actionText}>Save profile</Text></Pressable><Pressable disabled={recording} style={styles.action} onPress={() => session.engine.startCapture("validation")}><Text style={styles.actionText}>Check accuracy</Text></Pressable><View style={styles.inline}><Text style={styles.caption}>Gaze offset</Text>{([0, 1] as const).map((axis) => <View key={axis} style={styles.inline}><Text style={styles.caption}>{axis === 0 ? "X" : "Y"} {snapshot.offset[axis].toFixed(2)}</Text><Pressable disabled={recording} style={styles.action} onPress={() => { const next: [number, number] = [...snapshot.offset]; next[axis] -= 0.01; session.engine.setOffset(next) }}><Text style={styles.actionText}>−</Text></Pressable><Pressable disabled={recording} style={styles.action} onPress={() => { const next: [number, number] = [...snapshot.offset]; next[axis] += 0.01; session.engine.setOffset(next) }}><Text style={styles.actionText}>+</Text></Pressable></View>)}</View></> : null}
      {profiles.map((profile) => <View key={profile.id} style={styles.row}><Pressable disabled={recording || !!snapshot.capture} onPress={() => loadProfile(profile)}><Text style={styles.body}>{profile.name}</Text></Pressable><Pressable disabled={recording} onPress={() => void deleteProfile(profile.id)}><Text style={styles.link}>Delete</Text></Pressable></View>)}
      {snapshot.measurement?.geometry3D ? <Text style={styles.body}>Depth ≈ {snapshot.measurement.geometry3D.distanceMm.toFixed(0)} mm · vergence {snapshot.measurement.geometry3D.vergenceDegrees.toFixed(1)}°</Text> : null}
    </View>
    <View style={styles.card}><Text style={styles.section}>RECORDING</Text>
      {!recording && !snapshot.calibration ? <Text style={styles.caption}>Complete calibration before recording gaze.</Text> : null}
      <Pressable disabled={busy || (!recording && (!live || !snapshot.calibration || !!snapshot.capture))} style={[styles.action, (busy || (!recording && (!live || !snapshot.calibration || !!snapshot.capture))) && styles.disabled]} onPress={() => void (recording ? stopRecording() : startRecording())}><Text style={styles.actionText}>{recording ? "■ Stop recording" : "● Record session"}</Text></Pressable>
      {recordingStartedAt !== null && (recording || finished) ? <HeatmapRangeControls key={recordingStartedAt} durationMs={Math.max(0, (finished && typeof finished.stoppedAt === "number" ? finished.stoppedAt : Math.max(recordingNow, recordingStartedAt)) - recordingStartedAt)} onExport={(range) => void shareData("heatmap", range)} /> : null}
      <SavedHeatmaps kind="binocular" activeId={recording ? recordingSessionId : null} />
      {finished ? <><View style={styles.inline}>{(["json", "gaze-csv", "eye-csv"] as const).map((format) => <Pressable key={format} style={styles.action} onPress={() => void shareData(format)}><Text style={styles.actionText}>{format === "json" ? "JSON" : format === "gaze-csv" ? "Gaze CSV" : "Eye CSV"}</Text></Pressable>)}</View>{finished.videos.map((video) => <Pressable key={video.uri} style={styles.row} onPress={() => void shareVideo(video).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not share video."))}><Text style={styles.body}>{labels[video.role]} video</Text><Text style={styles.link}>Share</Text></Pressable>)}</> : null}
    </View>
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </ScrollView>
  <Modal visible={picker !== null} transparent animationType="fade" onRequestClose={() => setPicker(null)}><View style={styles.scrim}><View style={[styles.sheet, { paddingBottom: 20 + Math.max(insets?.bottom ?? 0, 24) }]}><Text style={styles.sheetTitle}>{picker ? labels[picker] : "Camera"}</Text><View style={styles.inline}>{(["builtin", "uvc", "stream"] as CameraSourceKind[]).map((kind) => <Pressable key={kind} style={[styles.action, chosen?.kind === kind && styles.selected]} onPress={() => { if (picker) updateConfig(picker, { kind, source: null, modes: [], mode: null }) }}><Text style={styles.actionText}>{kind === "builtin" ? "Phone" : kind === "uvc" ? "USB" : "MJPEG URL"}</Text></Pressable>)}</View>
    {chosen?.kind === "stream" ? <TextInput value={chosen.url} onChangeText={(url) => { if (picker) updateConfig(picker, { url }) }} autoCapitalize="none" keyboardType="url" placeholder="http://camera/stream" placeholderTextColor={colors.muted} style={styles.input} /> : <ScrollView style={styles.sourceList}>{sources.filter((source) => source.kind === chosen?.kind).map((source) => <Pressable key={source.id} style={styles.row} onPress={() => { if (picker) void selectSource(picker, source) }}><Text style={styles.body}>{source.label}</Text></Pressable>)}</ScrollView>}
    {picker && chosen?.mode ? <Pressable style={styles.action} disabled={busy} onPress={() => void openModePicker(picker)}><Text style={styles.actionText}>{chosen.mode.width} × {chosen.mode.height} · {chosen.mode.fps.toFixed(1)} FPS · Change</Text></Pressable> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
    <View style={styles.inline}><Pressable style={styles.action} onPress={() => void refreshSources()}><Text style={styles.actionText}>Refresh</Text></Pressable><Pressable style={styles.action} onPress={() => setPicker(null)}><Text style={styles.actionText}>Done</Text></Pressable></View>
  </View></View></Modal>
  <Modal visible={modePicker !== null} transparent animationType="fade" onRequestClose={() => setModePicker(null)}><View style={styles.scrim}><View style={[styles.sheet, { paddingBottom: 20 + Math.max(insets?.bottom ?? 0, 24) }]}><ScrollView>{modePicker && modeConfig?.modes.length ? <CameraModeSelector modes={modeConfig.modes} selected={modeConfig.mode} onApply={(mode) => { updateConfig(modePicker, { mode }); setModePicker(null) }} /> : null}</ScrollView><Pressable style={styles.action} onPress={() => setModePicker(null)}><Text style={styles.actionText}>Close</Text></Pressable></View></View></Modal>
  {assetUri ? <><WebView ref={firstWorker} source={{ uri: assetUri }} style={styles.hidden} containerStyle={styles.hidden} onMessage={(event) => onWorkerMessage("eye", event)} allowFileAccess allowFileAccessFromFileURLs originWhitelist={["file://", "about:"]} /><WebView ref={secondWorker} source={{ uri: assetUri }} style={styles.hidden} containerStyle={styles.hidden} onMessage={(event) => onWorkerMessage("eye2", event)} allowFileAccess allowFileAccessFromFileURLs originWhitelist={["file://", "about:"]} /></> : null}
  </SafeAreaView>
}

const styles = StyleSheet.create({
  disabled: { opacity: 0.45 }, sourceChip: { position: "absolute", top: 7, left: 7, right: 7, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: "#08110edd" }, sourceChipText: { color: colors.text, fontSize: 10, fontWeight: "600" }, safe: { flex: 1, backgroundColor: colors.background }, header: { flexDirection: "row", alignItems: "center", gap: 16, padding: 16 }, headerButton: { color: colors.text, fontSize: 30 }, title: { flex: 1, color: colors.text, fontSize: 20, fontWeight: "700" }, link: { color: colors.accent, maxWidth: "65%" }, content: { padding: 16, gap: 14 }, target: { position: "absolute", width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: "#ffca70" }, scene: { height: 220, backgroundColor: "#090d0b", overflow: "hidden", borderRadius: 14 }, dot: { position: "absolute", width: 14, height: 14, borderRadius: 7, backgroundColor: colors.accent }, eyes: { flexDirection: "row", gap: 10 }, eyeColumn: { flex: 1, gap: 6 }, eyePreview: { aspectRatio: 4 / 3, backgroundColor: "#090d0b", overflow: "hidden", borderRadius: 10 }, caption: { color: colors.muted, fontSize: 11 }, card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14, gap: 10, backgroundColor: colors.surface }, section: { color: colors.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1 }, row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, gap: 12 }, rowName: { color: colors.text }, body: { color: colors.text, lineHeight: 20 }, error: { color: colors.danger }, inline: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, action: { paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 8 }, selected: { borderColor: colors.accent }, actionText: { color: colors.text, fontSize: 12, fontWeight: "600" }, primary: { backgroundColor: colors.accent, borderRadius: 9, padding: 12, alignItems: "center" }, primaryText: { color: "#09251b", fontWeight: "700" }, scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "#000a" }, sheet: { maxHeight: "80%", backgroundColor: colors.surface, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 20, gap: 12 }, sheetTitle: { color: colors.text, fontSize: 20, fontWeight: "700" }, sourceList: { maxHeight: 260, flexGrow: 0 }, shortInput: { minWidth: 55, color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 5 }, input: { color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10 }, hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
})
