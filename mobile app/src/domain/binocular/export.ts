type Point = [number, number]
type GazeRow = { elapsedMs?: number; eyeTimestampNs?: number | null; sceneTimestampNs?: number | null; confidence?: number; eyes?: { first?: Point; second?: Point; timestampsNs?: [number, number] } | null; gaze?: Point | null; scenePixels?: Point | null; valid?: boolean; reason?: string; geometry3D?: { distanceMm?: number; vergenceDegrees?: number; separationMm?: number; relativeDistance?: number } }
type EyeRow = { role?: string; frameId?: number; timestampNs?: number; status?: string; pupil?: { x: number; y: number; major: number; minor: number; angle: number; confidence: number } | null; lossReason?: string | null }
function cell(value: unknown): string {
  if (value == null) return ""
  const string = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value)
  return /[",\r\n]/.test(string) ? `"${string.replace(/"/g, '""')}"` : string
}
function row(values: unknown[]): string { return values.map(cell).join(",") }

export function binocularGazeCsv(records: GazeRow[]): string {
  const header = ["elapsed_ms", "eye1_timestamp_ns", "eye2_timestamp_ns", "scene_timestamp_ns", "eye1_x", "eye1_y", "eye2_x", "eye2_y", "gaze_x", "gaze_y", "scene_x_px", "scene_y_px", "confidence", "valid", "reason", "distance_mm", "vergence_deg", "separation_mm", "relative_distance"]
  return [row(header), ...records.map((item) => row([
    item.elapsedMs, item.eyes?.timestampsNs?.[0] ?? item.eyeTimestampNs, item.eyes?.timestampsNs?.[1], item.sceneTimestampNs,
    item.eyes?.first?.[0], item.eyes?.first?.[1], item.eyes?.second?.[0], item.eyes?.second?.[1],
    item.gaze?.[0], item.gaze?.[1], item.scenePixels?.[0], item.scenePixels?.[1], item.confidence, item.valid, item.reason,
    item.geometry3D?.distanceMm, item.geometry3D?.vergenceDegrees, item.geometry3D?.separationMm, item.geometry3D?.relativeDistance,
  ]))].join("\n")
}

export function binocularEyeCsv(records: EyeRow[]): string {
  const header = ["role", "frame_id", "timestamp_ns", "status", "pupil_x", "pupil_y", "major", "minor", "angle", "confidence", "loss_reason"]
  return [row(header), ...records.map((item) => row([item.role, item.frameId, item.timestampNs, item.status,
    item.pupil?.x, item.pupil?.y, item.pupil?.major, item.pupil?.minor, item.pupil?.angle, item.pupil?.confidence, item.lossReason]))].join("\n")
}

export function binocularHeatmapSvg(records: GazeRow[], size: { width: number; height: number }, orientation: { rotation: number; mirrorX: boolean; mirrorY: boolean }, imageBase64: string): string {
  const rawWidth = Number.isFinite(size.width) && size.width > 0 ? Math.round(size.width) : 640
  const rawHeight = Number.isFinite(size.height) && size.height > 0 ? Math.round(size.height) : 480
  const rotation = [0, 90, 180, 270].includes(orientation.rotation) ? orientation.rotation : 0
  const width = rotation % 180 ? rawHeight : rawWidth
  const height = rotation % 180 ? rawWidth : rawHeight
  const safeImage = /^[A-Za-z0-9+/=]*$/.test(imageBase64) ? imageBase64 : ""
  const background = safeImage
    ? `<image href="data:image/jpeg;base64,${safeImage}" x="${-rawWidth / 2}" y="${-rawHeight / 2}" width="${rawWidth}" height="${rawHeight}" transform="translate(${width / 2} ${height / 2}) scale(${orientation.mirrorX ? -1 : 1} ${orientation.mirrorY ? -1 : 1}) rotate(${rotation})"/>`
    : `<rect width="${width}" height="${height}" fill="#101514"/>`
  const radius = Math.min(width, height) * 0.035
  const marks = records.filter((item) => item.valid && item.gaze && item.gaze.length === 2 && item.gaze.every(Number.isFinite))
    .map((item) => `<circle cx="${item.gaze![0] * width}" cy="${item.gaze![1] * height}" r="${radius}" fill="#67e8b1" fill-opacity="0.04"/>`).join("")
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${background}<g>${marks}</g></svg>`
}
