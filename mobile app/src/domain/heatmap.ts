export type HeatmapRecord = { elapsedMs?: number; gaze?: [number, number] | null; valid?: boolean }
export type HeatmapRange = { startMs: number; endMs: number }

type HeatmapGrid = { width: number; height: number; weights: Float32Array; totalDwellMs: number }

/** Accumulate elapsed time only across consecutive, valid, fresh gaze samples. */
export function buildGazeHeatmap(records: HeatmapRecord[], width: number, height: number, range?: HeatmapRange): HeatmapGrid {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 1_000_000) throw new Error("Invalid heatmap dimensions.")
  if (range && (!Number.isFinite(range.startMs) || !Number.isFinite(range.endMs) || range.startMs < 0 || range.endMs <= range.startMs)) throw new Error("Choose a valid heatmap time range.")
  const weights = new Float32Array(width * height)
  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.025))
  const sigma = Math.max(1, radius / 2)
  let totalDwellMs = 0
  const valid = (record: HeatmapRecord) => record.valid && Array.isArray(record.gaze) && record.gaze.length === 2 && record.gaze.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
  for (let i = 0; i < records.length - 1; i++) {
    const point = records[i]!, next = records[i + 1]!
    if (!valid(point) || !valid(next) || !Number.isFinite(point.elapsedMs) || !Number.isFinite(next.elapsedMs)) continue
    const start = point.elapsedMs!, end = next.elapsedMs!, gap = end - start
    if (gap <= 0 || gap > 250) continue
    const dwell = range ? Math.max(0, Math.min(end, range.endMs) - Math.max(start, range.startMs)) : gap
    if (dwell <= 0) continue
    const x = Math.min(width - 1, Math.floor(point.gaze![0] * width)), y = Math.min(height - 1, Math.floor(point.gaze![1] * height))
    const kernel: [number, number][] = []
    let sum = 0
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const px = x + dx, py = y + dy
      if (px < 0 || px >= width || py < 0 || py >= height) continue
      const value = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))
      kernel.push([py * width + px, value]); sum += value
    }
    for (const [index, value] of kernel) weights[index] = (weights[index] ?? 0) + dwell * value / sum
    totalDwellMs += dwell
  }
  return { width, height, weights, totalDwellMs }
}

export function heatmapTimeRange(start: string, end: string, durationMs: number): HeatmapRange {
  const from = start.trim() ? Number(start) * 1000 : 0
  const to = end.trim() ? Number(end) * 1000 : durationMs
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > durationMs + 1) throw new Error("Choose a valid time range within this recording.")
  return { startMs: from, endMs: Math.min(to, durationMs) }
}

/** Render scene-image density on the same oriented frame used for gaze coordinates. */
export function gazeHeatmapSvg(records: HeatmapRecord[], size: { width: number; height: number }, orientation: { rotation: number; mirrorX: boolean; mirrorY: boolean }, imageBase64: string, range?: HeatmapRange): string {
  const rawWidth = Number.isFinite(size.width) && size.width > 0 ? Math.round(size.width) : 640
  const rawHeight = Number.isFinite(size.height) && size.height > 0 ? Math.round(size.height) : 480
  const rotation = [0, 90, 180, 270].includes(orientation.rotation) ? orientation.rotation : 0
  const width = rotation % 180 ? rawHeight : rawWidth
  const height = rotation % 180 ? rawWidth : rawHeight
  const safeImage = /^[A-Za-z0-9+/=]*$/.test(imageBase64) ? imageBase64 : ""
  const background = safeImage
    ? `<image href="data:image/jpeg;base64,${safeImage}" x="${-rawWidth / 2}" y="${-rawHeight / 2}" width="${rawWidth}" height="${rawHeight}" transform="translate(${width / 2} ${height / 2}) scale(${orientation.mirrorX ? -1 : 1} ${orientation.mirrorY ? -1 : 1}) rotate(${rotation})"/>`
    : `<rect width="${width}" height="${height}" fill="#101514"/>`
  const gridWidth = 120, gridHeight = Math.max(1, Math.round(gridWidth * height / width))
  const map = buildGazeHeatmap(records, gridWidth, gridHeight, range)
  const max = map.weights.reduce((value, weight) => Math.max(value, weight), 0)
  const cellWidth = width / gridWidth, cellHeight = height / gridHeight
  const cells: string[] = []
  if (max > 0) for (let index = 0; index < map.weights.length; index++) {
    const value = (map.weights[index] ?? 0) / max
    if (value < 0.01) continue
    const red = Math.round(255 * Math.min(1, value * 2))
    const green = Math.round(255 * Math.max(0, 1 - Math.abs(value - 0.5) * 2))
    const blue = Math.round(255 * (1 - value))
    const x = index % gridWidth, y = Math.floor(index / gridWidth)
    cells.push(`<rect data-heatmap-cell="${x},${y}" x="${(x * cellWidth).toFixed(2)}" y="${(y * cellHeight).toFixed(2)}" width="${(cellWidth + 0.1).toFixed(2)}" height="${(cellHeight + 0.1).toFixed(2)}" fill="rgb(${red},${green},${blue})" fill-opacity="${(0.75 * Math.sqrt(value)).toFixed(3)}"/>`)
  }
  const label = map.totalDwellMs > 0 ? `Gaze dwell · ${Math.round(map.totalDwellMs)} ms` : "No valid gaze in this range"
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${background}<defs><filter id="blur"><feGaussianBlur stdDeviation="${(Math.min(cellWidth, cellHeight) / 2).toFixed(2)}"/></filter></defs><g filter="url(#blur)">${cells.join("")}</g><text x="12" y="${height - 12}" fill="#fff" stroke="#101514" stroke-width="3" paint-order="stroke" font-family="sans-serif" font-size="${Math.max(12, Math.round(height / 30))}">${label}</text></svg>`
}

export function heatmapRecordingDuration(session: { startedAt: number; recordingStartedAtWallMs?: number | null; stoppedAt?: number | null }, nowMs = Date.now()): number {
  const start = typeof session.recordingStartedAtWallMs === "number" && Number.isFinite(session.recordingStartedAtWallMs) ? session.recordingStartedAtWallMs : session.startedAt
  return Math.max(0, (session.stoppedAt ?? nowMs) - start)
}

export function recordingElapsedMs(timestampNs: number | null, startedAtNs: number | null, nowMs: number, startedAtMs: number): number {
  if (timestampNs !== null && startedAtNs !== null && Number.isFinite(timestampNs) && Number.isFinite(startedAtNs)) return Math.max(0, (timestampNs - startedAtNs) / 1_000_000)
  return Math.max(0, nowMs - startedAtMs)
}
