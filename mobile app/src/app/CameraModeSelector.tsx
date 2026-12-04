import { useMemo, useState } from "react"
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import type { CameraMode } from "../cameras/types"
import { frameRatesForResolution, selectCompatibleMode, formatCameraFps, customCameraMode, resolveCameraMode, cameraFpsRange } from "../cameras/modes"
import { colors } from "../theme/tokens"

/** Chooses only combinations reported by the selected camera. */
export function CameraModeSelector({ modes, selected, onApply, onAutomatic }: {
  modes: CameraMode[]
  selected?: CameraMode | null
  onApply: (mode: CameraMode) => void
  onAutomatic?: () => void
}) {
  const [draft, setDraft] = useState<CameraMode>(() => (selected && resolveCameraMode(selected, modes)) ?? modes[0]!)
  const [customRate, setCustomRate] = useState("")
  const [customError, setCustomError] = useState("")
  const pageSize = 24
  const [ratePage, setRatePage] = useState(() => Math.max(0, Math.floor(frameRatesForResolution(modes, draft.width, draft.height).indexOf(draft.fps) / pageSize)))
  const resolutions = useMemo(() => Array.from(new Map(modes.map((mode) => [
    `${mode.width}x${mode.height}`, { width: mode.width, height: mode.height },
  ])).values()).sort((a, b) => b.width * b.height - a.width * a.height), [modes])
  const atResolution = modes.filter((mode) => mode.width === draft.width && mode.height === draft.height)
  const rates = Array.from(new Set([...frameRatesForResolution(modes, draft.width, draft.height), draft.fps])).sort((a, b) => b - a)
  const pageCount = Math.max(1, Math.ceil(rates.length / pageSize))
  const visibleRates = rates.slice(ratePage * pageSize, (ratePage + 1) * pageSize)
  const matchingRate = atResolution.filter((mode) => mode.fps === draft.fps)
  if (!matchingRate.some((mode) => mode.format === draft.format && mode.interval100ns === draft.interval100ns)) matchingRate.push(draft)
  const rangeModes = Array.from(new Map(atResolution.filter((mode) => mode.format === draft.format && cameraFpsRange(mode))
    .map((mode) => [JSON.stringify(mode.intervalRange100ns ?? mode.fpsRange), mode])).values())
  const formats = Array.from(new Set(matchingRate.map((mode) => mode.format ?? "camera")))

  function choose(candidates: CameraMode[]) {
    const next = selectCompatibleMode(candidates, draft)
    if (next) {
      setCustomError("")
      const availableRates = frameRatesForResolution(modes, next.width, next.height)
      setRatePage(Math.max(0, Math.floor(availableRates.indexOf(next.fps) / pageSize)))
      setDraft(next)
    }
  }

  return <View style={styles.container}>
    <Text style={styles.label}>Resolution</Text>
    <View style={styles.options}>
      {resolutions.map((size) => <Choice key={`${size.width}x${size.height}`} label={`${size.width} × ${size.height}`}
        selected={size.width === draft.width && size.height === draft.height}
        onPress={() => choose(modes.filter((mode) => mode.width === size.width && mode.height === size.height))} />)}
    </View>
    <Text style={styles.label}>Frame rate</Text>
    <View style={styles.options}>
      {visibleRates.map((fps, index) => {
        const position = ratePage * pageSize + index
        const neighbors = [rates[position - 1], rates[position + 1]].filter((rate): rate is number => rate !== undefined)
        return <Choice key={fps} label={`${formatCameraFps(fps, neighbors)} FPS`} selected={fps === draft.fps}
          onPress={() => choose(atResolution.filter((mode) => mode.fps === fps))} />
      })}
    </View>
    {pageCount > 1 ? <View style={styles.pages}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous frame rates" disabled={ratePage === 0} onPress={() => setRatePage((page) => page - 1)}><Text style={[styles.pageText, ratePage === 0 && styles.pageDisabled]}>‹ Previous</Text></Pressable>
      <Text style={styles.pageText}>{ratePage + 1} / {pageCount}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next frame rates" disabled={ratePage >= pageCount - 1} onPress={() => setRatePage((page) => page + 1)}><Text style={[styles.pageText, ratePage >= pageCount - 1 && styles.pageDisabled]}>Next ›</Text></Pressable>
    </View> : null}
    {formats.length > 1 ? <>
      <Text style={styles.label}>Format</Text>
      <View style={styles.options}>
        {formats.map((format) => <Choice key={format} label={formatName(format)} selected={(draft.format ?? "camera") === format}
          onPress={() => choose(matchingRate.filter((mode) => (mode.format ?? "camera") === format))} />)}
      </View>
    </> : null}
    {rangeModes.length > 1 ? <>
      <Text style={styles.label}>Camera rate range</Text>
      <View style={styles.options}>{rangeModes.map((mode) => {
        const range = cameraFpsRange(mode)!
        const key = JSON.stringify(mode.intervalRange100ns ?? mode.fpsRange)
        return <Choice key={key} label={`${formatCameraFps(range.min)}–${formatCameraFps(range.max)} FPS`}
          selected={JSON.stringify(draft.intervalRange100ns ?? draft.fpsRange) === key} onPress={() => choose([mode])} />
      })}</View>
    </> : null}
    {cameraFpsRange(draft) ? <>
      <Text style={styles.label}>Custom FPS</Text>
      <View style={styles.customRow}>
        <TextInput accessibilityLabel="Custom frame rate" keyboardType="decimal-pad" value={customRate} onChangeText={(value) => { setCustomRate(value); setCustomError("") }}
          placeholder="Enter FPS" placeholderTextColor={colors.muted} style={styles.customInput} />
        <Pressable accessibilityRole="button" onPress={() => {
          const mode = customCameraMode(draft, Number(customRate.trim()))
          if (!mode) { setCustomError("Enter a frame rate within this camera's supported range."); return }
          setDraft(mode)
          const index = Array.from(new Set([...rates, mode.fps])).sort((a, b) => b - a).indexOf(mode.fps)
          setRatePage(Math.max(0, Math.floor(index / pageSize)))
          setCustomError("")
        }} style={styles.secondary}><Text style={styles.secondaryText}>Set</Text></Pressable>
      </View>
      <Text style={styles.helper}>Supported: {formatCameraFps(cameraFpsRange(draft)!.min)}–{formatCameraFps(cameraFpsRange(draft)!.max)} FPS.{draft.intervalRange100ns ? " The nearest supported rate is used." : ""}</Text>
      {customError ? <Text style={styles.error}>{customError}</Text> : null}
    </> : null}
    <View style={styles.actions}>
      {onAutomatic ? <Pressable accessibilityRole="button" onPress={onAutomatic} style={styles.secondary}><Text style={styles.secondaryText}>Automatic</Text></Pressable> : null}
      <Pressable accessibilityRole="button" onPress={() => onApply(draft)} style={styles.apply}><Text style={styles.applyText}>Apply</Text></Pressable>
    </View>
  </View>
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={onPress}
    style={[styles.choice, selected && styles.choiceSelected]}><Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text></Pressable>
}

