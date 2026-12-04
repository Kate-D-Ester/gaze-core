import { CircleDot, Hand, Pointer } from "lucide-react"
import {
  EyeButtonStyles,
  EyeSourceTypeStyles,
} from "../tracking-ui/control-styles"
import { SceneCalibrationMethodsStyles } from "../tracking-ui/scene-styles"
import type { CalibrationMethodControlsProps } from "./calibration-method-controls.types"
import { rememberCalibrationMethod } from "./calibration-preferences"
const METHODS = [
  {
    value: "hand",
    label: "Hand",
    icon: Hand,
    help: "Use five fingertip positions at one distance. Choose calibration across distances to try 3D with both eyes.",
  },
  {
    value: "marker",
    label: "Card",
    icon: CircleDot,
    help: "Five points. Look at the red center while you move your head and pause at the center and four corners.",
  },
  {
    value: "one-point",
    label: "One point",
    icon: Pointer,
    help: "Look at your fingertip and press Space once. Starts an estimate or shifts an existing mapping.",
  },
] as const
export function CalibrationMethodControls({
  value,
  disabled,
  onChange,
}: CalibrationMethodControlsProps) {
  return (
    <div
      className={`scene-calibration-methods ${SceneCalibrationMethodsStyles} eye-source-type ${EyeSourceTypeStyles}`}
      role="radiogroup"
      aria-label="Calibration method"
    >
      {METHODS.map(({ value: method, label, icon: Icon, help }) => (
        <button
          key={method}
          type="button"
          className={`eye-button ${EyeButtonStyles} secondary`}
          role="radio"
          data-calibration-shortcut
          aria-checked={value === method}
          aria-label={`${label} calibration`}
          title={help}
          data-tooltip={help}
          disabled={disabled}
          onClick={() => {
            onChange(method)
            rememberCalibrationMethod(method)
          }}
        >
          <Icon size={17} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  )
}
