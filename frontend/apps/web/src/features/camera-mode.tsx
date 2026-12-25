import type { CameraMode, CameraControlProps } from "./camera-mode.types"

export function CameraControl({ mode, onChange }: CameraControlProps) {
  return (
    <label>
      Camera
      <select
        aria-label="Camera movement"
        value={mode}
        onChange={(event) => onChange(event.target.value as CameraMode)}
      >
        <option value="both">Head + eyes</option>
        <option value="head">Head only</option>
        <option value="eyes">Eyes only</option>
      </select>
    </label>
  )
}
