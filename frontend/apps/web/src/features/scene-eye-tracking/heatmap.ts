import type { Heatmap, HeatmapRange, HeatmapSample } from "./heatmap.types"
export type { Heatmap } from "./heatmap.types"
const eligible = (m: HeatmapSample, includePreview: boolean) =>
  (m.valid || (includePreview && m.preview === true)) &&
  !!m.position &&
  m.position.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
export function buildHeatmap(
  measurements: HeatmapSample[],
  width: number,
  height: number,
  range?: HeatmapRange,
  includePreview = false
): Heatmap {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > 1000000
  ) {
    throw new Error("Invalid heatmap dimensions.")
  }
  if (
    range &&
    (!Number.isFinite(range.startMs) ||
      !Number.isFinite(range.endMs) ||
      range.startMs < 0 ||
      range.endMs <= range.startMs)
  ) {
    throw new Error("Choose a valid heatmap time range.")
  }
  const weights = new Float32Array(width * height)
  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.025))
  const sigma = Math.max(1, radius / 2)
  let totalDwellMs = 0
  for (let i = 0; i < measurements.length - 1; i++) {
    const point = measurements[i]
    const next = measurements[i + 1]
    const gap = next.timestamp - point.timestamp
    const dwell = range
      ? Math.max(
          0,
          Math.min(next.timestamp, range.endMs) -
            Math.max(point.timestamp, range.startMs)
        )
      : gap
    if (
      !eligible(point, includePreview) ||
      !eligible(next, includePreview) ||
      !Number.isFinite(gap) ||
      gap <= 0 ||
      gap > 250 ||
      dwell <= 0
    ) {
      continue
    }
    const x = Math.min(width - 1, Math.floor(point.position![0] * width))
    const y = Math.min(height - 1, Math.floor(point.position![1] * height))
    const kernel: [number, number][] = []
    let sum = 0
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const px = x + dx
        const py = y + dy
        if (px < 0 || px >= width || py < 0 || py >= height) {
          continue
        }
        const value = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))
        kernel.push([py * width + px, value])
        sum += value
      }
    }
    for (const [index, value] of kernel) {
      weights[index] += (dwell * value) / sum
    }
    totalDwellMs += dwell
  }
  return { width, height, weights, totalDwellMs }
}
export function heatmapCanvas(
  measurements: HeatmapSample[],
  background: HTMLCanvasElement,
  range?: HeatmapRange,
  includePreview = false,
  allowEmpty = false,
  skipHeatmap = false
): HTMLCanvasElement {
  const width = 320
  const height = Math.max(
    1,
    Math.round((width * background.height) / background.width)
  )
  const map = buildHeatmap(skipHeatmap ? [] : measurements, width, height, range, includePreview)
  if (!allowEmpty && map.totalDwellMs <= 0) {
    throw new Error("No valid gaze dwell in this time range.")
  }
  const layer = document.createElement("canvas")
  layer.width = width
  layer.height = height
  const ctx = layer.getContext("2d")
  const canvas = document.createElement("canvas")
  canvas.width = background.width
  canvas.height = background.height
  const output = canvas.getContext("2d")
  if (!ctx || !output) {
    throw new Error("Unable to generate a heatmap in this browser.")
  }
  const data = ctx.createImageData(width, height)
  const maximum = map.weights.reduce((max, value) => Math.max(max, value), 0)
  for (let i = 0; i < map.weights.length; i++) {
    const v = maximum ? map.weights[i] / maximum : 0
    const j = i * 4
    data.data[j] = Math.round(255 * Math.min(1, v * 2))
    data.data[j + 1] = Math.round(255 * Math.max(0, 1 - Math.abs(v - 0.5) * 2))
    data.data[j + 2] = Math.round(255 * (1 - v))
    data.data[j + 3] = v > 0 ? Math.round(190 * Math.sqrt(v)) : 0
  }
  ctx.putImageData(data, 0, 0)
  output.drawImage(background, 0, 0)
  output.drawImage(layer, 0, 0, canvas.width, canvas.height)
  if (includePreview) {
    const fontSize = Math.max(14, Math.round(canvas.width / 36))
    output.font = `bold ${fontSize}px sans-serif`
    output.fillStyle = "rgba(0,0,0,0.75)"
    output.fillRect(0, 0, canvas.width, fontSize * 1.8)
    output.fillStyle = "white"
    output.fillText("UNVERIFIED GAZE PREVIEW", fontSize / 2, fontSize * 1.3)
  }
  return canvas
}

/** Translate seconds relative to a recording into its monotonic timestamp range. */
export function recordingHeatmapRange(
  start: string,
  end: string,
  durationMs: number,
  startedAt: number
): HeatmapRange {
  const from = start.trim() ? Number(start) * 1000 : 0
  const to = end.trim() ? Number(end) * 1000 : durationMs
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    !Number.isFinite(startedAt) ||
    from < 0 ||
    to <= from ||
    to > durationMs + 1
  ) {
    throw new Error("Choose a valid time range within this recording.")
  }
  return {
    startMs: startedAt + from,
    endMs: startedAt + Math.min(to, durationMs),
  }
}
