import type { CalibrationMethod } from "./scene.types"

export type CalibrationMethodControlsProps = {
  value: CalibrationMethod
  disabled?: boolean
  binocular?: boolean
  onChange: (value: CalibrationMethod) => void
}
