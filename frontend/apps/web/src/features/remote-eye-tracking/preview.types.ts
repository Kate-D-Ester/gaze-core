import type {
  Point,
  RemoteObservation,
  RemoteCalibration,
} from "./remote-eye-tracking.types"
export type PreviewOutput = {
  size?: import("../gaze-bubble/bubble-size").BubbleSize
  point: Point | null
  motion?: import("../gaze-bubble/gaze-bubble.types").GazeBubbleSample["motion"]
  quality: number
  timestamp: number
}
export type ApiKeyChoice = { id: string; name: string | null }
export type PreviewAccount = { id: string; label: string }
export type PreviewRuntime = (
  | {
      desktop: true
      ticket: (publishTo?: string) => Promise<string>
      endpoint: string
    }
  | { desktop: false; ticket?: () => Promise<string>; endpoint?: string }
) & {
  openDashboard?: () => void
  captureDisplay?: () => void
  keys?: () => Promise<ApiKeyChoice[]>
  account?: PreviewAccount
  phone?: "android" | "ios"
  onStop?: () => void
  unauthorized?: () => void
  clock?: {
    request: (callback: () => void) => number
    cancel: (id: number) => void
  }
  publish?: (output: PreviewOutput) => void
  busy?: (active: boolean) => void
}
export type DisplayCorrection = {
  alignment:
    | import("../tracking-calibration/session-alignment.types").SessionAlignment
    | null
  offset: Point
}
export type ServerSample = RemoteObservation & { servicePoint: Point | null }
export type ServerReading = {
  maxAgeMs: number
  calibrated: Point | null
  display?: DisplayCorrection
  before?: Point | null
  model: RemoteCalibration
  observation: RemoteObservation
  point: Point | null
  epoch: number
}
export type ServerFrame = Pick<
  ServerReading,
  "observation" | "epoch" | "display"
> & { validating?: boolean }
