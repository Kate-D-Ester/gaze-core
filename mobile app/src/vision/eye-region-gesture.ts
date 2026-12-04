import type { EyeObservation } from "../cameras/types"

type Region = NonNullable<EyeObservation["roi"]>
type Point = { x: number; y: number }
type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw"

export type EyeRegionViewport = {
  frameWidth: number
  frameHeight: number
  previewWidth: number
  previewHeight: number
}

export const EYE_REGION_HANDLES: Record<Handle, [number, number]> = {
  nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5],
  se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5],
}
const MIN_SIZE = 24
const HANDLE_RADIUS = 18
const DRAG_THRESHOLD = 3

export function beginEyeRegionDrag(
  region: Region,
  viewport: EyeRegionViewport,
  location: Point,
  finger: Point,
) {
  const { frameWidth, frameHeight, previewWidth, previewHeight } = viewport
  const scaleX = frameWidth / previewWidth
  const scaleY = frameHeight / previewHeight
  const start = { x: location.x * scaleX, y: location.y * scaleY }
  let handle: Handle | undefined
  let nearest = HANDLE_RADIUS
  for (const [key, [x, y]] of Object.entries(EYE_REGION_HANDLES) as [Handle, [number, number]][]) {
    const distance = Math.hypot(
      location.x - (region.x + region.width * x) / scaleX,
      location.y - (region.y + region.height * y) / scaleY,
    )
    if (distance < nearest) {
      nearest = distance
      handle = key
    }
  }
  const inside = start.x >= region.x && start.x <= region.x + region.width
    && start.y >= region.y && start.y <= region.y + region.height
  return { region, viewport, start, finger, handle, inside }
}

export function updateEyeRegionDrag(
  drag: ReturnType<typeof beginEyeRegionDrag>,
  viewport: EyeRegionViewport,
  finger: Point,
): Region | null {
  const { frameWidth, frameHeight, previewWidth, previewHeight } = viewport
  if (frameWidth !== drag.viewport.frameWidth || frameHeight !== drag.viewport.frameHeight
    || previewWidth !== drag.viewport.previewWidth || previewHeight !== drag.viewport.previewHeight) return null

  // Use the touch origin in page coordinates. The crop can move freely beneath it.
  const x = finger.x - drag.finger.x
  const y = finger.y - drag.finger.y
  if (Math.hypot(x, y) < DRAG_THRESHOLD) return null
  const dx = x * frameWidth / previewWidth
  const dy = y * frameHeight / previewHeight
  const minWidth = Math.min(MIN_SIZE, frameWidth)
  const minHeight = Math.min(MIN_SIZE, frameHeight)
  const { region, handle, start } = drag

  if (handle) {
    let left = region.x
    let top = region.y
    let right = left + region.width
    let bottom = top + region.height
    if (handle.includes("w")) left = clampPixel(left + dx, 0, right - minWidth)
    if (handle.includes("e")) right = clampPixel(right + dx, left + minWidth, frameWidth)
    if (handle.includes("n")) top = clampPixel(top + dy, 0, bottom - minHeight)
    if (handle.includes("s")) bottom = clampPixel(bottom + dy, top + minHeight, frameHeight)
    return { x: left, y: top, width: right - left, height: bottom - top }
  }
  if (drag.inside) {
    return {
      x: clampPixel(region.x + dx, 0, frameWidth - region.width),
      y: clampPixel(region.y + dy, 0, frameHeight - region.height),
      width: region.width,
      height: region.height,
    }
  }
  const endX = clampPixel(start.x + dx, 0, frameWidth)
  const endY = clampPixel(start.y + dy, 0, frameHeight)
  const width = clampPixel(Math.abs(endX - start.x), minWidth, frameWidth)
  const height = clampPixel(Math.abs(endY - start.y), minHeight, frameHeight)
  return {
    x: clampPixel(Math.min(start.x, endX), 0, frameWidth - width),
    y: clampPixel(Math.min(start.y, endY), 0, frameHeight - height),
    width,
    height,
  }
}

function clampPixel(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, Math.round(value)))
}
