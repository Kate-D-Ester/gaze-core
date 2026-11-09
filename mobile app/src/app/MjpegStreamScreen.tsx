import { useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import * as Sharing from "expo-sharing"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { cameraRuntime, cameraRuntimeAvailable } from "../../modules/camera-runtime/src"
import type {
  CameraMode,
  CameraRuntimeEvent,
  CameraSource,
  CaptureJobState,
  MjpegStreamSelection,
  MjpegStreamStatus,
  MjpegRecordingState,
} from "../cameras/types"
import { orderCameraModes, preferredCameraMode, resolveCameraMode } from "../cameras/modes"
import { appendCameraId, uniqueCameraIds } from "../cameras/selection"
import { matchSavedCamera, savedCameraKey } from "../cameras/camera-preferences"
import { colors } from "../theme/tokens"
import { CameraIcon } from "./HomeScreen"
import { CameraModeSelector } from "./CameraModeSelector"
import { MjpegPreview } from "./MjpegPreview"
import { defaultMjpegTransform, nextMjpegTransform, type MjpegTransformAction } from "../cameras/mjpeg-transform"

const maxCameraCount = 5

type CameraConfig = { modes: CameraMode[]; selectedMode: CameraMode | null }
type StreamPreferences = { selected: string[]; modes: Record<string, CameraMode>; transforms: Record<string, { rotation: number; flipX: boolean; flipY: boolean }> }
const streamPreferencesKey = "gazecore.mjpeg.preferences.v1"
const emptyStreamPreferences = (): StreamPreferences => ({ selected: [], modes: {}, transforms: {} })

export function MjpegStreamScreen({ onBack }: { onBack: () => void }) {
  const preferencesRef = useRef<StreamPreferences>(emptyStreamPreferences())
  const preferenceWritesRef = useRef<Promise<void>>(Promise.resolve())
  function savePreferences(update: (current: StreamPreferences) => StreamPreferences) {
    const next = update(preferencesRef.current)
    preferencesRef.current = next
    preferenceWritesRef.current = preferenceWritesRef.current.catch(() => undefined).then(() => AsyncStorage.setItem(streamPreferencesKey, JSON.stringify(next)))
  }
  const [sources, setSources] = useState<CameraSource[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [configs, setConfigs] = useState<Record<string, CameraConfig>>({})
  const [statuses, setStatuses] = useState<MjpegStreamStatus[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [modeSource, setModeSource] = useState<CameraSource | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [pausedInBackground, setPausedInBackground] = useState(false)
  const [recordings, setRecordings] = useState<MjpegRecordingState>({ activeSourceIds: [], videos: [] })
  const [recordingBusyId, setRecordingBusyId] = useState<string | null>(null)
  const [transformBusyId, setTransformBusyId] = useState<string | null>(null)

  async function refreshRecordings() {
    setRecordings(await cameraRuntime.listMjpegRecordings())
  }

  async function toggleRecording(sourceId: string) {
    setRecordingBusyId(sourceId)
    setError("")
    try {
      if (recordings.activeSourceIds.includes(sourceId)) await cameraRuntime.stopMjpegRecording(sourceId)
      else await cameraRuntime.startMjpegRecording(sourceId)
      await refreshRecordings()
    } catch (reason) {
      setError(errorMessage(reason, "Could not change camera recording."))
    } finally {
      setRecordingBusyId(null)
    }
  }

  async function shareRecording(uri: string, mimeType: string) {
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error("File sharing is not available on this device.")
      await Sharing.shareAsync(uri, { mimeType, dialogTitle: "Share camera recording" })
    } catch (reason) {
      setError(errorMessage(reason, "Could not share this recording."))
    }
  }

  const activeStatuses = statuses.filter((item) => item.status === "live")
  const isLive = activeStatuses.length > 0
  const uniqueSelectedIds = uniqueCameraIds(selectedIds)
  const selectedSources = uniqueSelectedIds
    .map((id) => sources.find((source) => source.id === id))
    .filter((source): source is CameraSource => source !== undefined)
  const visibleSources = useMemo(() => {
    const detached = statuses
      .filter((status) => !sources.some((source) => source.id === status.sourceId))
      .map((status): CameraSource => ({
        id: status.sourceId,
        kind: "uvc",
        label: status.label,
        facing: "external",
      }))
    return [...sources, ...detached]
  }, [sources, statuses])

  useEffect(() => {
    let active = true
    const restore = async () => {
      try {
        const [found, job, savedJson] = await Promise.all([
          cameraRuntime.discoverSources(),
          cameraRuntime.getCaptureJob(),
          AsyncStorage.getItem(streamPreferencesKey).catch(() => null),
        ])
        if (savedJson) {
          try {
            const saved = JSON.parse(savedJson) as Partial<StreamPreferences>
            preferencesRef.current = {
              selected: Array.isArray(saved.selected) ? saved.selected.filter((key): key is string => typeof key === "string") : [],
              modes: saved.modes && typeof saved.modes === "object" ? saved.modes : {},
              transforms: saved.transforms && typeof saved.transforms === "object" ? saved.transforms : {},
            }
          } catch { /* Ignore malformed saved preferences. */ }
        }
        if (!active) return
        const available = found.filter((source) => source.kind === "builtin" || source.kind === "uvc")
        setSources(available)
        try {
          const saved = await cameraRuntime.listMjpegRecordings()
          if (active) setRecordings(saved)
        } catch (reason) {
          if (active) setError(errorMessage(reason, "Could not load camera recordings."))
        }
        if (!active) return
        if (job.mode === "mjpeg") {
          setStatuses(job.streams)
          setSelectedIds(job.streams.map((item) => item.sourceId))
          setConfigs((current) => configsFromStatuses(job.streams, current))
        } else if (job.mode === "eye-tracking") {
          setError("Stop eye tracking before starting a camera stream.")
        } else {
          const restoredIds: string[] = []
          const restoredConfigs: Record<string, CameraConfig> = {}
          for (const key of preferencesRef.current.selected.slice(0, maxCameraCount)) {
            const source = matchSavedCamera(key, available)
            if (!source) continue
            try {
              if (source.kind === "uvc" && !await cameraRuntime.requestPermission(source.id)) continue
              const modes = orderCameraModes(await cameraRuntime.getCameraModes(source.id))
              const savedMode = preferencesRef.current.modes[key]
              const selectedMode = savedMode ? resolveCameraMode(savedMode, modes) ?? preferredCameraMode(modes) : preferredCameraMode(modes)
              if (!selectedMode) continue
              restoredIds.push(source.id)
              restoredConfigs[source.id] = { modes, selectedMode }
            } catch { /* Keep the saved choice for a future reconnect. */ }
          }
          if (active) { setSelectedIds(restoredIds); setConfigs(restoredConfigs) }
        }
      } catch (reason) {
        if (active) setError(errorMessage(reason, "Could not discover cameras."))
      } finally {
        if (active) setLoading(false)
      }
    }
    void restore()
    const unsubscribe = cameraRuntime.subscribe((event: CameraRuntimeEvent) => {
      if (event.type === "mjpeg-recording-error") {
        setError(event.message)
        void refreshRecordings().catch(() => undefined)
      }
      if (event.type === "capture-job") {
        void refreshRecordings().catch(() => undefined)
        if (event.state.mode === "mjpeg") {
          const streams = event.state.streams
          setStatuses(streams)
          setSelectedIds(streams.map((item) => item.sourceId))
          setConfigs((current) => configsFromStatuses(streams, current))
        } else if (event.state.mode === "idle") {
          setStatuses([])
        }
      }
      if (event.type === "capture-gap" && event.mode === "mjpeg") {
        setPausedInBackground(event.phase === "paused")
      }
      if (event.type === "error" && event.code === "SOURCE_LIST_CHANGED") {
        void cameraRuntime.discoverSources().then((found) => {
          setSources(found.filter((source) => source.kind === "builtin" || source.kind === "uvc"))
        }).catch(() => setError("Could not refresh the camera list."))
      }
      if (event.type === "error" && event.sourceId) {
        setError("A camera disconnected. Other live streams remain available.")
        setStatuses((current) => current.map((item) => item.sourceId === event.sourceId
          ? { ...item, status: "disconnected", error: event.message }
          : item))
      }
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const modesForPicker = useMemo(() => {
    if (!modeSource) return []
    return configs[modeSource.id]?.modes ?? []
  }, [configs, modeSource])

  async function toggleSource(source: CameraSource) {
    setError("")
    if (statuses.length) {
      setError("Stop the active stream before changing its camera selection.")
      return
    }
    if (selectedIds.includes(source.id)) {
      setSelectedIds((current) => current.filter((id) => id !== source.id))
      savePreferences((current) => ({ ...current, selected: current.selected.filter((key) => key !== savedCameraKey(source)) }))
      return
    }
    if (uniqueSelectedIds.length >= maxCameraCount) {
      setError(`Choose up to ${maxCameraCount} cameras.`)
      return
    }
    setBusy(true)
    try {
      if (source.kind === "uvc") {
        const granted = await cameraRuntime.requestPermission(source.id)
        if (!granted) throw new Error("Allow USB camera access to read its supported modes.")
      }
      const modes = await cameraRuntime.getCameraModes(source.id)
      const ordered = orderCameraModes(modes)
      if (!ordered.length) throw new Error(`${source.label} did not report a streamable mode.`)
      const key = savedCameraKey(source)
      const savedMode = preferencesRef.current.modes[key]
      const selectedMode = savedMode ? resolveCameraMode(savedMode, ordered) ?? preferredCameraMode(ordered) : preferredCameraMode(ordered)
      setConfigs((current) => ({ ...current, [source.id]: { modes: ordered, selectedMode } }))
      setSelectedIds((current) => appendCameraId(current, source.id))
      savePreferences((current) => ({ ...current, selected: [...current.selected.filter((item) => item !== key), key], modes: selectedMode ? { ...current.modes, [key]: selectedMode } : current.modes }))
    } catch (reason) {
      setError(errorMessage(reason, `Could not read modes for ${source.label}.`))
    } finally {
      setBusy(false)
    }
  }

  async function selectMode(sourceId: string, mode: CameraMode) {
    setModeSource(null)
    const previous = configs[sourceId]?.selectedMode
    const source = sources.find((item) => item.id === sourceId)
    const saveMode = () => { if (source) savePreferences((current) => ({ ...current, modes: { ...current.modes, [savedCameraKey(source)]: mode } })) }
    if (!statuses.length) {
      saveMode()
      setConfigs((current) => { const config = current[sourceId]; return config ? { ...current, [sourceId]: { ...config, selectedMode: mode } } : current })
      return
    }
    setBusy(true)
    setError("")
    try {
      const activeRecordings = await cameraRuntime.listMjpegRecordings()
      if (activeRecordings.activeSourceIds.length) throw new Error("Stop recording before changing a live camera mode.")
      const selections = selectedSources.map((source) => ({
        source: { ...source, modes: configs[source.id]?.modes },
        mode: source.id === sourceId ? mode : configs[source.id]?.selectedMode,
      }))
      if (selections.some((item) => !item.mode)) throw new Error("A selected camera no longer has a valid mode.")
      await cameraRuntime.stopMjpegBatch()
      let restarted = false
      try {
        const next = await cameraRuntime.startMjpegBatch(selections as MjpegStreamSelection[])
        restarted = true
        for (const status of next) {
          const saved = statuses.find((item) => item.sourceId === status.sourceId)?.transform
          if (status.status === "live" && saved) await cameraRuntime.setMjpegTransform(status.sourceId, saved.rotation, saved.flipX, saved.flipY)
        }
        setStatuses(next.map((item) => ({ ...item, transform: statuses.find((old) => old.sourceId === item.sourceId)?.transform })))
        if (next.some((item) => item.status !== "live")) setError("Some cameras could not restart with the selected mode. Check their settings.")
        if (next.some((item) => item.sourceId === sourceId && item.status === "live")) saveMode()
      } catch (reason) {
        if (previous && !restarted) {
          try {
            const original = selections.map((item) => ({ ...item, mode: item.source.id === sourceId ? previous : item.mode }))
            const restored = await cameraRuntime.startMjpegBatch(original as MjpegStreamSelection[])
            for (const status of restored) {
              const saved = statuses.find((item) => item.sourceId === status.sourceId)?.transform
              if (status.status === "live" && saved) await cameraRuntime.setMjpegTransform(status.sourceId, saved.rotation, saved.flipX, saved.flipY)
            }
            setStatuses(restored.map((item) => ({ ...item, transform: statuses.find((old) => old.sourceId === item.sourceId)?.transform })))
          } catch { /* Preserve the original failure below; the user can restart manually. */ }
        }
        throw reason
      }
    } catch (reason) {
      setError(errorMessage(reason, "Could not change the camera mode."))
    } finally { setBusy(false) }
  }

  async function changeTransform(status: MjpegStreamStatus, action: MjpegTransformAction) {
    const value = nextMjpegTransform(status.transform ?? defaultMjpegTransform, action)
    setTransformBusyId(status.sourceId)
    setError("")
    try {
      await cameraRuntime.setMjpegTransform(status.sourceId, value.rotation, value.flipX, value.flipY)
      const source = sources.find((item) => item.id === status.sourceId)
      if (source) savePreferences((current) => ({ ...current, transforms: { ...current.transforms, [savedCameraKey(source)]: value } }))
    } catch (reason) { setError(errorMessage(reason, "Could not update the camera orientation.")) }
    finally { setTransformBusyId(null) }
  }

  async function startBatch() {
    if (!selectedSources.length || !cameraRuntimeAvailable) return
    setBusy(true)
    setError("")
    try {
      const job = await cameraRuntime.getCaptureJob()
      if (job.mode !== "idle") {
        throw new Error(job.mode === "mjpeg"
          ? "A camera stream is already running. Stop it before starting another batch."
          : "Stop eye tracking before starting a camera stream.")
      }
      if (!await cameraRuntime.requestBackgroundPermission()) {
        throw new Error("Allow notifications so the stream can keep running in the background.")
      }
      const selections: MjpegStreamSelection[] = []
      for (const source of selectedSources) {
        if (!await cameraRuntime.requestPermission(source.id)) {
          throw new Error(`Allow camera access for ${source.label}.`)
        }
        const mode = configs[source.id]?.selectedMode
        if (!mode) throw new Error(`Choose a supported mode for ${source.label}.`)
        selections.push({ source: { ...source, modes: configs[source.id]?.modes }, mode })
      }
      const results = await cameraRuntime.startMjpegBatch(selections)
      for (const result of results) {
        const source = selectedSources.find((item) => item.id === result.sourceId)
        const transform = source && preferencesRef.current.transforms[savedCameraKey(source)]
        if (result.status === "live" && transform) await cameraRuntime.setMjpegTransform(result.sourceId, transform.rotation, transform.flipX, transform.flipY)
      }
      setStatuses(results.map((result) => {
        const source = selectedSources.find((item) => item.id === result.sourceId)
        const transform = source && preferencesRef.current.transforms[savedCameraKey(source)]
        return transform && result.status === "live" ? { ...result, transform } : result
      }))
      setPausedInBackground(false)
      const failed = results.filter((item) => item.status !== "live")
      if (failed.length) setError(`${failed.length} camera${failed.length === 1 ? "" : "s"} could not start. Available streams remain active.`)
    } catch (reason) {
      setError(errorMessage(reason, "Could not start the camera streams."))
    } finally {
      setBusy(false)
    }
  }

  async function stopBatch() {
    setBusy(true)
    setError("")
    try {
      await cameraRuntime.stopMjpegBatch()
      await refreshRecordings()
      const refreshed = await Promise.all(selectedSources.map(async (source) => {
        try { return [source.id, orderCameraModes(await cameraRuntime.getCameraModes(source.id))] as const }
        catch { return [source.id, [] as CameraMode[]] as const }
      }))
      setConfigs((current) => {
        const next = { ...current }
        for (const [id, modes] of refreshed) {
          if (!modes.length) continue
          const previous = current[id]?.selectedMode
          const selectedMode = previous ? resolveCameraMode(previous, modes) ?? preferredCameraMode(modes) : preferredCameraMode(modes)
          next[id] = { modes, selectedMode }
        }
        return next
      })
      setStatuses([])
      setSelectedIds((current) => current.filter((id) => sources.some((source) => source.id === id)))
      setPausedInBackground(false)
    } catch (reason) {
      setError(errorMessage(reason, "Could not stop the camera streams cleanly."))
    } finally {
      setBusy(false)
    }
  }

  async function copyUrl(status: MjpegStreamStatus) {
    if (!status.url) return
    try {
      await cameraRuntime.copyToClipboard(status.url)
      setCopiedId(status.sourceId)
      setTimeout(() => setCopiedId(null), 1600)
    } catch (reason) {
      setError(errorMessage(reason, "Could not copy the stream URL."))
    }
  }

  const statusById = new Map(statuses.map((status) => [status.sourceId, status]))

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to home" onPress={onBack} style={styles.backButton}>
            <Text style={styles.backGlyph}>‹</Text>
          </Pressable>
          <View style={styles.heading}>
            <Text style={styles.title}>MJPEG video URL</Text>
            <Text style={styles.subtitle}>CAMERAS · WI-FI</Text>
          </View>
          <View style={[styles.statusMark, isLive && styles.statusMarkLive]}>
            <View style={[styles.statusDot, isLive && styles.statusDotLive]} />
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.sectionHeading}>
            <View><Text style={styles.sectionTitle}>Cameras</Text><Text style={styles.sectionMeta}>{uniqueSelectedIds.length}/{maxCameraCount} selected</Text></View>
            {busy ? <ActivityIndicator color={colors.accent} /> : null}
          </View>

          {visibleSources.map((source) => {
            const selected = selectedIds.includes(source.id)
            const config = configs[source.id]
            const status = statusById.get(source.id)
            const isLive = status?.status === "live"
            return (
              <View key={source.id} style={[styles.cameraCard, selected && styles.cameraCardSelected]}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected, disabled: busy || statuses.length > 0 }}
                  onPress={() => void toggleSource(source)}
                  disabled={busy || statuses.length > 0}
                  style={styles.cameraHead}
                >
                  <View style={styles.cameraIcon}><CameraIcon size={19} /></View>
                  <View style={styles.cameraInfo}>
                    <Text numberOfLines={1} style={styles.cameraName}>{source.label}</Text>
                    <Text style={styles.cameraKind}>{source.kind === "uvc" ? "USB · UVC" : `${source.facing === "front" ? "FRONT" : source.facing === "back" ? "BACK" : "BUILT-IN"} CAMERA`}</Text>
                  </View>
                  {status ? <View style={[styles.livePill, status.status === "live" ? styles.livePillOn : styles.livePillOff]}><View style={[styles.liveDot, status.status === "live" && styles.liveDotOn]} /><Text style={styles.liveLabel}>{status.status === "live" ? "LIVE" : status.status.toUpperCase()}</Text></View> : (
                    <View style={[styles.checkbox, selected && styles.checkboxSelected]}>{selected ? <Text style={styles.checkGlyph}>✓</Text> : null}</View>
                  )}
                </Pressable>

                {selected && config ? (
                  <View style={styles.modeLine}>
                    <Text style={styles.modeText}>{modeLabel(isLive ? status?.actualMode ?? config.selectedMode : config.selectedMode)}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Change ${source.label} resolution and frame rate`} disabled={busy || recordingBusyId !== null} onPress={() => setModeSource(source)} style={styles.modeButton}>
                      <Text style={styles.modeButtonText}>CHANGE</Text>
                    </Pressable>
                  </View>
                ) : null}

                {isLive && status?.url ? <>
                  <MjpegPreview url={status.url} />
                  <View style={styles.transformBar}>
                    {([ ["horizontal", "↔", "Flip horizontally"], ["vertical", "↕", "Flip vertically"], ["counterclockwise", "↶", "Rotate counterclockwise"], ["clockwise", "↷", "Rotate clockwise"] ] as const).map(([action, glyph, label]) => <Pressable
                      key={action} accessibilityRole="button" accessibilityLabel={`${label}: ${source.label}`}
                      accessibilityState={{ disabled: busy || transformBusyId !== null }}
                      disabled={busy || transformBusyId !== null}
                      onPress={() => void changeTransform(status, action)} style={styles.transformButton}>
                      <Text style={[styles.transformGlyph, ((action === "horizontal" && status.transform?.flipX) || (action === "vertical" && status.transform?.flipY)) && styles.transformGlyphActive]}>{glyph}</Text>
                    </Pressable>)}
                  </View>
                </> : null}
                {isLive ? <Pressable accessibilityRole="button"
                  accessibilityLabel={`${recordings.activeSourceIds.includes(source.id) ? "Stop recording" : "Record"} ${source.label}`}
                  disabled={busy || recordingBusyId !== null}
                  onPress={() => void toggleRecording(source.id)}
                  style={[styles.recordButton, recordings.activeSourceIds.includes(source.id) && styles.recordButtonActive]}>
                  <Text style={styles.recordText}>{recordingBusyId === source.id ? "Please wait" : recordings.activeSourceIds.includes(source.id) ? "■  STOP RECORDING" : "●  RECORD"}</Text>
                </Pressable> : null}
                {status?.url ? (
                  <View style={styles.urlBlock}>
                    <View style={styles.urlHeader}>
                      <Text style={styles.urlLabel}>STREAM URL</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Copy ${source.label} stream URL`} onPress={() => void copyUrl(status)} style={styles.copyButton}>
                        <Text style={styles.copyIcon}>{copiedId === source.id ? "✓" : "⧉"}</Text>
                      </Pressable>
                    </View>
                    <Text selectable style={styles.urlText}>{status.url}</Text>
                  </View>
                ) : null}
                {status?.error ? <Text style={styles.sourceError}>{status.error}</Text> : null}
              </View>
            )
          })}

          {recordings.videos.length ? <View style={styles.recordingsCard}>
            <Text style={styles.sectionTitle}>Recordings</Text>
            {recordings.videos.map((video) => <Pressable key={video.uri} accessibilityRole="button" onPress={() => void shareRecording(video.uri, video.mimeType)} style={styles.recordingRow}>
              <Text style={styles.recordingName} numberOfLines={1}>{sources.find((source) => source.id === video.sourceId)?.label ?? video.sourceId}</Text>
              <Text style={styles.recordingMeta}>{(video.sizeBytes / 1048576).toFixed(1)} MB · SHARE</Text>
            </Pressable>)}
          </View> : null}
          {!sources.length && !loading ? <View style={styles.emptyState}><CameraIcon size={24} /><Text style={styles.emptyTitle}>No cameras found</Text><Text style={styles.emptyDetail}>Connect a USB camera or check camera permissions.</Text></View> : null}
          {loading ? <ActivityIndicator style={styles.loading} color={colors.accent} /> : null}
          {pausedInBackground ? <Text style={styles.pauseNotice}>Capture paused in the background. It resumes when you return.</Text> : null}
          {error ? <View style={styles.errorCard}><Text style={styles.errorText}>{error}</Text></View> : null}
          {!cameraRuntimeAvailable ? <Text style={styles.buildNotice}>Install the GazeCore Scene development build to use native cameras.</Text> : null}
        </ScrollView>

        <View style={styles.bottomBar}>
          <Pressable
            accessibilityRole="button"
            onPress={() => statuses.length ? void stopBatch() : void startBatch()}
            disabled={busy || recordingBusyId !== null || loading || (!statuses.length && !uniqueSelectedIds.length) || !cameraRuntimeAvailable}
            style={({ pressed }) => [styles.primaryButton, statuses.length > 0 && styles.stopButton, (busy || recordingBusyId !== null || loading || (!statuses.length && !uniqueSelectedIds.length) || !cameraRuntimeAvailable) && styles.disabledButton, pressed && styles.buttonPressed]}
          >
            {busy ? <ActivityIndicator color={colors.background} /> : <View style={[styles.buttonIcon, statuses.length > 0 && styles.stopIcon]} />}
            <Text style={styles.primaryText}>{busy ? "Please wait" : statuses.length ? `Stop ${activeStatuses.length || "camera"} stream${activeStatuses.length === 1 ? "" : "s"}` : `Start ${uniqueSelectedIds.length || "camera"} stream${uniqueSelectedIds.length === 1 ? "" : "s"}`}</Text>
            {!busy ? <Text style={styles.buttonArrow}>{statuses.length ? "×" : "↗"}</Text> : null}
          </Pressable>
        </View>
      </View>

      <Modal visible={modeSource !== null} transparent animationType="fade" onRequestClose={() => setModeSource(null)}>
        <Pressable style={styles.modalScrim} onPress={() => setModeSource(null)}>
          <Pressable style={styles.modeSheet} onPress={(event) => event.stopPropagation()}>
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1, paddingRight: 8 }}><Text style={styles.sheetTitle}>Stream mode</Text><Text style={styles.sheetSubtitle} numberOfLines={2}>{modeSource?.label}{statuses.length ? " · restarts streams" : ""}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close mode selector" onPress={() => setModeSource(null)} style={styles.closeButton}><Text style={styles.closeGlyph}>×</Text></Pressable>
            </View>
            <ScrollView style={styles.modeList} showsVerticalScrollIndicator={false}>
              {modeSource && modesForPicker.length ? <CameraModeSelector
                key={modeSource.id}
                modes={modesForPicker}
                selected={configs[modeSource.id]?.selectedMode}
                onApply={(mode) => void selectMode(modeSource.id, mode)}
              /> : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  )
}

