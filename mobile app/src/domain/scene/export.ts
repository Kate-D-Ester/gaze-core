import { type HeatmapRange } from "../heatmap"
import { shareStoredHeatmap } from "../share-heatmap"
import * as FileSystem from "expo-file-system/legacy"
import * as Sharing from "expo-sharing"
import type { LocalSession } from "./session"
import type { VideoArtifact } from "../../cameras/types"
import { sessionCsv } from "./session"

export async function shareSession(session: LocalSession, format: "json" | "csv"): Promise<void> {
  const directory = FileSystem.documentDirectory
  if (!directory) throw new Error("Local document storage is not available on this device.")
  const filename = `${session.id}.${format}`
  const uri = `${directory}${filename}`
  const contents = format === "json"
    ? JSON.stringify({ schemaVersion: 1, ...session }, null, 2)
    : sessionCsv(session)
  await FileSystem.writeAsStringAsync(uri, contents, { encoding: FileSystem.EncodingType.UTF8 })
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("File sharing is not available on this device.")
  }
  await Sharing.shareAsync(uri, {
    mimeType: format === "json" ? "application/json" : "text/csv",
    dialogTitle: `Share ${format.toUpperCase()} session data`,
  })
}

export async function shareHeatmap(session: LocalSession, range?: HeatmapRange): Promise<void> {
  await shareStoredHeatmap(session, range)
}

export async function shareVideo(video: VideoArtifact): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error("File sharing is not available on this device.")
  await Sharing.shareAsync(video.uri, {
    mimeType: video.mimeType,
    dialogTitle: `Share ${video.role} camera video`,
  })
}
