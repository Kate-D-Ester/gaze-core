import { useMemo, useState } from "react"
import {
  DEFAULT_MAXIMUM,
  MAX_SIZE,
  MIN_SIZE,
  measuredSize,
  normalizeMaximum,
} from "./bubble-size"
import type { ProfileWriteStorage } from "../tracking-calibration/calibration-profiles.types"

const KEY = "gazecore.bubble.v1"

export function useBubbleSettings(
  errorRadius: number | null,
  storage?: ProfileWriteStorage
) {
  const [maximum, setMaximum] = useState(() => {
    try {
      return normalizeMaximum(
        JSON.parse(storage?.getItem(KEY) ?? "null")?.maximum
      )
    } catch {
      return DEFAULT_MAXIMUM
    }
  })
  const size = useMemo(
    () => measuredSize(errorRadius, maximum),
    [errorRadius, maximum]
  )
  const [failed, setFailed] = useState(false)
  function update(value: number) {
    const next = normalizeMaximum(value)
    setMaximum(next)
    try {
      storage?.setItem(KEY, JSON.stringify({ maximum: next }))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  const settings = (
    <details className="w-full text-left text-sm">
      <summary className="cursor-pointer py-2">Bubble size</summary>
      <div className="grid gap-3 py-2">
        <p>
          Your accuracy check sets the size of both rings. This limit only
          affects rings that would grow larger.
        </p>
        <label className="grid gap-1">
          <span className="flex justify-between">
            Maximum diameter
            <span>{maximum} px</span>
          </span>
          <input
            type="range"
            aria-label="Maximum diameter"
            style={{ width: "100%", accentColor: "var(--primary)" }}
            min={MIN_SIZE}
            max={MAX_SIZE}
            value={maximum}
            aria-valuetext={maximum + " pixels"}
            onChange={(event) => update(event.currentTarget.valueAsNumber)}
          />
        </label>
        <button
          type="button"
          className="justify-self-start"
          disabled={maximum === DEFAULT_MAXIMUM}
          onClick={() => update(DEFAULT_MAXIMUM)}
        >
          Reset to {DEFAULT_MAXIMUM} px
        </button>
        {failed && (
          <p role="alert">
            Limit changed for this session only. Local storage is unavailable.
          </p>
        )}
      </div>
    </details>
  )
  return { size, settings }
}
