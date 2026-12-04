import type {
  ScreenSurfaceGaze,
  ScreenSurfaceLayout,
} from "./marker-detector.types"

export type ScreenCalibrationMarkerProps = { capturing: boolean }
export type ScreenGazeDisplayProps = {
  layout: ScreenSurfaceLayout | null
  brightness?: readonly number[]
  onLayout: (layout: ScreenSurfaceLayout) => void
  onClose: () => void
  gaze: ScreenSurfaceGaze | null
  verified: boolean
  status: string
}