function formatName(format: string): string {
  if (format === "camera-yuv") return "YUV → JPEG"
  if (format === "camera-jpeg") return "JPEG direct"
  if (format === "yuyv") return "YUYV"
  return format.toUpperCase()
}

const styles = StyleSheet.create({
  container: { gap: 10, paddingVertical: 8 },
  label: { color: colors.muted, fontSize: 12, fontWeight: "700", marginTop: 8 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { borderWidth: 1, borderColor: colors.border, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10 },
  choiceSelected: { borderColor: colors.accent, backgroundColor: "#19342B" },
  choiceText: { color: colors.text, fontSize: 13 },
  choiceTextSelected: { color: colors.accent, fontWeight: "700" },
  customRow: { flexDirection: "row", gap: 8 },
  customInput: { flex: 1, color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8 },
  helper: { color: colors.muted, fontSize: 11 },
  error: { color: colors.danger, fontSize: 11 },
  pages: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8 },
  pageText: { color: colors.accent, fontSize: 12 },
  pageDisabled: { opacity: 0.35 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 12 },
  apply: { borderRadius: 9, backgroundColor: colors.accent, paddingHorizontal: 18, paddingVertical: 10 },
  applyText: { color: colors.background, fontWeight: "700" },
  secondary: { borderRadius: 9, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 18, paddingVertical: 10 },
  secondaryText: { color: colors.text, fontWeight: "600" },
})
