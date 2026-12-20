import { DeleteSelection } from "../tracking-ui/delete-selection"
import type { HeatmapArchiveSummary } from "./heatmap-archive.types"

export function RecordingSelection({
  entries,
  remove,
  disabled,
}: {
  entries: HeatmapArchiveSummary[]
  remove: (ids: string[]) => Promise<void>
  disabled?: boolean
}) {
  return (
    <DeleteSelection
      kind="recordings"
      disabled={disabled}
      remove={remove}
      items={entries.map((entry) => ({
        id: entry.id,
        name: new Date(entry.createdAt).toLocaleString(),
        description: Math.round(entry.durationMs / 1000) + " seconds",
      }))}
    />
  )
}
