export type CameraMode = "both" | "head" | "eyes"

export type CameraControlProps = {
  mode: CameraMode
  onChange: (mode: CameraMode) => void
}
