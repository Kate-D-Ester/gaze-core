import { useEffect, useState } from "react"
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native"
import { heatmapTimeRange, type HeatmapRange } from "../domain/heatmap"
import { colors } from "../theme/tokens"

type Props = { sessionId: string; durationMs: number; onExport: (range: HeatmapRange) => void; disabled?: boolean }

export function HeatmapRangeControls({ sessionId, durationMs, onExport, disabled = false }: Props) {
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [error, setError] = useState("")
  useEffect(() => { setStart(""); setEnd(""); setError("") }, [sessionId])
  const submit = () => {
    try { const range = heatmapTimeRange(start, end, durationMs); setError(""); onExport(range) }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Invalid time range.") }
  }
  return <View style={styles.container}>
    <Text style={styles.label}>HEAT MAP · TIME RANGE (SECONDS)</Text>
    <View style={styles.row}>
      <TextInput accessibilityLabel="Heat map start time in seconds" value={start} onChangeText={setStart} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.muted} style={styles.input} />
      <Text style={styles.label}>to</Text>
      <TextInput accessibilityLabel="Heat map end time in seconds" value={end} onChangeText={setEnd} keyboardType="decimal-pad" placeholder="End" placeholderTextColor={colors.muted} style={styles.input} />
      <Pressable accessibilityRole="button" disabled={disabled || durationMs <= 0} onPress={submit} style={[styles.button, (disabled || durationMs <= 0) && styles.disabled]}><Text style={styles.buttonText}>Heatmap</Text></Pressable>
    </View>
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </View>
}

const styles = StyleSheet.create({
  container: { gap: 6, marginVertical: 6 }, row: { flexDirection: "row", alignItems: "center", gap: 8 }, label: { color: colors.muted, fontSize: 11 },
  input: { minWidth: 62, color: colors.text, borderWidth: 1, borderColor: colors.border, borderRadius: 6, padding: 7 },
  button: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 }, buttonText: { color: colors.text, fontWeight: "600" },
  disabled: { opacity: 0.45 }, error: { color: colors.danger, fontSize: 12 },
})
