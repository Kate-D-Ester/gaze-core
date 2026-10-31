import { useEffect, useMemo, useState, type ReactNode } from "react"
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
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake"
import { CameraPreview, cameraRuntime, cameraRuntimeAvailable } from "../../modules/camera-runtime/src"
import type { CameraMode, CameraRuntimeEvent, CameraSource, MjpegStreamInfo } from "../cameras/types"
import { colors } from "../theme/tokens"
import { CameraIcon } from "./HomeScreen"

const keepAwakeTag = "gazecore-mjpeg-stream"

export function MjpegStreamScreen({ onBack }: { onBack: () => void }) {
  const [sources, setSources] = useState<CameraSource[]>([])
  const [selectedSource, setSelectedSource] = useState<CameraSource | null>(null)
  const [modes, setModes] = useState<CameraMode[]>([])
  const [selectedMode, setSelectedMode] = useState<CameraMode | null>(null)
  const [stream, setStream] = useState<MjpegStreamInfo | null>(null)
  const [clients, setClients] = useState(0)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [modePicker, setModePicker] = useState<"resolution" | "fps" | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const [actualMode, setActualMode] = useState<CameraMode | null>(null)

  useEffect(() => {
    let active = true
    void cameraRuntime.discoverSources().then((found) => {
      if (!active) return
      const available = found.filter((source) => source.kind === "builtin" || source.kind === "uvc")
      const preferred = available.find((source) => source.facing === "back") ?? available[0] ?? null
      setSources(available)
      setSelectedSource(preferred)
      setLoading(false)
      if (preferred?.kind === "builtin") void loadModes(preferred, false, () => active)
    }).catch((reason) => {
      if (!active) return
      setError(errorMessage(reason, "Could not discover cameras."))
      setLoading(false)
    })
    const unsubscribe = cameraRuntime.subscribe((event: CameraRuntimeEvent) => {
      if (event.type === "mjpeg-clients") setClients(event.count)
      if (event.type === "error" && event.code === "SOURCE_LIST_CHANGED") {
        void cameraRuntime.discoverSources().then((found) => {
          setSources(found.filter((source) => source.kind === "builtin" || source.kind === "uvc"))
        }).catch(() => setError("Could not refresh the camera list."))
        return
      }
      if (event.type === "source-state" && event.role === "scene" && event.status === "live" && event.width && event.height) {
        setActualMode({ width: event.width, height: event.height, fps: event.fps ?? selectedMode?.fps ?? 0 })
      }
      if (event.type === "error" && event.role === "scene") setError(event.message)
    })
    return () => {
      active = false
      unsubscribe()
      void cameraRuntime.close()
    }
  }, [])

  useEffect(() => {
    if (!stream) return
    void activateKeepAwakeAsync(keepAwakeTag).catch(() => undefined)
    return () => { void deactivateKeepAwake(keepAwakeTag) }
  }, [Boolean(stream)])

  const resolutionOptions = useMemo(() => {
    const unique = new Map<string, CameraMode>()
    modes.forEach((mode) => unique.set(`${mode.width}x${mode.height}`, mode))
    return Array.from(unique.values()).sort((left, right) => right.width * right.height - left.width * left.height)
  }, [modes])

  const fpsOptions = useMemo(() => {
    if (!selectedMode) return []
    const rates = new Set<number>()
    modes.filter((mode) => mode.width === selectedMode.width && mode.height === selectedMode.height)
      .forEach((mode) => rates.add(mode.fps))
    return Array.from(rates).sort((left, right) => right - left)
  }, [modes, selectedMode])

  async function loadModes(source: CameraSource, requestUsbPermission: boolean, isActive: () => boolean = () => true) {
    setModes([])
    setSelectedMode(null)
    setError("")
    setBusy(true)
    try {
      if (requestUsbPermission || source.kind === "uvc") {
        const granted = await cameraRuntime.requestPermission(source.id)
        if (!granted) throw new Error("Allow USB camera access to read its supported modes.")
      }
      const supported = await cameraRuntime.getCameraModes(source.id)
      if (!isActive()) return
      const ordered = supported.slice().sort((left, right) => right.fps - left.fps || right.width * right.height - left.width * left.height)
      setModes(ordered)
      setSelectedMode(ordered[0] ?? null)
      if (!ordered.length) setError("This camera did not report a streamable mode.")
    } catch (reason) {
      if (isActive()) setError(errorMessage(reason, "Could not read camera modes."))
    } finally {
      if (isActive()) setBusy(false)
    }
  }

  async function chooseSource(source: CameraSource) {
    setSourcePickerOpen(false)
    setSelectedSource(source)
    setActualMode(null)
    await loadModes(source, source.kind === "uvc")
  }

  async function startStream() {
    if (!selectedSource || !selectedMode || !cameraRuntimeAvailable) return
    setBusy(true)
    setError("")
    try {
      const granted = await cameraRuntime.requestPermission(selectedSource.id)
      if (!granted) throw new Error("Camera permission is required to start streaming.")
      await cameraRuntime.close()
      await cameraRuntime.openSource("scene", {
        ...selectedSource,
        selectedMode,
        streaming: true,
      } as CameraSource & { streaming: boolean })
      const started = await cameraRuntime.startMjpegServer()
      setStream(started)
      setActualMode(selectedMode)
      setClients(0)
    } catch (reason) {
      await cameraRuntime.close()
      setError(errorMessage(reason, "Could not start the camera stream."))
    } finally {
      setBusy(false)
    }
  }

  async function stopStream() {
    setBusy(true)
    try {
      await cameraRuntime.stopMjpegServer()
      await cameraRuntime.close()
    } catch (reason) {
      setError(errorMessage(reason, "Could not stop the stream cleanly."))
    } finally {
      setStream(null)
      setClients(0)
      setActualMode(null)
      setBusy(false)
    }
  }

  async function copyUrl() {
    if (!stream) return
    try {
      await cameraRuntime.copyToClipboard(stream.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch (reason) {
      setError(errorMessage(reason, "Could not copy the stream URL."))
    }
  }

  function chooseResolution(mode: CameraMode) {
    const atResolution = modes.filter((item) => item.width === mode.width && item.height === mode.height)
    setSelectedMode(atResolution.slice().sort((left, right) => right.fps - left.fps)[0] ?? mode)
    setModePicker(null)
  }

  function chooseFrameRate(fps: number) {
    if (!selectedMode) return
    const mode = modes.find((item) => item.width === selectedMode.width && item.height === selectedMode.height && item.fps === fps)
    if (mode) setSelectedMode(mode)
    setModePicker(null)
  }

  const modeLabel = (mode: CameraMode | null) => mode ? `${mode.width} × ${mode.height}` : "—"
  const isLive = stream !== null
  const displayedMode = actualMode ?? selectedMode

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.page}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back to home" onPress={onBack} style={styles.backButton}>
            <Text style={styles.backGlyph}>‹</Text>
          </Pressable>
          <View style={styles.heading}>
            <Text style={styles.title}>MJPEG creator</Text>
            <Text style={styles.subtitle}>CAMERA → WI-FI</Text>
          </View>
          <View style={[styles.statusMark, isLive && styles.statusMarkLive]}><View style={[styles.statusDot, isLive && styles.statusDotLive]} /></View>
        </View>

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.preview}>
            <CameraPreview role="scene" mirror={false} style={StyleSheet.absoluteFill} />
            {!isLive ? (
              <View pointerEvents="none" style={styles.previewPlaceholder}>
                <View style={styles.previewIcon}><CameraIcon size={27} /></View>
                <Text style={styles.previewHint}>{loading ? "Finding cameras" : selectedSource?.label ?? "Choose a camera"}</Text>
              </View>
            ) : null}
            <View style={styles.previewTop}>
              <View style={[styles.liveBadge, isLive && styles.liveBadgeOn]}>
                <View style={[styles.badgeDot, isLive && styles.badgeDotOn]} />
                <Text style={[styles.badgeText, isLive && styles.badgeTextOn]}>{isLive ? "LIVE" : "PREVIEW"}</Text>
              </View>
              {displayedMode ? <Text style={styles.previewMode}>{displayedMode.width}×{displayedMode.height} · {displayedMode.fps} FPS</Text> : null}
            </View>
            {busy ? <View style={styles.busyOverlay}><ActivityIndicator color={colors.accent} /></View> : null}
          </View>

          <View style={styles.cameraRow}>
            <View style={styles.rowIcon}><CameraIcon size={20} /></View>
            <View style={styles.rowCopy}>
              <Text style={styles.rowLabel}>CAMERA</Text>
              <Text style={styles.rowValue} numberOfLines={1}>{selectedSource?.label ?? (loading ? "Scanning" : "No camera found")}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Select camera" onPress={() => setSourcePickerOpen(true)} disabled={busy || isLive} style={styles.selectButton}>
              <Text style={styles.selectGlyph}>⌄</Text>
            </Pressable>
          </View>

          <View style={styles.qualityCard}>
            <View style={styles.qualityHeader}><Text style={styles.rowLabel}>STREAM QUALITY</Text><Text style={styles.qualityMeta}>{modes.length} MODES</Text></View>
            <View style={styles.qualityRow}>
              <View style={styles.qualityLabel}><Text style={styles.qualityName}>Resolution</Text><Text style={styles.qualityValue}>{modeLabel(selectedMode)}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Choose resolution" onPress={() => setModePicker("resolution")} disabled={busy || isLive || !resolutionOptions.length} style={styles.qualitySelect}>
                <Text style={styles.selectGlyph}>⌄</Text>
              </Pressable>
            </View>
            <View style={styles.separator} />
            <View style={styles.qualityRow}>
              <View style={styles.qualityLabel}><Text style={styles.qualityName}>Frame rate</Text><Text style={styles.qualityValue}>{selectedMode ? `${selectedMode.fps} FPS` : "—"}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Choose frame rate" onPress={() => setModePicker("fps")} disabled={busy || isLive || !fpsOptions.length} style={styles.qualitySelect}>
                <Text style={styles.selectGlyph}>⌄</Text>
              </Pressable>
            </View>
          </View>

          {stream ? (
            <View style={styles.urlCard}>
              <View style={styles.urlTop}>
                <View><Text style={styles.rowLabel}>MJPEG STREAM URL</Text><Text style={styles.urlHint}>{clients ? `${clients} ${clients === 1 ? "viewer" : "viewers"} connected` : "Ready on this Wi-Fi network"}</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel="Copy MJPEG stream URL" onPress={() => void copyUrl()} style={styles.copyButton}>
                  <Text style={styles.copyGlyph}>{copied ? "✓" : "▢"}</Text>
                </Pressable>
              </View>
              <Text selectable numberOfLines={2} ellipsizeMode="middle" style={styles.urlText}>{stream.url}</Text>
            </View>
          ) : null}

          {error ? <View style={styles.errorCard}><Text style={styles.errorText}>{error}</Text></View> : null}
          {!cameraRuntimeAvailable ? <Text style={styles.buildNotice}>Install the GazeCore Scene development build to use native cameras.</Text> : null}
        </ScrollView>

        <View style={styles.bottomBar}>
          <Pressable
            accessibilityRole="button"
            onPress={() => isLive ? void stopStream() : void startStream()}
            disabled={busy || loading || !selectedSource || !selectedMode || !cameraRuntimeAvailable}
            style={({ pressed }) => [styles.primaryButton, isLive && styles.stopButton, (busy || loading || !selectedSource || !selectedMode || !cameraRuntimeAvailable) && styles.disabledButton, pressed && styles.buttonPressed]}
          >
            {busy ? <ActivityIndicator color={colors.background} /> : <View style={[styles.buttonIcon, isLive && styles.stopIcon]} />}
            <Text style={styles.primaryText}>{busy ? "Please wait" : isLive ? "Stop stream" : "Start stream"}</Text>
            {!busy ? <Text style={styles.buttonArrow}>{isLive ? "×" : "↗"}</Text> : null}
          </Pressable>
        </View>
      </View>

      <PickerModal
        visible={sourcePickerOpen}
        title="Choose camera"
        onClose={() => setSourcePickerOpen(false)}
      >
        {sources.map((source) => (
          <PickerItem
            key={source.id}
            title={source.label}
            detail={source.kind === "uvc" ? "USB · UVC" : source.facing === "front" ? "FRONT CAMERA" : "BACK CAMERA"}
            selected={selectedSource?.id === source.id}
            onPress={() => void chooseSource(source)}
          />
        ))}
        {!sources.length ? <Text style={styles.emptyPicker}>{loading ? "Scanning for cameras…" : "Connect a camera and refresh the list."}</Text> : null}
      </PickerModal>

      <PickerModal
        visible={modePicker !== null}
        title={modePicker === "resolution" ? "Resolution" : "Frame rate"}
        onClose={() => setModePicker(null)}
      >
        {modePicker === "resolution" ? resolutionOptions.map((mode) => (
          <PickerItem
            key={`${mode.width}x${mode.height}`}
            title={`${mode.width} × ${mode.height}`}
            detail={`${modes.filter((item) => item.width === mode.width && item.height === mode.height).length} supported frame rates`}
            selected={selectedMode?.width === mode.width && selectedMode?.height === mode.height}
            onPress={() => chooseResolution(mode)}
          />
        )) : null}
        {modePicker === "fps" ? fpsOptions.map((fps) => (
          <PickerItem key={fps} title={`${fps} FPS`} detail="Camera supported" selected={selectedMode?.fps === fps} onPress={() => chooseFrameRate(fps)} />
        )) : null}
      </PickerModal>
    </SafeAreaView>
  )
}

