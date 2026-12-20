import type { HeatmapSample } from "../scene-eye-tracking/heatmap.types"

export type HeatmapArchiveKind = "scene" | "screen" | "remote"
export type HeatmapArchiveEntry = {
  id: string
  kind: HeatmapArchiveKind
  createdAt: string
  startedAt: number
  durationMs: number
  videoStartOffsetMs?: number
  width: number
  height: number
  samples: HeatmapSample[]
  background: Blob | null
}

export type HeatmapArchiveSummary = Pick<
  HeatmapArchiveEntry,
  "id" | "kind" | "createdAt" | "durationMs"
>

export type SceneVideoMetadata = { scene?: { offsetMs?: unknown } }

export type DeleteListener = (ids: string[], accountId?: string) => void
