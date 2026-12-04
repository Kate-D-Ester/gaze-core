import type { SessionLog } from "../scene-eye-tracking/session.types"
import type { HeatmapArchiveKind } from "./heatmap-archive.types"

export type HeatmapHistoryProps = {
  kind: HeatmapArchiveKind
  log: SessionLog | null
  background: HTMLCanvasElement | null
  ready: boolean
  revision?: number
  fallbackWidth: number
  fallbackHeight: number
}
