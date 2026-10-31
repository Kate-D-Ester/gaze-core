import { useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { CameraPreview, cameraRuntime } from "../../modules/camera-runtime/src"
import type {
  CameraRole,
  CameraRuntimeEvent,
  CameraSource,
  CameraSourceStatus,
  EyeObservation,
  SceneObservation,
  VideoArtifact,
} from "../cameras/types"
import { createStreamSource } from "../cameras/network/stream-url"
import {
  estimateOnePoint,
  fitCalibration,
  mapGaze,
  validateCalibration,
  type CalibrationModel,
  type Point,
} from "../domain/scene/calibration"
import { shareHeatmap, shareSession, shareVideo } from "../domain/scene/export"
import { loadProfiles, saveProfile, type SceneProfile } from "../domain/scene/profile-store"
import {
  appendGazeRecord,
  createSession,
  MAX_HAND_OBSERVATIONS,
  MAX_SESSION_DURATION_MS,
  type CalibrationSample,
  type LocalSession,
} from "../domain/scene/session"
import { colors, spacing } from "../theme/tokens"

const stages = [
  { title: "Eye camera", eyebrow: "01 / SOURCE", help: "Choose the eye and scene sources, then connect the pair." },
  { title: "Eye region", eyebrow: "02 / FRAME", help: "Keep the pupil within the visible eye-camera region." },
  { title: "Eye model", eyebrow: "03 / TRACK", help: "Capture fresh pupil samples while looking in different directions." },
  { title: "Scene camera", eyebrow: "04 / SOURCE", help: "Confirm the outward view and camera orientation." },
  { title: "Calibration", eyebrow: "05 / MAP", help: "Capture detected fingertip or marker positions alongside fresh eye measurements." },
  { title: "Live scene gaze", eyebrow: "06 / USE", help: "Review live gaze, verify accuracy, and record local data." },
] as const

const initialStatuses: Record<CameraRole, CameraSourceStatus> = {
  eye: "disconnected",
  scene: "disconnected",
}

type ReceivedEye = { value: EyeObservation; receivedAt: number }
type ReceivedScene = { value: SceneObservation; receivedAt: number }
type CalibrationMethod = "fingertip" | "marker" | "one-point"

export function SceneApp() {
  const { width, height } = useWindowDimensions()
  const wide = width >= 760 || width > height
  const [stageIndex, setStageIndex] = useState(0)
  const [sources, setSources] = useState<CameraSource[]>([])
  const [eyeSource, setEyeSource] = useState<CameraSource | null>(null)
  const [sceneSource, setSceneSource] = useState<CameraSource | null>(null)
  const [activeRole, setActiveRole] = useState<CameraRole>("eye")
  const [streamUrl, setStreamUrl] = useState("")
  const [streamError, setStreamError] = useState("")
  const [statuses, setStatuses] = useState(initialStatuses)
  const [runtimeError, setRuntimeError] = useState("")
  const [isConnecting, setIsConnecting] = useState(false)
  const [eyeObservation, setEyeObservation] = useState<ReceivedEye | null>(null)
  const [sceneObservation, setSceneObservation] = useState<ReceivedScene | null>(null)
  const [modelSamples, setModelSamples] = useState<Point[]>([])
  const [modelLocked, setModelLocked] = useState(false)
  const [roiInset, setRoiInset] = useState(18)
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
  const sceneObservationRef = useRef<ReceivedScene | null>(null)
  const calibrationRef = useRef<CalibrationModel | null>(null)
  const offsetRef = useRef<Point>([0, 0])
  const cameraDelayRef = useRef(0)

  useEffect(() => { calibrationRef.current = calibration }, [calibration])
  useEffect(() => { offsetRef.current = offset }, [offset])
  useEffect(() => { cameraDelayRef.current = cameraDelayMs }, [cameraDelayMs])
  useEffect(() => { void cameraRuntime.setEyeRegion(roiInset) }, [roiInset])

  const eyeReady = modelLocked && eyeObservation?.value.status === "tracking"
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
        const found = await cameraRuntime.discoverSources()
        if (!active) return
        let merged = found
        setSources((previous) => {
          const manualStreams = previous.filter((source) => source.kind === "stream")
          merged = [...found, ...manualStreams.filter((stream) => !found.some((item) => item.id === stream.id))]
          return merged
        })
        const preferredEye = found.find((item) => item.facing === "front") ?? found[0] ?? null
        const preferredScene = found.find((item) => item.facing === "back") ?? found.find((item) => item.id !== preferredEye?.id) ?? null
        setEyeSource((current) => current ? merged.find((item) => item.id === current.id) ?? preferredEye : preferredEye)
        setSceneSource((current) => current ? merged.find((item) => item.id === current.id) ?? preferredScene : preferredScene)
      } catch (error) {
        if (active) setRuntimeError(error instanceof Error ? error.message : "Could not discover camera sources.")
      }
    }
    void refresh()
    void loadProfiles().then((saved) => { if (active) setProfiles(saved) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const unsubscribe = cameraRuntime.subscribe((event: CameraRuntimeEvent) => {
      if (event.type === "source-state") {
        setStatuses((current) => ({ ...current, [event.role]: event.status }))
        return
      }
      if (event.type === "eye-observation") {
        const received = { value: event.observation, receivedAt: Date.now() }
        setEyeObservation(received)
        const session = sessionRef.current
        if (recordingRef.current && session) {
          const next = appendObservedFrame(session, received, sceneObservationRef.current, calibrationRef.current, offsetRef.current, cameraDelayRef.current)
          if (next !== session) {
            sessionRef.current = next
            setActiveSession(next)
            if (next.stoppedAt && !session.stoppedAt) {
              recordingRef.current = false
              setIsRecording(false)
              setNotice("The gaze-data limit was reached. Finalizing camera video files.")
              void cameraRuntime.stopRecording("session-limit").then((videos) => {
                const final = { ...(sessionRef.current ?? next), videos: mergeVideos((sessionRef.current ?? next).videos, videos) }
                sessionRef.current = final
                setActiveSession(final)
              }).catch((error) => setRuntimeError(error instanceof Error ? error.message : "Could not finalize camera videos."))
            }
          }
        }
        return
      }
      if (event.type === "scene-observation") {
        const received = { value: event.observation, receivedAt: Date.now() }
        sceneObservationRef.current = received
        setSceneObservation(received)
        return
      }
      if (event.type === "recording-stopped") {
        recordingRef.current = false
        setIsRecording(false)
        const current = sessionRef.current
        if (current) {
          const finished = {
          ...current,
          stoppedAt: current.stoppedAt ?? Date.now(),
          videos: mergeVideos(current.videos, event.videos),
          }
          sessionRef.current = finished
          setActiveSession(finished)
        }
        setNotice(event.reason === "limit" ? "Recording reached a local time or file-size limit and was saved." : "Camera video recording was finalized.")
        if (event.message) setRuntimeError(event.message)
        return
      }
      setRuntimeError(event.message)
      if (event.code === "SOURCE_LIST_CHANGED") {
        void cameraRuntime.discoverSources().then((found) => {
          setSources((previous) => [...found, ...previous.filter((item) => item.kind === "stream")])
        }).catch(() => setRuntimeError("Could not refresh the camera list."))
      }
    })
    return () => {
      unsubscribe()
      void cameraRuntime.close()
    }
  }, [])

  useEffect(() => {
    if (!isRecording) return
    const timer = setInterval(() => {
      setSessionElapsedSeconds(Math.floor((Date.now() - (activeSession?.startedAt ?? Date.now())) / 1000))
    }, 1000)
    return () => clearInterval(timer)
  }, [activeSession?.startedAt, isRecording])

  const selectSource = (role: CameraRole, source: CameraSource) => {
    void cameraRuntime.close()
    setStatuses(initialStatuses)
    setRuntimeError("")
    if (role === "eye") setEyeSource(source)
    else setSceneSource(source)
  }

  const assignStream = () => {
    try {
      const source = createStreamSource(streamUrl)
      setSources((current) => current.some((item) => item.id === source.id) ? current : [...current, source])
      selectSource(activeRole, source)
      setStreamError("")
      setNotice("Stream URL assigned to the " + activeRole + " camera.")
    } catch (error) {
      setStreamError(error instanceof Error ? error.message : "Enter a valid stream URL.")
    }
  }

  const connectPair = async () => {
    if (!eyeSource || !sceneSource) {
      setRuntimeError("Choose one camera for each role before connecting.")
      return
    }
    setIsConnecting(true)
    setRuntimeError("")
    try {
      const capability = await cameraRuntime.canOpenPair(eyeSource, sceneSource)
      if (!capability.supported) throw new Error(capability.reason ?? "This camera pair is not supported.")
      for (const source of [eyeSource, sceneSource]) {
        if (!(await cameraRuntime.requestPermission(source.id))) {
          throw new Error("Camera access was not granted for " + source.label + ".")
        }
      }
      await cameraRuntime.openPair({ eye: eyeSource, scene: sceneSource })
      setNotice("Waiting for fresh frames from both cameras.")
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : "Could not connect both camera sources.")
    } finally {
      setIsConnecting(false)
    }
  }

  const captureEyeModelSample = () => {
    const eye = eyeObservation?.value
    if (!eye || Date.now() - (eyeObservation?.receivedAt ?? 0) > 250 || eye.status !== "tracking" || !eye.gazeFeature) {
      setNotice("Wait for a fresh, clear pupil before capturing a sample.")
      return
    }
    setModelSamples((current) => [...current, [eye.gazeFeature!.x, eye.gazeFeature!.y]])
    setModelLocked(false)
    setNotice("Pupil sample captured. Look in another direction and capture again.")
  }

  const captureCalibrationPoint = (
    scenePoint: Point,
    sceneFrame: ReceivedScene | null,
    validation = false,
    referenceKind: CalibrationSample["referenceKind"] = "one-point",
  ) => {
    const received = eyeObservation
    const eye = received?.value
    if (!eye || Date.now() - received.receivedAt > 250 || eye.status !== "tracking" || !eye.gazeFeature) {
      setNotice("Wait for a fresh, tracked pupil before saving this point.")
      return
    }
    if (!sceneFrame || Date.now() - sceneFrame.receivedAt > 250) {
      setNotice("Wait for a fresh scene frame before capturing this calibration point.")
      return
    }
    const expectedEyeTimeNs = sceneFrame.value.timestampNs - cameraDelayMs * 1_000_000
    if (Math.abs(eye.timestampNs - expectedEyeTimeNs) > 100_000_000) {
      setNotice("The eye and scene frames are out of sync. Adjust camera delay or capture again.")
      return
    }
    if (!validation && !eyeReady) {
      setNotice("Finish eye-model setup and lock the model before calibrating.")
      return
    }
    const sample: CalibrationSample = {
      feature: [eye.gazeFeature.x, eye.gazeFeature.y],
      scene: scenePoint,
      timestampMs: Date.now(),
      frameId: eye.frameId,
      eyeTimestampNs: eye.timestampNs,
      sceneFrameId: sceneFrame.value.frameId,
      sceneTimestampNs: sceneFrame.value.timestampNs,
      cameraDelayMs,
      referenceKind,
    }
    if (validation) {
      const next = [...validationSamples, sample]
      setValidationSamples(next)
      if (next.length >= 5 && calibration) {
        const result = validateCalibration(calibration, next.slice(-5), previewSize.width, previewSize.height)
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

  const onScenePreviewPress = (event: { nativeEvent: { locationX: number; locationY: number } }) => {
    const tapPoint: Point = [
      Math.max(0, Math.min(1, event.nativeEvent.locationX / previewSize.width)),
      Math.max(0, Math.min(1, event.nativeEvent.locationY / previewSize.height)),
    ]
    const referenceFrame = sceneObservation && Date.now() - sceneObservation.receivedAt <= 250
      ? sceneObservation
      : null
    const reference = referenceFrame?.value ?? null
    let point = tapPoint
    let referenceKind: CalibrationSample["referenceKind"] = "one-point"
    if (method === "fingertip") {
      const fingertip = reference?.hands[0]?.landmarks[8]
      if (!fingertip) {
        setNotice("Keep one hand clearly in view, then capture when the index fingertip appears.")
        return
      }
      point = cameraPointToPreview([fingertip.x, fingertip.y], reference.width, reference.height, previewSize.width, previewSize.height)
      referenceKind = "fingertip"
    } else if (method === "marker") {
      if (!reference?.marker) {
        setNotice("Keep one large printed calibration marker in view, then capture when its center is detected.")
        return
      }
      point = cameraPointToPreview([reference.marker.center.x, reference.marker.center.y], reference.width, reference.height, previewSize.width, previewSize.height)
      referenceKind = "marker"
    }
    if (stageIndex === 4) captureCalibrationPoint(point, referenceFrame, false, referenceKind)
    if (stageIndex === 5 && validationMode) captureCalibrationPoint(point, referenceFrame, true, referenceKind)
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
      const recording = await cameraRuntime.startRecording(session.id)
      const sceneSnapshotUri = await cameraRuntime.captureSceneSnapshot(session.id).catch(() => null)
      const started = {
        ...session,
        recordingStartedAtNs: recording.startedAtNs ?? null,
        sceneSnapshotUri,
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
      const videos = await cameraRuntime.stopRecording("user")
      const current = sessionRef.current
      if (current) {
        const finished = {
        ...current,
        stoppedAt: Date.now(),
        videos: mergeVideos(current.videos, videos),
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

  const share = async (kind: "json" | "csv" | "heatmap") => {
    if (!activeSession) return
    try {
      if (kind === "heatmap") await shareHeatmap(activeSession)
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
    ? statuses.eye === "live" && statuses.scene === "live"
    : stageIndex === 2
      ? modelSamples.length >= 3 && modelLocked
      : stageIndex === 3
        ? statuses.scene === "live"
        : stageIndex === 4
          ? !!calibration
          : true
  const stage = stages[stageIndex] ?? stages[0]

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <View style={styles.header}>
          <View style={styles.brandLockup}>
            <View style={styles.brandMark}><View style={styles.brandDot} /></View>
            <View>
              <Text style={styles.brand}>GazeCore</Text>
              <Text style={styles.brandSub}>SCENE CAMERA</Text>
            </View>
          </View>
          <View style={styles.stageCounter}>
            <Text style={styles.stageCounterText}>{String(stageIndex + 1).padStart(2, "0")} <Text style={styles.counterMuted}>/ 06</Text></Text>
          </View>
        </View>

        <View style={styles.progressTrack}>
          {stages.map((item, index) => (
            <View key={item.title} style={[styles.progressSegment, index <= stageIndex && styles.progressSegmentActive]} />
          ))}
        </View>

        <View style={[styles.workspace, wide && styles.workspaceWide]}>
          <View style={[styles.previewColumn, wide && styles.previewColumnWide]}>
            <View style={styles.previewHeader}>
              <View style={[styles.liveDot, statuses.scene === "live" && styles.liveDotOn]} />
              <Text style={styles.previewLabel}>SCENE PREVIEW</Text>
              <Text style={styles.previewMeta}>{statusText(statuses.scene)}</Text>
            </View>
            <View
              style={[styles.scenePreview, wide && styles.scenePreviewWide]}
              onLayout={(event) => setPreviewSize({
                width: Math.max(1, event.nativeEvent.layout.width),
                height: Math.max(1, event.nativeEvent.layout.height),
              })}
            >
              <CameraPreview role="scene" style={StyleSheet.absoluteFill} />
              <View pointerEvents="none" style={styles.previewReticle}>
                <View style={styles.reticleLineH} />
                <View style={styles.reticleLineV} />
                <View style={styles.reticleCenter} />
              </View>
              {mappedGaze && stageIndex === 5 ? (
                <View pointerEvents="none" style={[
                  styles.gazeDot,
                  { left: String(mappedGaze[0] * 100) + "%", top: String(mappedGaze[1] * 100) + "%" },
                ]} />
              ) : null}
              {stageIndex === 4 && method === "fingertip" && sceneObservation?.value.hands[0]?.landmarks[8] ? (() => {
                const fingertip = sceneObservation.value.hands[0].landmarks[8]
                const point = cameraPointToPreview([fingertip.x, fingertip.y], sceneObservation.value.width, sceneObservation.value.height, previewSize.width, previewSize.height)
                return <View pointerEvents="none" style={[styles.referenceDot, { left: `${point[0] * 100}%`, top: `${point[1] * 100}%` }]} />
              })() : null}
              {stageIndex === 4 && method === "marker" && sceneObservation?.value.marker ? (() => {
                const marker = sceneObservation.value.marker.center
                const point = cameraPointToPreview([marker.x, marker.y], sceneObservation.value.width, sceneObservation.value.height, previewSize.width, previewSize.height)
                return <View pointerEvents="none" style={[styles.referenceDot, styles.markerDot, { left: `${point[0] * 100}%`, top: `${point[1] * 100}%` }]} />
              })() : null}
              {statuses.scene !== "live" ? <Text pointerEvents="none" style={styles.previewHint}>Connect a scene source to show fresh frames</Text> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={stageIndex === 4 ? "Capture gaze point at this scene location" : "Capture validation point at this scene location"}
                onPress={onScenePreviewPress}
                style={StyleSheet.absoluteFill}
              />
              <View pointerEvents="none" style={styles.previewFooter}>
                <Text style={styles.previewFooterText}>{stageIndex === 4
                  ? method === "one-point" ? "TAP THE REFERENCE POINT" : "TAP THE FINGERTIP OR MARKER"
                  : stageIndex === 5 && validationMode ? "TAP FIVE FRESH REFERENCE POINTS" : statuses.scene === "live" ? "LIVE SCENE IMAGE" : "WAITING FOR SOURCE"}</Text>
                {mappedGaze && stageIndex === 5 ? <Text style={styles.previewFooterText}>{mappedGaze[0] < 0 || mappedGaze[0] > 1 || mappedGaze[1] < 0 || mappedGaze[1] > 1 ? "OUTSIDE VIEW" : "GAZE"}</Text> : null}
              </View>
            </View>
            <View style={styles.eyeTile}>
              <View style={styles.eyePreview}><CameraPreview role="eye" mirror style={StyleSheet.absoluteFill} /></View>
              <View style={styles.eyeTileCopy}>
                <Text style={styles.eyeTileTitle}>Eye camera</Text>
                <Text style={styles.eyeTileStatus}>{eyeObservation?.value.status === "tracking"
                  ? "Pupil " + Math.round((eyeObservation.value.pupil?.confidence ?? 0) * 100) + "%"
                  : statusText(statuses.eye)}</Text>
              </View>
              <View style={[styles.statusPill, statuses.eye === "live" && styles.statusPillOn]}>
                <Text style={[styles.statusPillText, statuses.eye === "live" && styles.statusPillTextOn]}>{statuses.eye === "live" ? "LIVE" : statusText(statuses.eye).toUpperCase()}</Text>
              </View>
            </View>
          </View>

          <ScrollView style={styles.controlsColumn} contentContainerStyle={styles.controlsContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.stageEyebrow}>{stage.eyebrow}</Text>
            <Text style={styles.title}>{stage.title}</Text>
            <Text style={styles.help}>{stage.help}</Text>

            {stageIndex === 0 || stageIndex === 3 ? (
              <SourceControls
                activeRole={stageIndex === 0 ? activeRole : "scene"}
                eyeSource={eyeSource}
                sceneSource={sceneSource}
                sources={sources}
                streamUrl={streamUrl}
                streamError={streamError}
                statuses={statuses}
                isConnecting={isConnecting}
                onRoleChange={setActiveRole}
                onSourceSelect={selectSource}
                onStreamUrlChange={setStreamUrl}
                onAssignStream={assignStream}
                onRefresh={() => void cameraRuntime.discoverSources().then(setSources).catch((error) => setRuntimeError(String(error)))}
                onConnect={() => void connectPair()}
                onDisconnect={() => { void cameraRuntime.close(); setStatuses(initialStatuses) }}
              />
            ) : null}

            {stageIndex === 1 ? (
              <View style={styles.sourceCard}>
                <Text style={styles.sectionLabel}>EYE REGION · {roiInset}% INSET</Text>
                <Text style={styles.bodyText}>Move the crop to include the complete eye and keep reflections near the center.</Text>
                <View style={styles.roiAdjuster}>
                  <Pressable style={styles.smallButton} accessibilityRole="button" accessibilityLabel="Widen eye region" onPress={() => setRoiInset((value) => Math.max(4, value - 2))}><Text style={styles.smallButtonText}>−</Text></Pressable>
                  <View style={styles.roiBox}><Text style={styles.roiText}>EYE REGION</Text></View>
                  <Pressable style={styles.smallButton} accessibilityRole="button" accessibilityLabel="Narrow eye region" onPress={() => setRoiInset((value) => Math.min(40, value + 2))}><Text style={styles.smallButtonText}>+</Text></Pressable>
                </View>
                <View style={styles.noticeCard}><Text style={styles.noticeText}>Pupil status: {eyeObservation?.value.status === "tracking" ? "tracking" : eyeObservation?.value.lossReason ?? "waiting for eye frames"}</Text></View>
              </View>
            ) : null}

            {stageIndex === 2 ? (
              <View style={styles.sourceCard}>
                <Text style={styles.sectionLabel}>PUPIL MODEL</Text>
                <Text style={styles.bodyText}>Samples {modelSamples.length} / 3 minimum · Current state: {eyeObservation?.value.status ?? "waiting"}</Text>
                <View style={styles.buttonRow}>
                  <ActionButton label="Capture pupil sample" disabled={eyeObservation?.value.status !== "tracking"} onPress={captureEyeModelSample} />
                  <ActionButton label="Reset" subtle onPress={() => { setModelSamples([]); setModelLocked(false) }} />
                </View>
                <ActionButton label={modelLocked ? "Model locked · unlock" : "Lock eye model"} disabled={modelSamples.length < 3} subtle onPress={() => { setModelLocked((value) => !value); setNotice(modelLocked ? "Eye model unlocked." : "Eye model locked. Continue to scene setup.") }} />
                <View style={styles.noticeCard}><Text style={styles.noticeText}>{eyeReady ? "Eye model ready · fresh pupil samples enabled" : "Capture at least three tracked pupil positions, then lock the model."}</Text></View>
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
                    <MethodChip label="Heatmap" onPress={() => void share("heatmap")} />
                  </View> : null}
                  {activeSession?.videos.map((video) => <Pressable key={video.uri} onPress={() => void shareRecordedVideo(video)} style={styles.profileRow}><Text style={styles.profileName}>{video.role === "eye" ? "Eye camera video" : "Scene camera video"}</Text><Text style={styles.profileMeta}>{(video.sizeBytes / (1024 * 1024)).toFixed(1)} MB · Share</Text></Pressable>)}
                  <Text style={styles.finePrint}>{activeSession ? `${activeSession.handObservations.length} hand observations · ${activeSession.videos.length} video files` : "Eye and scene videos are encoded locally when recording starts."}</Text>
                </View>
              </View>
            ) : null}

            {runtimeError ? <View style={styles.errorCard}><Text style={styles.errorText}>{runtimeError}</Text></View> : null}
            {notice && stageIndex !== 4 ? <Text style={styles.noticeText}>{notice}</Text> : null}
            <View style={styles.deviceNote}>
              <Text style={styles.deviceNoteIcon}>i</Text>
              <Text style={styles.deviceNoteText}>Android UVC requires USB-host support and device permission. iPad UVC requires iPadOS 17+ and system camera support.</Text>
            </View>
          </ScrollView>
        </View>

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
      </View>
    </SafeAreaView>
  )
}

type SourceControlsProps = {
  activeRole: CameraRole
  eyeSource: CameraSource | null
  sceneSource: CameraSource | null
  sources: CameraSource[]
  streamUrl: string
  streamError: string
  statuses: Record<CameraRole, CameraSourceStatus>
  isConnecting: boolean
  onRoleChange: (role: CameraRole) => void
  onSourceSelect: (role: CameraRole, source: CameraSource) => void
  onStreamUrlChange: (value: string) => void
  onAssignStream: () => void
  onRefresh: () => void
  onConnect: () => void
  onDisconnect: () => void
}

function SourceControls(props: SourceControlsProps) {
  const selected = props.activeRole === "eye" ? props.eyeSource : props.sceneSource
  return (
    <View style={styles.sourceCard}>
      <View style={styles.cardHeadingRow}>
        <Text style={styles.sectionLabel}>{props.activeRole.toUpperCase()} CAMERA SOURCE</Text>
        <Pressable accessibilityRole="button" onPress={props.onRefresh}><Text style={styles.linkText}>Refresh</Text></Pressable>
      </View>
      {props.activeRole === "eye" ? (
        <View style={styles.chipRow}>
          <MethodChip label="Eye source" selected onPress={() => props.onRoleChange("eye")} />
          <MethodChip label="Scene source" selected={false} onPress={() => props.onRoleChange("scene")} />
        </View>
      ) : null}
      <Text style={styles.bodyText}>Selected: {selected?.label ?? "Choose a source"} · {statusText(props.activeRole === "eye" ? props.statuses.eye : props.statuses.scene)}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sourceList}>
        {props.sources.map((source) => (
          <MethodChip
            key={source.id}
            label={(source.kind === "uvc" ? "USB · " : source.kind === "stream" ? "URL · " : "PHONE · ") + source.label}
            selected={selected?.id === source.id}
            onPress={() => props.onSourceSelect(props.activeRole, source)}
          />
        ))}
        {props.sources.length === 0 ? <Text style={styles.placeholderText}>No built-in or USB camera detected yet.</Text> : null}
      </ScrollView>
      <Text style={styles.sectionLabel}>MJPEG / VIDEO STREAM URL</Text>
      <TextInput
        value={props.streamUrl}
        onChangeText={props.onStreamUrlChange}
        placeholder="http://192.168.1.20:81/stream"
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        accessibilityLabel="MJPEG or video stream URL"
        style={styles.input}
      />
      <Text style={styles.fieldHint}>Paste an HTTP(S) MJPEG URL or a video URL playable by this device. No RTSP or embedded login credentials.</Text>
      {props.streamError ? <Text style={styles.errorText}>{props.streamError}</Text> : null}
      <ActionButton label={"Use URL for " + props.activeRole} onPress={props.onAssignStream} />
      <View style={styles.buttonRow}>
        <ActionButton label={props.isConnecting ? "Connecting…" : "Connect both cameras"} disabled={props.isConnecting || !props.eyeSource || !props.sceneSource} onPress={props.onConnect} />
        <ActionButton label="Disconnect" subtle onPress={props.onDisconnect} />
      </View>
      {props.isConnecting ? <ActivityIndicator color={colors.accentStrong} /> : null}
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
): LocalSession {
  const eye = receivedEye.value
  if (session.records.at(-1)?.eyeFrameId === eye.frameId) return session
  const now = Date.now()
  const scene = receivedScene && now - receivedScene.receivedAt <= 250 ? receivedScene.value : null
  const feature = eye.gazeFeature ? [eye.gazeFeature.x, eye.gazeFeature.y] as Point : null
  const mapped = calibration && feature ? mapGaze(calibration, feature) : null
  const gaze = mapped ? [mapped[0] + offset[0], mapped[1] + offset[1]] as Point : null
  const eyeFresh = now - receivedEye.receivedAt <= 250
  const inFrame = !!gaze && gaze.every((value) => value >= 0 && value <= 1)
  const record = {
    elapsedMs: now - session.startedAt,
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
    scenePixels: gaze && scene ? [gaze[0] * scene.width, gaze[1] * scene.height] as Point : null,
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
  header: { height: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brandLockup: { flexDirection: "row", alignItems: "center", gap: 11 },
  brandMark: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  brandDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.background },
  brand: { color: colors.text, fontSize: 15, fontWeight: "700", letterSpacing: 0.2 },
  brandSub: { marginTop: 2, color: colors.muted, fontSize: 8, fontWeight: "700", letterSpacing: 1.5 },
  stageCounter: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 7 },
  stageCounterText: { color: colors.accent, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  counterMuted: { color: colors.muted, fontWeight: "500" },
  progressTrack: { flexDirection: "row", gap: 5, height: 3, marginBottom: 12 },
  progressSegment: { flex: 1, borderRadius: 2, backgroundColor: colors.border },
  progressSegmentActive: { backgroundColor: colors.accentStrong },
  workspace: { flex: 1, gap: spacing.sm },
  workspaceWide: { flexDirection: "row", gap: spacing.lg },
  previewColumn: { flex: 1, minHeight: 150 },
  previewColumnWide: { flex: 1.5 },
  previewHeader: { height: 28, flexDirection: "row", alignItems: "center", gap: 8 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted },
  liveDotOn: { backgroundColor: colors.accentStrong },
  previewLabel: { color: colors.muted, fontSize: 9, fontWeight: "700", letterSpacing: 1.1 },
  previewMeta: { marginLeft: "auto", color: colors.muted, fontSize: 8, letterSpacing: 0.7 },
  scenePreview: { flex: 1, minHeight: 120, borderRadius: 17, borderColor: colors.border, borderWidth: 1, backgroundColor: colors.preview, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  scenePreviewWide: { minHeight: 210 },
  previewReticle: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: "#34403D", alignItems: "center", justifyContent: "center" },
  reticleLineH: { position: "absolute", width: 68, height: 1, backgroundColor: "#202927" },
  reticleLineV: { position: "absolute", height: 68, width: 1, backgroundColor: "#202927" },
  reticleCenter: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accentStrong },
  gazeDot: { position: "absolute", width: 17, height: 17, borderRadius: 9, marginLeft: -8, marginTop: -8, borderWidth: 2, borderColor: "#DDFCEF", backgroundColor: "#62E7B0", zIndex: 5 },
  referenceDot: { position: "absolute", width: 15, height: 15, borderRadius: 8, marginLeft: -7, marginTop: -7, borderWidth: 2, borderColor: "#FFF2CE", backgroundColor: "#FFC85B", zIndex: 6 },
  markerDot: { backgroundColor: "#F07878", borderColor: "#FFE0E0" },
  previewHint: { position: "absolute", bottom: 38, color: "#72807D", fontSize: 10 },
  previewFooter: { position: "absolute", left: 10, right: 10, bottom: 8, flexDirection: "row", justifyContent: "space-between" },
  previewFooterText: { color: "#8F9D99", fontSize: 7, fontWeight: "700", letterSpacing: 0.7 },
  eyeTile: { minHeight: 48, marginTop: 8, paddingHorizontal: 9, flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface },
  eyePreview: { width: 40, height: 36, borderRadius: 7, overflow: "hidden", backgroundColor: colors.preview },
  eyeTileCopy: { marginLeft: 9, gap: 2 },
  eyeTileTitle: { color: colors.text, fontSize: 10, fontWeight: "600" },
  eyeTileStatus: { color: colors.muted, fontSize: 8 },
  statusPill: { marginLeft: "auto", paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, backgroundColor: "#232B2D" },
  statusPillOn: { backgroundColor: "#17352C" },
  statusPillText: { color: colors.muted, fontSize: 7, fontWeight: "700", letterSpacing: 0.6 },
  statusPillTextOn: { color: colors.accentStrong },
  controlsColumn: { flexGrow: 0, maxHeight: "54%" },
  controlsContent: { paddingTop: 4, paddingBottom: spacing.md },
  stageEyebrow: { color: colors.accentStrong, fontSize: 9, fontWeight: "700", letterSpacing: 1.1 },
  title: { marginTop: 5, color: colors.text, fontSize: 23, fontWeight: "700", letterSpacing: -0.5 },
  help: { marginTop: 6, color: colors.muted, fontSize: 11, lineHeight: 16 },
  sourceCard: { marginTop: 13, padding: 13, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 9 },
  cardHeadingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionLabel: { color: colors.muted, fontSize: 8, fontWeight: "700", letterSpacing: 1 },
  bodyText: { color: "#A6B1AE", fontSize: 10, lineHeight: 15 },
  placeholderText: { color: "#778481", fontSize: 10 },
  fieldHint: { color: colors.muted, fontSize: 9, lineHeight: 13 },
  input: { minHeight: 40, paddingHorizontal: 11, borderRadius: 9, borderColor: colors.border, borderWidth: 1, backgroundColor: colors.background, color: colors.text, fontSize: 11 },
  sourceList: { gap: 7, paddingVertical: 2 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { minHeight: 31, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, justifyContent: "center" },
  chipSelected: { borderColor: colors.accentStrong, backgroundColor: "#153329" },
  chipText: { color: "#A6B1AE", fontSize: 9, fontWeight: "600" },
  chipTextSelected: { color: colors.accentStrong },
  actionButton: { minHeight: 38, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", marginTop: 4 },
  actionButtonSubtle: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  actionText: { color: colors.background, fontSize: 10, fontWeight: "700" },
  actionTextSubtle: { color: colors.text },
  buttonRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  linkText: { color: colors.accentStrong, fontSize: 9, fontWeight: "600" },
  errorCard: { marginTop: 9, padding: 10, borderRadius: 9, borderWidth: 1, borderColor: "#573E3B", backgroundColor: "#2B1D1C" },
  errorText: { color: "#F0A79D", fontSize: 10, lineHeight: 15 },
  noticeCard: { padding: 10, borderRadius: 9, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  noticeText: { color: "#A6B1AE", fontSize: 9, lineHeight: 14 },
  readyText: { color: colors.accentStrong, fontSize: 10, fontWeight: "600" },
  roiAdjuster: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 68, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.background },
  roiBox: { width: "55%", height: 40, borderWidth: 1, borderColor: colors.accentStrong, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  roiText: { color: colors.accentStrong, fontSize: 8, fontWeight: "700", letterSpacing: 0.7 },
  smallButton: { width: 28, height: 28, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised, alignItems: "center", justifyContent: "center" },
  smallButtonText: { color: colors.text, fontSize: 15, lineHeight: 18 },
  profileRow: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 9, borderRadius: 8, backgroundColor: colors.background },
  profileName: { color: colors.text, fontSize: 10, fontWeight: "600" },
  profileMeta: { color: colors.muted, fontSize: 8 },
  offsetRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  offsetLabel: { color: colors.muted, fontSize: 9, fontWeight: "700" },
  offsetValue: { minWidth: 34, textAlign: "center", color: colors.text, fontSize: 9 },
  recordCard: { marginTop: 5, padding: 11, borderRadius: 10, backgroundColor: colors.background, gap: 6 },
  recordTitle: { color: colors.text, fontSize: 10, fontWeight: "700" },
  recordMeta: { color: colors.muted, fontSize: 9 },
  finePrint: { color: "#727D7A", fontSize: 8, lineHeight: 12 },
  deviceNote: { marginTop: 12, flexDirection: "row", gap: 8, paddingHorizontal: 2 },
  deviceNoteIcon: { width: 16, height: 16, textAlign: "center", lineHeight: 16, borderRadius: 8, overflow: "hidden", color: colors.accent, backgroundColor: "#17352C", fontSize: 10, fontWeight: "700" },
  deviceNoteText: { flex: 1, color: colors.muted, fontSize: 9, lineHeight: 14 },
  footer: { minHeight: 54, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 8 },
  backButton: { minWidth: 85, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: 12 },
  backText: { color: colors.muted, fontSize: 11, fontWeight: "600" },
  nextButton: { minWidth: 124, minHeight: 40, paddingHorizontal: 15, borderRadius: 12, backgroundColor: colors.accent, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  nextText: { color: colors.background, fontSize: 11, fontWeight: "700" },
  nextArrow: { color: colors.background, fontSize: 19, lineHeight: 21 },
  buttonDisabled: { opacity: 0.35 },
})
