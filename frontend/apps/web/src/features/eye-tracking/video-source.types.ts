export type VideoReadyOptions = {
  timeoutMs?: number
}
export type CameraTrackCapabilities = MediaTrackCapabilities & {
  resizeMode?: string[]
}

export type CameraTrackSettings = MediaTrackSettings & { resizeMode?: string }
