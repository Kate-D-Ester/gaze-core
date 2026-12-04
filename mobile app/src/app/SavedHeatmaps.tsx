import { useCallback, useEffect, useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"
import * as FileSystem from "expo-file-system/legacy"
import { cameraRuntime } from "../../modules/camera-runtime/src"
import { shareStoredHeatmap, type StoredHeatmapSession } from "../domain/share-heatmap"
import { heatmapRecordingDuration } from "../domain/heatmap"
import { HeatmapRangeControls } from "./HeatmapRangeControls"
import { colors } from "../theme/tokens"

type Props = { kind: "single" | "binocular"; activeId?: string | null }

/** The native recorder stores sessions independently; load gaze data only when selected. */
export function SavedHeatmaps({ kind, activeId }: Props) {
  const [open, setOpen] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  const [selected, setSelected] = useState<StoredHeatmapSession | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    try {
      const root = FileSystem.documentDirectory
      if (!root) return
      const path = `${root}recordings/sessions/`
      const info = await FileSystem.getInfoAsync(path)
      const names = info.exists ? await FileSystem.readDirectoryAsync(path) : []
      const prefix = kind === "binocular" ? "binocular-" : "session-"
      setIds(names.filter((id) => id.startsWith(prefix) && /^[A-Za-z0-9._-]{1,80}$/.test(id) && id !== activeId).sort().reverse())
      setError("")
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load recordings.") }
  }, [kind, activeId])
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => void refresh())
    return () => cancelAnimationFrame(frame)
  }, [open, refresh])
  const choose = async (id: string) => {
    setBusy(true); setError("")
    try {
      const raw = await cameraRuntime.loadRecordingSession(id)
      if (!raw) throw new Error("This recording is no longer available.")
      const value: unknown = JSON.parse(raw)
      if (!value || typeof value !== "object" || !("id" in value) || value.id !== id || !("startedAt" in value) || typeof value.startedAt !== "number" || !("records" in value) || !Array.isArray(value.records)) throw new Error("This recording does not contain readable gaze data.")
      setSelected(value as StoredHeatmapSession)
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load this recording.") }
    finally { setBusy(false) }
  }
  const durationMs = selected ? (selected.stoppedAt != null ? heatmapRecordingDuration(selected) : Math.max(0, selected.records.at(-1)?.elapsedMs ?? 0)) : 0
  return <View style={styles.container}>
    <Pressable accessibilityRole="button" onPress={() => setOpen(!open)}><Text style={styles.link}>{open ? "Hide saved recordings" : "Saved recording heatmaps"}</Text></Pressable>
    {open ? <>
      {ids.length === 0 ? <Text style={styles.label}>No saved recordings.</Text> : ids.map((id) => {
        const stamp = Number(id.split("-")[1])
        return <Pressable key={id} disabled={busy} onPress={() => void choose(id)} style={styles.item}><Text style={styles.label}>{Number.isFinite(stamp) ? new Date(stamp).toLocaleString() : id}</Text><Text style={styles.link}>{selected?.id === id ? "Selected" : "Select"}</Text></Pressable>
      })}
      {selected && !selected.sceneSnapshotUri ? <Text style={styles.label}>No scene image was saved; this heat map uses a blank background.</Text> : null}
      {selected ? <HeatmapRangeControls key={selected.id} durationMs={durationMs} disabled={busy} onExport={(range) => { setBusy(true); void shareStoredHeatmap(selected, range).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not export heat map.")).finally(() => setBusy(false)) }} /> : null}
    </> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </View>
}
const styles = StyleSheet.create({ container: { gap: 8, marginVertical: 8 }, item: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, paddingVertical: 6 }, label: { color: colors.muted, fontSize: 12 }, link: { color: colors.accent }, error: { color: colors.danger, fontSize: 12 } })
