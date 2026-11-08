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
