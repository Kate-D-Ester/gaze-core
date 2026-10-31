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

export async function shareHeatmap(session: LocalSession): Promise<void> {
  const directory = FileSystem.documentDirectory
  if (!directory) throw new Error("Local document storage is not available on this device.")
  const uri = `${directory}${session.id}-heatmap.svg`
  const points = session.records.filter((record) => record.valid && record.gaze)
  const weighted = points.map((record, index) => {
    const next = points[index + 1]
    const interval = next && record.sceneTimestampNs !== null && next.sceneTimestampNs !== null
      ? (next.sceneTimestampNs - record.sceneTimestampNs) / 1_000_000
      : 0
    return { record, dwellMs: interval > 0 && interval <= 250 ? interval : 0 }
  })
  const marks = weighted.filter(({ dwellMs }) => dwellMs > 0).map(({ record, dwellMs }) => {
    const [x, y] = record.gaze ?? [0, 0]
    const opacity = Math.min(0.14, 0.025 + dwellMs / 2000)
    return `<circle cx="${x * 1000}" cy="${y * 600}" r="34" fill="#67e8b1" fill-opacity="${opacity.toFixed(3)}"/>`
  }).join("")
  const imageData = session.sceneSnapshotUri
    ? await FileSystem.readAsStringAsync(session.sceneSnapshotUri, { encoding: FileSystem.EncodingType.Base64 }).catch(() => "")
    : ""
  const background = imageData
    ? `<image href="data:image/jpeg;base64,${imageData}" x="0" y="0" width="1000" height="600" preserveAspectRatio="none"/>`
    : `<rect width="1000" height="600" fill="#101514"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 600">${background}<g>${marks}</g><text x="22" y="574" fill="#c9d3d0" font-family="sans-serif" font-size="18" stroke="#101514" stroke-width="3" paint-order="stroke">Camera-image gaze density · ${weighted.filter((point) => point.dwellMs > 0).length} dwell samples</text></svg>`
  await FileSystem.writeAsStringAsync(uri, svg, { encoding: FileSystem.EncodingType.UTF8 })
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("File sharing is not available on this device.")
  }
  await Sharing.shareAsync(uri, { mimeType: "image/svg+xml", dialogTitle: "Share gaze heatmap" })
}

export async function shareVideo(video: VideoArtifact): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error("File sharing is not available on this device.")
  await Sharing.shareAsync(video.uri, {
    mimeType: video.mimeType,
    dialogTitle: `Share ${video.role} camera video`,
  })
}
