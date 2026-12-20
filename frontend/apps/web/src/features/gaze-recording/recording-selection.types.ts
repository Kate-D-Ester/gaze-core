import type { HeatmapArchiveSummary } from "./heatmap-archive.types"

export type RecordingSelectionProps = {
  entries: HeatmapArchiveSummary[]
  remove: (ids: string[]) => Promise<void>
  disabled?: boolean
}