function PickerModal({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.modalScrim} onPress={onClose}>
        <Pressable style={styles.pickerSheet} onPress={(event) => event.stopPropagation()}>
          <View style={styles.pickerHeader}><Text style={styles.pickerTitle}>{title}</Text><Pressable accessibilityRole="button" accessibilityLabel="Close selector" onPress={onClose} style={styles.pickerClose}><Text style={styles.closeGlyph}>×</Text></Pressable></View>
          <ScrollView style={styles.pickerList} showsVerticalScrollIndicator={false}>{children}</ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

function PickerItem({ title, detail, selected, onPress }: { title: string; detail: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.pickerItem, selected && styles.pickerItemSelected]}>
      <View style={styles.pickerCopy}><Text style={styles.pickerItemTitle}>{title}</Text><Text style={styles.pickerItemDetail}>{detail}</Text></View>
      <View style={[styles.radio, selected && styles.radioSelected]}>{selected ? <View style={styles.radioDot} /> : null}</View>
    </Pressable>
  )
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
  content: { paddingTop: 10, paddingBottom: 16, gap: 12 },
  preview: { width: "100%", aspectRatio: 1.45, minHeight: 194, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.preview, overflow: "hidden" },
  previewPlaceholder: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: "rgba(10,11,10,0.88)" },
  previewIcon: { width: 56, height: 56, borderRadius: 17, backgroundColor: "#1B2924", alignItems: "center", justifyContent: "center" },
  previewHint: { color: colors.muted, fontSize: 12, maxWidth: "80%", textAlign: "center" },
  previewTop: { position: "absolute", left: 11, right: 11, top: 11, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  liveBadge: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8, backgroundColor: "rgba(17,18,17,0.88)", borderWidth: 1, borderColor: colors.border },
  liveBadgeOn: { borderColor: "#315B4B", backgroundColor: "#15251F" },
  badgeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.muted },
  badgeDotOn: { backgroundColor: colors.accent },
  badgeText: { color: colors.muted, fontSize: 9, fontWeight: "700", letterSpacing: 0.8 },
  badgeTextOn: { color: colors.accent },
  previewMode: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, overflow: "hidden", backgroundColor: "rgba(17,18,17,0.88)", color: colors.text, fontSize: 10, fontWeight: "600" },
  busyOverlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(9,9,9,0.42)" },
  cameraRow: { minHeight: 66, flexDirection: "row", alignItems: "center", paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  rowIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#1B2924", alignItems: "center", justifyContent: "center", marginRight: 11 },
  rowCopy: { flex: 1, gap: 4 },
  rowLabel: { color: colors.muted, fontSize: 9, fontWeight: "700", letterSpacing: 1 },
  rowValue: { color: colors.text, fontSize: 13, fontWeight: "500" },
  selectButton: { width: 36, height: 36, borderRadius: 11, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  selectGlyph: { color: colors.accent, fontSize: 19, lineHeight: 21, marginTop: -5 },
  qualityCard: { paddingHorizontal: 13, paddingVertical: 9, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  qualityHeader: { minHeight: 27, flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  qualityMeta: { color: "#676E68", fontSize: 9, fontWeight: "700", letterSpacing: 0.8 },
  qualityRow: { minHeight: 48, flexDirection: "row", alignItems: "center" },
  qualityLabel: { flex: 1, flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingRight: 12 },
  qualityName: { color: colors.text, fontSize: 12, fontWeight: "500" },
  qualityValue: { color: colors.accent, fontSize: 12, fontWeight: "600", fontVariant: ["tabular-nums"] },
  qualitySelect: { width: 36, height: 32, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  separator: { height: 1, backgroundColor: colors.border },
  urlCard: { padding: 13, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: "#315B4B", gap: 11 },
  urlTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  urlHint: { marginTop: 5, color: colors.muted, fontSize: 10 },
  copyButton: { width: 36, height: 36, borderRadius: 11, backgroundColor: "#1B2924", alignItems: "center", justifyContent: "center" },
  copyGlyph: { color: colors.accent, fontSize: 19, fontWeight: "500" },
  urlText: { padding: 10, borderRadius: 9, backgroundColor: colors.background, color: colors.accent, fontSize: 12, lineHeight: 18, fontFamily: "monospace" },
  errorCard: { padding: 11, borderRadius: 10, backgroundColor: "#251817", borderWidth: 1, borderColor: "#58302E" },
  errorText: { color: colors.danger, fontSize: 12, lineHeight: 17 },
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
  pickerSheet: { maxHeight: "72%", padding: 14, borderRadius: 18, backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  pickerHeader: { minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 7 },
  pickerTitle: { color: colors.text, fontSize: 17, fontWeight: "600" },
  pickerClose: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  closeGlyph: { color: colors.muted, fontSize: 23, lineHeight: 24, marginTop: -2 },
  pickerList: { flexGrow: 0 },
  pickerItem: { minHeight: 60, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickerItemSelected: { backgroundColor: "#1A2822" },
  pickerCopy: { flex: 1, gap: 4 },
  pickerItemTitle: { color: colors.text, fontSize: 13, fontWeight: "500" },
  pickerItemDetail: { color: colors.muted, fontSize: 9, fontWeight: "600", letterSpacing: 0.65 },
  radio: { width: 18, height: 18, borderRadius: 10, borderWidth: 1.5, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
  radioSelected: { borderColor: colors.accent },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  emptyPicker: { paddingVertical: 18, color: colors.muted, fontSize: 12, textAlign: "center" },
})
