import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react"
import { MarkerTracker } from "./marker-tracker"
import type { MarkerTrackingMode } from "./marker-tracker.types"
import type { SceneCamera } from "./scene-camera"
export function useMarkerTracker(
  camera: SceneCamera,
  enabled: boolean,
  mode: MarkerTrackingMode = "calibration"
) {
  const tracker = useMemo(() => new MarkerTracker(camera), [camera])
  const state = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot)
  useEffect(() => {
    if (enabled) {
      tracker.start(mode)
    }
    return () => tracker.dispose()
  }, [enabled, mode, tracker])
  const retry = useCallback(() => {
    if (enabled) {
      tracker.start(mode)
    }
  }, [enabled, mode, tracker])
  return { ...state, retry }
}
