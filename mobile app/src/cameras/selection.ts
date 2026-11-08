export function appendCameraId(currentIds: string[], sourceId: string): string[] {
  return currentIds.includes(sourceId) ? currentIds : [...currentIds, sourceId]
}

export function uniqueCameraIds(sourceIds: string[]): string[] {
  return [...new Set(sourceIds)]
}
