import { useEffect, useMemo, useState } from "react"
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
import { cameraRuntime, cameraRuntimeAvailable } from "../../modules/camera-runtime/src"
import type {
  CameraMode,
  CameraRuntimeEvent,
  CameraSource,
  CaptureJobState,
  MjpegStreamSelection,
  MjpegStreamStatus,
} from "../cameras/types"
import { orderCameraModes, preferredCameraMode } from "../cameras/modes"
import { appendCameraId, uniqueCameraIds } from "../cameras/selection"
import { colors } from "../theme/tokens"
import { CameraIcon } from "./HomeScreen"

const maxCameraCount = 5

type CameraConfig = { modes: CameraMode[]; selectedMode: CameraMode | null }

export function MjpegStreamScreen({ onBack }: { onBack: () => void }) {
  const [sources, setSources] = useState<CameraSource[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [configs, setConfigs] = useState<Record<string, CameraConfig>>({})
  const [statuses, setStatuses] = useState<MjpegStreamStatus[]>([])
  const [clients, setClients] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [modeSource, setModeSource] = useState<CameraSource | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [pausedInBackground, setPausedInBackground] = useState(false)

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
        const [found, job] = await Promise.all([
          cameraRuntime.discoverSources(),
          cameraRuntime.getCaptureJob(),
        ])
        if (!active) return
        const available = found.filter((source) => source.kind === "builtin" || source.kind === "uvc")
        setSources(available)
        if (job.mode === "mjpeg") {
          setStatuses(job.streams)
          setSelectedIds(job.streams.map((item) => item.sourceId))
          setConfigs(await configsFromStatuses(job.streams))
        } else if (job.mode === "eye-tracking") {
          setError("Stop eye tracking before starting a camera stream.")
        }
      } catch (reason) {
        if (active) setError(errorMessage(reason, "Could not discover cameras."))
      } finally {
        if (active) setLoading(false)
      }
    }
    void restore()
    const unsubscribe = cameraRuntime.subscribe((event: CameraRuntimeEvent) => {
      if (event.type === "mjpeg-clients") setClients(event.count)
      if (event.type === "capture-job") {
        if (event.state.mode === "mjpeg") {
          setStatuses(event.state.streams)
          setSelectedIds(event.state.streams.map((item) => item.sourceId))
          void configsFromStatuses(event.state.streams).then(setConfigs)
        } else if (event.state.mode === "idle") {
          setStatuses([])
          setClients(0)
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
      setConfigs((current) => ({
        ...current,
        [source.id]: { modes: ordered, selectedMode: preferredCameraMode(ordered) },
      }))
      setSelectedIds((current) => appendCameraId(current, source.id))
    } catch (reason) {
      setError(errorMessage(reason, `Could not read modes for ${source.label}.`))
    } finally {
      setBusy(false)
    }
  }

  function selectMode(sourceId: string, mode: CameraMode) {
    setConfigs((current) => {
      const config = current[sourceId]
      if (!config) return current
      return { ...current, [sourceId]: { ...config, selectedMode: mode } }
    })
    setModeSource(null)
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
        selections.push({ source, mode })
      }
      const results = await cameraRuntime.startMjpegBatch(selections)
      setStatuses(results)
      setClients(0)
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
      setStatuses([])
      setSelectedIds((current) => current.filter((id) => sources.some((source) => source.id === id)))
      setClients(0)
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
                    {isLive ? <Text style={styles.modeLocked}>STOP TO CHANGE</Text> : (
                      <Pressable accessibilityRole="button" accessibilityLabel={`Change ${source.label} resolution and frame rate`} onPress={() => setModeSource(source)} style={styles.modeButton}>
                        <Text style={styles.modeButtonText}>CHANGE</Text>
                      </Pressable>
                    )}
                  </View>
                ) : null}

                {status?.url ? (
                  <View style={styles.urlBlock}>
                    <View style={styles.urlHeader}>
                      <Text style={styles.urlLabel}>{clients ? `${clients} VIEWER${clients === 1 ? "" : "S"}` : "STREAM URL"}</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Copy ${source.label} stream URL`} onPress={() => void copyUrl(status)} style={styles.copyButton}>
                        <Text style={styles.copyText}>{copiedId === source.id ? "COPIED" : "COPY"}</Text>
                      </Pressable>
                    </View>
                    <Text selectable style={styles.urlText}>{status.url}</Text>
                  </View>
                ) : null}
                {status?.error ? <Text style={styles.sourceError}>{status.error}</Text> : null}
              </View>
            )
          })}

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
            disabled={busy || loading || (!statuses.length && !uniqueSelectedIds.length) || !cameraRuntimeAvailable}
            style={({ pressed }) => [styles.primaryButton, statuses.length > 0 && styles.stopButton, (busy || loading || (!statuses.length && !uniqueSelectedIds.length) || !cameraRuntimeAvailable) && styles.disabledButton, pressed && styles.buttonPressed]}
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
              <View><Text style={styles.sheetTitle}>Stream mode</Text><Text style={styles.sheetSubtitle}>{modeSource?.label}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close mode selector" onPress={() => setModeSource(null)} style={styles.closeButton}><Text style={styles.closeGlyph}>×</Text></Pressable>
            </View>
            <ScrollView style={styles.modeList} showsVerticalScrollIndicator={false}>
              {modesForPicker.map((mode) => {
                const selected = configs[modeSource?.id ?? ""]?.selectedMode
                return (
                  <Pressable key={`${mode.width}x${mode.height}-${mode.fps}-${mode.format ?? ""}`} accessibilityRole="button" accessibilityState={{ selected: selected?.width === mode.width && selected.height === mode.height && selected.fps === mode.fps && selected.format === mode.format }} onPress={() => modeSource && selectMode(modeSource.id, mode)} style={styles.modeOption}>
                    <Text style={styles.modeOptionText}>{mode.width} × {mode.height}</Text>
                    <Text style={styles.modeOptionRate}>{mode.fps} FPS{modeFormatLabel(mode) ? ` · ${modeFormatLabel(mode)}` : ""}</Text>
                    {selected?.width === mode.width && selected.height === mode.height && selected.fps === mode.fps && selected.format === mode.format ? <Text style={styles.modeCheck}>✓</Text> : null}
                  </Pressable>
                )
              })}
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
  return `${mode.width} × ${mode.height} · ${mode.fps} FPS${formatLabel ? ` · ${formatLabel}` : ""}`
}

function modeFormatLabel(mode: CameraMode): string | null {
  if (mode.format === "camera-jpeg") return "JPEG direct"
  if (mode.format === "camera-yuv") return "YUV → JPEG"
  if (mode.format === "mjpeg") return "MJPEG"
  if (mode.format === "yuyv") return "YUYV → JPEG"
  return null
}

async function configsFromStatuses(streams: MjpegStreamStatus[]): Promise<Record<string, CameraConfig>> {
  const entries = await Promise.all(streams.map(async (stream) => {
    const currentMode = stream.actualMode ?? stream.requestedMode ?? null
    try {
      const modes = orderCameraModes(await cameraRuntime.getCameraModes(stream.sourceId))
      const selectedMode = currentMode
        ? modes.find((mode) => mode.width === currentMode.width && mode.height === currentMode.height && mode.fps === currentMode.fps && (!currentMode.format || mode.format === currentMode.format || (currentMode.format === "camera" && mode.format === "camera-yuv"))) ?? currentMode
        : preferredCameraMode(modes)
      return [stream.sourceId, { modes: modes.length ? modes : currentMode ? [currentMode] : [], selectedMode }] as const
    } catch {
      return [stream.sourceId, { modes: currentMode ? [currentMode] : [], selectedMode: currentMode }] as const
    }
  }))
  return Object.fromEntries(entries)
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
  urlBlock: { gap: 7, padding: 9, borderRadius: 10, backgroundColor: colors.background },
  urlHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  urlLabel: { color: colors.muted, fontSize: 8, fontWeight: "700", letterSpacing: 0.8 },
  copyButton: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7, backgroundColor: "#1B2924" },
  copyText: { color: colors.accent, fontSize: 8, fontWeight: "800", letterSpacing: 0.5 },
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
