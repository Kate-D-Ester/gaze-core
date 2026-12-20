import type { BubbleSize } from "./bubble-size.types"
export type { BubbleSize } from "./bubble-size.types"

// Existing GazeCore limit in CSS pixels (150 px radius).
export const DEFAULT_MAXIMUM = 300
export const MIN_SIZE = 20
export const MAX_SIZE = 500

export function normalizeMaximum(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(value)))
    : DEFAULT_MAXIMUM
}

/** Preserve the original estimate, including the unchecked and failed states. */
export function automaticDiameter(errorRadius: number | null) {
  return errorRadius !== null && errorRadius >= 0
    ? Math.max(MIN_SIZE, 2 * errorRadius)
    : 28
}

export function measuredSize(
  errorRadius: number | null,
  limit = DEFAULT_MAXIMUM
): BubbleSize {
  const maximum = normalizeMaximum(limit)
  return {
    diameter: Math.min(maximum, automaticDiameter(errorRadius)),
    maximum,
  }
}

export function fitSize(
  size: BubbleSize | null | undefined,
  width: number,
  height: number
): BubbleSize {
  const maximum = Math.min(
    normalizeMaximum(size?.maximum),
    width / 2,
    height / 2
  )
  const diameter =
    size && Number.isFinite(size.diameter)
      ? Math.max(MIN_SIZE, size.diameter)
      : automaticDiameter(null)
  return { diameter: Math.min(diameter, maximum), maximum }
}
