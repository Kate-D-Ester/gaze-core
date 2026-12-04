import * as FileSystem from "expo-file-system/legacy"
import * as Sharing from "expo-sharing"
import { gazeHeatmapSvg, type HeatmapRange, type HeatmapRecord } from "./heatmap"

export type StoredHeatmapSession = {
  id: string
  startedAt: number
  stoppedAt?: number | null
  recordingStartedAtWallMs?: number | null
  records: HeatmapRecord[]
  sceneSnapshotUri?: string | null
  sceneDimensions?: { width: number; height: number }
  sceneOrientation?: { rotation: number; mirrorX: boolean; mirrorY: boolean }
}

export async function shareStoredHeatmap(session: StoredHeatmapSession, range?: HeatmapRange): Promise<void> {
  const directory = FileSystem.documentDirectory
  if (!directory) throw new Error("Local document storage is not available on this device.")
  const image = session.sceneSnapshotUri
    ? await FileSystem.readAsStringAsync(session.sceneSnapshotUri, { encoding: FileSystem.EncodingType.Base64 }).catch(() => "")
    : ""
  const svg = gazeHeatmapSvg(session.records, session.sceneDimensions ?? { width: 640, height: 480 }, session.sceneOrientation ?? { rotation: 0, mirrorX: false, mirrorY: false }, image, range)
  const uri = `${directory}${session.id}-heatmap.svg`
  await FileSystem.writeAsStringAsync(uri, svg, { encoding: FileSystem.EncodingType.UTF8 })
  if (!await Sharing.isAvailableAsync()) throw new Error("File sharing is not available on this device.")
  await Sharing.shareAsync(uri, { mimeType: "image/svg+xml", dialogTitle: "Share gaze heatmap" })
}
