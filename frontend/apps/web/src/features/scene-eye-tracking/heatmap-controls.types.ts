import type { HeatmapRange } from "./heatmap.types"

export type HeatmapControlsProps = {
  durationMs: number
  startedAt: number
  disabled?: boolean
  previewAvailable?: boolean
  disabledForPreview?: boolean
  busy?: boolean
  label?: string
  onExport: (range: HeatmapRange, includePreview: boolean) => void
}
