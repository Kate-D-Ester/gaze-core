import { DeleteSelection } from "../tracking-ui/delete-selection"
import type { RecordingSelectionProps } from "./recording-selection.types"

export function RecordingSelection({
  entries,
  remove,
  disabled,
}: RecordingSelectionProps) {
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
