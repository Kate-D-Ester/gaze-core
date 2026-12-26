import type { SceneHold, SceneRig } from "./scene.types"
import type { FrameDimensions } from "../eye-tracking/eye-tracking.types"

export function targetOptions(
  rig: SceneRig | undefined,
  holds: SceneHold[],
  refitting: boolean
) {
  const checking = !!rig?.ready && !refitting
  const stereo = rig?.mode === "both"
  const measured = checking ? rig.depth : holds[0]?.depthMm !== undefined
  const planeMm = holds[0]?.planeMm ?? (checking ? rig.planeMm : undefined)
  const allowPlane =
    !!rig && !stereo && !holds.length && (!checking || planeMm !== undefined)
  let placeholder = measured ? "Required" : "Optional"
  if (planeMm !== undefined) {
    placeholder = String(planeMm)
  }
  return {
    checking,
    allowPlane,
    planeMm,
    distanceLabel: allowPlane ? "Working plane (mm)" : "Axial depth (mm)",
    placeholder,
    allowDepth: stereo && (measured || (!checking && holds.length === 0)),
    requireDepth: stereo && measured,
    canVerify: holds.length >= (checking ? 1 : 2),
  }
}

export function makeTarget(
  pixel: SceneHold["pixel"],
  value: string,
  options: ReturnType<typeof targetOptions>
): SceneHold {
  const target: SceneHold = { pixel, frames: [] }
  if (options.allowDepth && value.trim()) {
    target.depthMm = Number(value)
  }
  if (options.allowPlane && value.trim()) {
    target.planeMm = Number(value)
  } else if (options.planeMm !== undefined) {
    target.planeMm = options.planeMm
  }
  return target
}

export function projectionLabel(rig: SceneRig) {
  if (rig.planeMm !== undefined) {
    return "Fixed plane · " + rig.planeMm + " mm"
  }
  return rig.depth ? "Stereo depth" : "Direction only"
}

export function isValidDepth(value: string, required: boolean) {
  if (!value.trim()) {
    return !required
  }
  const z = Number(value)
  return Number.isFinite(z) && z >= 80 && z <= 10000
}

// A tap is measured from the edge of the preview. The centre of the first
// sensor pixel is (0,0), half a pixel inside that edge.
export function sensorPixel(position: number, extent: number, pixels: number) {
  return Math.min(pixels - 1, Math.max(0, (position * pixels) / extent - 0.5))
}

export function previewPixel(pixel: number, extent: number, pixels: number) {
  return ((pixel + 0.5) * extent) / pixels
}

export function moveTarget(
  target: SceneHold["pixel"] | undefined,
  key: string,
  { width, height }: FrameDimensions,
  reflected: boolean,
  coarse: boolean
): SceneHold["pixel"] | undefined {
  const center: SceneHold["pixel"] = [(width - 1) / 2, (height - 1) / 2]
  if (key === "Enter" || key === " ") {
    return center
  }
  const step = coarse ? 5 : 0.25
  const dx = reflected ? -step : step
  const [x, y] = target ?? center
  switch (key) {
    case "ArrowLeft":
      return [Math.min(width - 1, Math.max(0, x - dx)), y]
    case "ArrowRight":
      return [Math.min(width - 1, Math.max(0, x + dx)), y]
    case "ArrowUp":
      return [x, Math.max(0, y - step)]
    case "ArrowDown":
      return [x, Math.min(height - 1, y + step)]
  }
}

export function checkSummary(rig: SceneRig) {
  if (rig.worstDegrees == null) {
    return ""
  }
  const angle = rig.worstDegrees.toFixed(3) + "°"
  if (rig.depthRelativeWorst == null) {
    return angle
  }
  return angle + " · depth " + (rig.depthRelativeWorst * 100).toFixed(1) + "%"
}

export function depthDetails(rig: SceneRig) {
  if (!rig.depthChecks?.length) {
    return ""
  }
  const sorted = [...rig.depthChecks].sort((a, b) => a.targetMm - b.targetMm)
  const limits = sorted.length > 2 ? [sorted[0], sorted.at(-1)!] : sorted
  const rows = limits.map(
    ({ targetMm, medianMm, reported, frames, worstDegrees }) => {
      const value =
        medianMm === null ? "uncertain" : Math.round(medianMm) + " mm"
      return (
        targetMm +
        " mm → " +
        value +
        " · " +
        reported +
        "/" +
        frames +
        " frames · " +
        worstDegrees.toFixed(3) +
        "° worst."
      )
    }
  )
  let label = "Target → median distance."
  if (sorted.length > 2) {
    label = "Nearest and farthest targets → median distance."
  }
  return [label, ...rows].join("\n")
}
