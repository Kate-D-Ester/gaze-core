import type { CameraMode } from "./types"

export function orderCameraModes(modes: CameraMode[]): CameraMode[] {
  return modes.slice().sort((left, right) =>
    right.fps - left.fps ||
    right.width * right.height - left.width * left.height ||
    Number(left.format === "camera-jpeg") - Number(right.format === "camera-jpeg"),
  )
}

export function preferredCameraMode(modes: CameraMode[]): CameraMode | null {
  const ordered = orderCameraModes(modes)
  return ordered.find((mode) => mode.format === "camera-yuv" || mode.format === "camera")
    ?? ordered[0]
    ?? null
}

/** Frame rates are scoped to the chosen resolution; never synthesize combinations. */
export function frameRatesForResolution(modes: CameraMode[], width: number, height: number): number[] {
  return Array.from(new Set(modes.filter((mode) => mode.width === width && mode.height === height)
    .map((mode) => mode.fps))).sort((left, right) => right - left)
}

export function selectCompatibleMode(candidates: CameraMode[], current: CameraMode): CameraMode | undefined {
  const sameRange = (mode: CameraMode) => JSON.stringify(mode.intervalRange100ns ?? mode.fpsRange) ===
    JSON.stringify(current.intervalRange100ns ?? current.fpsRange)
  return candidates.find((mode) => mode.fps === current.fps && mode.format === current.format && mode.interval100ns === current.interval100ns && sameRange(mode))
    ?? candidates.find((mode) => mode.fps === current.fps && mode.format === current.format && sameRange(mode))
    ?? candidates.find((mode) => mode.fps === current.fps && mode.format === current.format)
    ?? candidates.find((mode) => mode.format === current.format && sameRange(mode))
    ?? candidates.find((mode) => mode.fps === current.fps)
    ?? candidates.find((mode) => mode.format === current.format)
    ?? candidates[0]
}

/** Show sufficient precision to tell adjacent advertised rates apart. */
export function formatCameraFps(fps: number, peers: number[] = []): string {
  for (let digits = 2; digits <= 9; digits++) {
    const label = Number(fps.toFixed(digits)).toString()
    if (fps > 0 && label === "0") continue
    if (!peers.some((other) => other !== fps && Number(other.toFixed(digits)).toString() === label)) return label
  }
  return fps.toString()
}

function validInterval(interval: number, range: NonNullable<CameraMode["intervalRange100ns"]>): boolean {
  return Number.isInteger(interval) && Number.isInteger(range.min) && Number.isInteger(range.max) && Number.isInteger(range.step) &&
    range.min > 0 && range.max >= range.min && range.step >= 0 && interval >= range.min && interval <= range.max &&
    (range.step === 0 || (interval - range.min) % range.step === 0)
}

/** Resolve saved settings against current descriptors, including a custom continuous UVC rate. */
export function resolveCameraMode(selected: CameraMode, offered: CameraMode[]): CameraMode | undefined {
  const sameSourceMode = (mode: CameraMode) => mode.width === selected.width && mode.height === selected.height &&
    (mode.format === selected.format || (selected.format === "camera" && mode.format === "camera-yuv"))
  const sameRange = (mode: CameraMode) => JSON.stringify(mode.intervalRange100ns ?? mode.fpsRange) ===
    JSON.stringify(selected.intervalRange100ns ?? selected.fpsRange)
  const matches = (mode: CameraMode) => sameSourceMode(mode) && mode.fps === selected.fps &&
    (selected.interval100ns == null || mode.interval100ns === selected.interval100ns)
  const exact = offered.find((mode) => matches(mode) && sameRange(mode)) ?? offered.find(matches)
  if (exact) return exact
  if (selected.interval100ns != null) {
    const candidates = offered.filter((mode) => sameSourceMode(mode) && mode.intervalRange100ns && validInterval(selected.interval100ns!, mode.intervalRange100ns))
    const rangeMode = candidates.find(sameRange) ?? candidates[0]
    return rangeMode ? { ...rangeMode, interval100ns: selected.interval100ns, fps: 10_000_000 / selected.interval100ns } : undefined
  }
  const candidates = offered.filter((mode) => sameSourceMode(mode) && mode.fpsRange && selected.fps >= mode.fpsRange.min && selected.fps <= mode.fpsRange.max)
  const rangeMode = candidates.find(sameRange) ?? candidates[0]
  return rangeMode ? { ...rangeMode, fps: selected.fps } : undefined
}

export function isCameraModeAvailable(selected: CameraMode, offered: CameraMode[]): boolean {
  return !!selected && !!resolveCameraMode(selected, offered)
}

/** Return an offered continuous interval closest to the requested rate. */
export function customCameraMode(mode: CameraMode, fps: number): CameraMode | null {
  if (!Number.isFinite(fps) || fps <= 0) return null
  const range = mode.intervalRange100ns
  if (!range) {
    const supported = mode.fpsRange
    if (!supported || !Number.isFinite(supported.min) || !Number.isFinite(supported.max)) return null
    if (fps < supported.min && supported.min - fps <= 0.005) return { ...mode, fps: supported.min }
    if (fps > supported.max && fps - supported.max <= 0.005) return { ...mode, fps: supported.max }
    return fps >= supported.min && fps <= supported.max ? { ...mode, fps } : null
  }
  if (!validInterval(range.min, range)) return null
  const minimumFps = 10_000_000 / maximumCameraInterval(range)
  const maximumFps = 10_000_000 / range.min
  const requestedFps = fps < minimumFps && minimumFps - fps <= 0.005 ? minimumFps
    : fps > maximumFps && fps - maximumFps <= 0.005 ? maximumFps : fps
  const target = 10_000_000 / requestedFps
  if (target < range.min - 0.5 || target > range.max + 0.5) return null
  const maxIndex = range.step ? Math.floor((range.max - range.min) / range.step) : 0
  const rawIndex = range.step ? (target - range.min) / range.step : 0
  const lower = range.step ? range.min + Math.min(maxIndex, Math.max(0, Math.floor(rawIndex))) * range.step : Math.round(target)
  const upper = range.step ? range.min + Math.min(maxIndex, Math.max(0, Math.ceil(rawIndex))) * range.step : lower
  const interval = Math.abs(10_000_000 / lower - requestedFps) <= Math.abs(10_000_000 / upper - requestedFps) ? lower : upper
  if (!validInterval(interval, range)) return null
  return { ...mode, interval100ns: interval, fps: 10_000_000 / interval }
}

export function maximumCameraInterval(range: NonNullable<CameraMode["intervalRange100ns"]>): number {
  return range.step ? range.min + Math.floor((range.max - range.min) / range.step) * range.step : range.max
}

export function cameraFpsRange(mode: CameraMode): { min: number; max: number } | undefined {
  if (mode.intervalRange100ns) return { min: 10_000_000 / maximumCameraInterval(mode.intervalRange100ns), max: 10_000_000 / mode.intervalRange100ns.min }
  return mode.fpsRange
}
