import { useState } from "react"
import { ChartNoAxesCombined } from "lucide-react"
import { EyeButtonStyles } from "../tracking-ui/control-styles"
import { recordingHeatmapRange } from "./heatmap"
import type { HeatmapControlsProps } from "./heatmap-controls.types"

export function HeatmapControls({
  durationMs,
  startedAt,
  disabled,
  previewAvailable = false,
  disabledForPreview = false,
  busy = false,
  label = "Heatmap",
  onExport,
}: HeatmapControlsProps) {
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [error, setError] = useState("")
  const [includePreview, setIncludePreview] = useState(false)
  function submit() {
    try {
      const range = recordingHeatmapRange(start, end, durationMs, startedAt)
      setError("")
      onExport(range, includePreview && previewAvailable)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Invalid time range.")
    }
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid gap-1 text-xs">
        From (s)
        <input
          aria-label="Heat map start time in seconds"
          className="w-20 rounded border border-[var(--border)] bg-transparent p-2"
          type="number"
          min="0"
          step="0.1"
          value={start}
          placeholder="0"
          onChange={(event) => setStart(event.target.value)}
        />
      </label>
      <label className="grid gap-1 text-xs">
        To (s)
        <input
          aria-label="Heat map end time in seconds"
          className="w-20 rounded border border-[var(--border)] bg-transparent p-2"
          type="number"
          min="0"
          step="0.1"
          value={end}
          placeholder="End"
          onChange={(event) => setEnd(event.target.value)}
        />
      </label>
      {previewAvailable && (
        <label className="flex w-full items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={includePreview}
            onChange={(event) => setIncludePreview(event.currentTarget.checked)}
          />
          Include unverified gaze preview (accuracy not checked)
        </label>
      )}
      <button
        className={`eye-button ${EyeButtonStyles} secondary`}
        disabled={
          busy ||
          (disabled &&
            !(includePreview && previewAvailable && !disabledForPreview)) ||
          durationMs <= 0
        }
        onClick={submit}
      >
        <ChartNoAxesCombined size={16} aria-hidden="true" />{" "}
        {busy ? "Preparing video…" : label}
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-400">
          {error}
        </span>
      )}
    </div>
  )
}
