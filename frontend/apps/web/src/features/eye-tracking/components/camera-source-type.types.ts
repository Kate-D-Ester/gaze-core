import type { FrameDimensions } from "../eye-tracking.types"

export type CameraSourceTypeProps = {
  value: "usb" | "network"
  onChange: (value: "usb" | "network") => void
  label?: string
}
export type CameraResolutionControlsProps = {
  label: string
  track?: MediaStreamTrack | null
  dimensions?: FrameDimensions | null
  network?: boolean
  disabled?: boolean
  onApplied?: () => void
}

export type CameraResolutionPickerProps = Pick<
  CameraResolutionControlsProps,
  "label" | "onApplied"
> & {
  disabled: boolean
  track: MediaStreamTrack
}
