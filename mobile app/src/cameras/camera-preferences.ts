import type { CameraSource } from "./types"

/** USB device IDs are reassigned on replug; labels can only identify a unique model. */
export function savedCameraKey(source: CameraSource): string {
  return source.kind === "uvc" ? `uvc-label:${source.label}` : `${source.kind}-id:${source.id}`
}

export function matchSavedCamera(key: string, sources: CameraSource[]): CameraSource | undefined {
  const matches = sources.filter((source) => savedCameraKey(source) === key)
  return matches.length === 1 ? matches[0] : undefined
}
