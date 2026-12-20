import type {
  Point,
  RemoteObservation,
  RemoteCalibration,
} from "./remote-eye-tracking.types"
export type PreviewOutput = {
  point: Point | null
  quality: number
  timestamp: number
}
export type PreviewAccount = { id: string; label: string }
export type PreviewRuntime = (
  | { desktop: true; ticket: () => Promise<string>; endpoint: string }
  | { desktop: false; ticket?: () => Promise<string>; endpoint?: string }
) & {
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
export type ServerReading = {
  model: RemoteCalibration
  observation: RemoteObservation
  point: Point | null
  epoch: number
}
export type ServerFrame = Pick<ServerReading, "observation" | "epoch">
