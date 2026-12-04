import type { MarkerObservation } from "./marker-detector"
import type { ScreenSurfaceObservation } from "./marker-detector.types"

import type { SceneObservation } from "./scene.types"

export type MarkerTrackerSnapshot = {
  status: "idle" | "loading" | "ready" | "error"
  error: string
  marker: MarkerObservation | null
  surface: ScreenSurfaceObservation | null
  screenHistory: ScreenSurfaceObservation[]
  screenBrightness: readonly number[] | undefined
}

export type MarkerTrackingMode = "calibration" | "screen"

export type MarkerWorkerRequest =
  | { type: "init"; generation: number; mode: MarkerTrackingMode }
  | {
      type: "frame"
      generation: number
      scene: SceneObservation
      bitmap: ImageBitmap
    }

export type MarkerWorkerReply =
  | { type: "ready"; generation: number }
  | { type: "error"; generation: number; error: string }
  | { type: "result"; generation: number; marker: MarkerObservation }
  | { type: "surface"; generation: number; surface: ScreenSurfaceObservation }