function modeLabel(mode: CameraMode | null | undefined) {
  if (!mode) return "Select mode"
  const formatLabel = modeFormatLabel(mode)
  return `${mode.width} × ${mode.height} · ${Number(mode.fps.toFixed(3))} FPS${formatLabel ? ` · ${formatLabel}` : ""}`
}

function modeFormatLabel(mode: CameraMode): string | null {
  if (mode.format === "camera-jpeg") return "JPEG direct"
  if (mode.format === "camera-yuv") return "YUV → JPEG"
  if (mode.format === "mjpeg") return "MJPEG"
  if (mode.format === "yuyv") return "YUYV → JPEG"
  return null
}

function configsFromStatuses(streams: MjpegStreamStatus[], current: Record<string, CameraConfig>): Record<string, CameraConfig> {
  const next = { ...current }
  for (const stream of streams) {
    const selectedMode = stream.actualMode ?? stream.requestedMode ?? null
    const existing = current[stream.sourceId]?.modes ?? []
    const cached = existing.length ? existing : stream.availableModes ?? []
    next[stream.sourceId] = { modes: cached.length ? cached : selectedMode ? [selectedMode] : [], selectedMode }
  }
  return next
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  page: { flex: 1, paddingHorizontal: 18 },
  header: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: 11 },
  backButton: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  backGlyph: { color: colors.text, fontSize: 28, lineHeight: 30, marginTop: -2 },
  heading: { flex: 1, gap: 3 },
  title: { color: colors.text, fontSize: 17, fontWeight: "600", letterSpacing: -0.25 },
  subtitle: { color: colors.muted, fontSize: 9, fontWeight: "700", letterSpacing: 1.4 },
  statusMark: { width: 30, height: 30, borderRadius: 10, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  statusMarkLive: { backgroundColor: "#17352C" },
  statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.muted },
  statusDotLive: { backgroundColor: colors.accent },
  content: { paddingTop: 10, paddingBottom: 16, gap: 10 },
  sectionHeading: { minHeight: 44, flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 1 },
  sectionTitle: { color: colors.text, fontSize: 18, fontWeight: "600", letterSpacing: -0.3 },
  sectionMeta: { marginTop: 3, color: colors.muted, fontSize: 10, fontWeight: "600", letterSpacing: 0.3 },
  cameraCard: { padding: 11, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 9 },
  cameraCardSelected: { borderColor: "#315B4B", backgroundColor: "#141B17" },
  cameraHead: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 10 },
  cameraIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: "#1B2924", alignItems: "center", justifyContent: "center" },
  cameraInfo: { flex: 1, gap: 3 },
  cameraName: { color: colors.text, fontSize: 12, fontWeight: "600" },
  cameraKind: { color: colors.muted, fontSize: 8, fontWeight: "700", letterSpacing: 0.8 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.4, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
  checkboxSelected: { borderColor: colors.accent, backgroundColor: colors.accent },
  checkGlyph: { color: colors.background, fontSize: 13, fontWeight: "800", marginTop: -1 },
  livePill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 5 },
  livePillOn: { backgroundColor: "#1B3027" },
  livePillOff: { backgroundColor: "#29211D" },
  liveDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.warning },
  liveDotOn: { backgroundColor: colors.accent },
  liveLabel: { color: colors.accent, fontSize: 8, fontWeight: "800", letterSpacing: 0.6 },
  modeLine: { minHeight: 34, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: 46 },
  modeText: { color: colors.accent, fontSize: 10, fontWeight: "600", fontVariant: ["tabular-nums"] },
  modeButton: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  modeButtonText: { color: colors.text, fontSize: 9, fontWeight: "700", letterSpacing: 0.6 },
  modeLocked: { color: colors.muted, fontSize: 8, fontWeight: "700", letterSpacing: 0.5 },
  recordButton: { alignSelf: "flex-start", marginLeft: 46, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  recordButtonActive: { borderColor: colors.danger, backgroundColor: "#371F1F" },
  recordText: { color: colors.danger, fontSize: 10, fontWeight: "700" },
  recordingsCard: { padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 },
  recordingRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  recordingName: { flex: 1, color: colors.text, fontSize: 12 },
  recordingMeta: { color: colors.accent, fontSize: 10, fontWeight: "700" },
  urlBlock: { gap: 7, padding: 9, borderRadius: 10, backgroundColor: colors.background },
  urlHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  urlLabel: { color: colors.muted, fontSize: 8, fontWeight: "700", letterSpacing: 0.8 },
  copyButton: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7, backgroundColor: "#1B2924" },
  copyIcon: { color: colors.accent, fontSize: 18, lineHeight: 21, fontWeight: "600" },
  transformBar: { flexDirection: "row", justifyContent: "flex-end", gap: 7, marginHorizontal: 3 },
  transformButton: { width: 38, height: 38, borderRadius: 10, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  transformGlyph: { color: colors.text, fontSize: 23, lineHeight: 27 },
  transformGlyphActive: { color: colors.accent },
  urlText: { color: colors.accent, fontSize: 10, lineHeight: 14, fontFamily: "monospace" },
  sourceError: { color: colors.danger, fontSize: 10, lineHeight: 14, paddingHorizontal: 3 },
  emptyState: { minHeight: 170, alignItems: "center", justifyContent: "center", gap: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.surface },
  emptyTitle: { color: colors.text, fontSize: 14, fontWeight: "600" },
  emptyDetail: { color: colors.muted, fontSize: 11 },
  loading: { marginVertical: 28 },
  pauseNotice: { color: colors.warning, fontSize: 10, lineHeight: 15, textAlign: "center", paddingVertical: 6 },
  errorCard: { padding: 11, borderRadius: 10, backgroundColor: "#251817", borderWidth: 1, borderColor: "#58302E" },
  errorText: { color: colors.danger, fontSize: 11, lineHeight: 16 },
  buildNotice: { color: colors.warning, fontSize: 11, textAlign: "center" },
  bottomBar: { paddingTop: 9, paddingBottom: 10 },
  primaryButton: { height: 54, borderRadius: 15, backgroundColor: colors.accent, flexDirection: "row", alignItems: "center", paddingHorizontal: 17 },
  stopButton: { backgroundColor: "#371F1F" },
  disabledButton: { opacity: 0.38 },
  buttonPressed: { transform: [{ scale: 0.99 }] },
  buttonIcon: { width: 13, height: 13, borderRadius: 7, backgroundColor: colors.background, marginRight: 10 },
  stopIcon: { width: 12, height: 12, borderRadius: 3, backgroundColor: colors.danger },
  primaryText: { flex: 1, color: colors.background, fontSize: 14, fontWeight: "700", letterSpacing: 0.1 },
  buttonArrow: { color: colors.background, fontSize: 20, fontWeight: "500" },
  modalScrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.62)", padding: 12 },
  modeSheet: { maxHeight: "72%", padding: 14, borderRadius: 18, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  sheetHeader: { minHeight: 45, flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 },
  sheetTitle: { color: colors.text, fontSize: 16, fontWeight: "600" },
  sheetSubtitle: { marginTop: 3, color: colors.muted, fontSize: 10 },
  closeButton: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  closeGlyph: { color: colors.muted, fontSize: 23, lineHeight: 24, marginTop: -2 },
  modeList: { flexGrow: 0 },
  modeOption: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: colors.border, paddingHorizontal: 5 },
  modeOptionText: { flex: 1, color: colors.text, fontSize: 12, fontWeight: "500" },
  modeOptionRate: { color: colors.muted, fontSize: 11, fontVariant: ["tabular-nums"] },
  modeCheck: { width: 20, color: colors.accent, fontSize: 15, textAlign: "right" },
})
