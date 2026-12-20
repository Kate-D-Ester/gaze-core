import { remotePoseBounds } from "../calibration"
import { Move3D } from "lucide-react"
import { EyeButtonStyles } from "@/features/tracking-ui/control-styles"
import { HEAD_CHECK_MOVEMENTS } from "../head-motion-calibration"
import type { HeadCheckAxis } from "../head-motion-calibration.types"
import {
  RemoteDetailsStyles,
  RemoteFieldStyles,
  RemoteFieldLabelStyles,
  RemoteActionsStyles,
} from "@/features/tracking-ui/remote-styles"
import { degrees } from "./readout-format"
import type {
  CalibratedHeadRangeProps,
  HeadMovementCheckControlsProps,
} from "./calibrated-head-range.types"
export function HeadMovementCheckControls({
  axis,
  changeAxis,
  start,
  disabled,
  result,
  applyCorrection,
  removeCorrection,
}: HeadMovementCheckControlsProps) {
  const measured =
    result?.targets.flatMap((t) => (t.driftPx === null ? [] : [t.driftPx])) ??
    []
  return (
    <details className={RemoteDetailsStyles}>
      <summary>Head movement test</summary>
      <p>
        Keep looking at each dot as you move. The test measures gaze drift in
        pixels. Repeat the same direction at every dot. A correction is offered
        only when it helps on held-out dots. Testing alone never changes your
        map.
      </p>
      {removeCorrection && (
        <button
          type="button"
          className={EyeButtonStyles}
          onClick={removeCorrection}
        >
          Remove movement correction
        </button>
      )}
      <div className={`remote-actions flex-wrap ${RemoteActionsStyles}`}>
        <label className={`remote-field ${RemoteFieldStyles}`}>
          <span className={RemoteFieldLabelStyles}>Movement to test</span>
          <select
            value={axis}
            onChange={(event) =>
              changeAxis(event.target.value as HeadCheckAxis)
            }
          >
            {Object.entries(HEAD_CHECK_MOVEMENTS).map(([key, movement]) => (
              <option key={key} value={key}>
                {movement.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`eye-button ${EyeButtonStyles}`}
          onClick={start}
          disabled={disabled}
        >
          <Move3D size={16} aria-hidden="true" />
          Check head movement
        </button>
      </div>
      {result && (
        <details className={`remote-details ${RemoteDetailsStyles}`} open>
          <summary>
            Last {HEAD_CHECK_MOVEMENTS[result.axis].label.toLowerCase()} check ·{" "}
            {measured.length} of {result.targets.length} dots measured
          </summary>
          {measured.length > 0 && (
            <p>
              Largest shift after holding still ·{" "}
              {Math.round(Math.max(...measured))} px
            </p>
          )}
          <ul>
            {result.targets.map((t) => {
              const [x, y] = t.target
              const location =
                x === 0.5
                  ? "Center"
                  : (y < 0.5 ? "Top " : "Bottom ") +
                    (x < 0.5 ? "left" : "right")
              let message = "Too few usable readings."
              if (t.status === "movement-too-small") {
                message = "Too little movement on this axis."
              }
              if (t.status === "motion-missed") {
                message = "Movement was not captured during the cue."
              }
              if (t.status === "unsteady") {
                message = "Head still moving during a hold."
              }
              if (t.status === "measured") {
                message = `${Math.round(t.driftPx!)} px shift · ${Math.round(t.heldErrorPx!)} px from target after settling · ${Math.round(t.moveP95Px!)} px P95 error during the move.`
              }
              return (
                <li key={location}>
                  <strong>{location}</strong> · {message}{" "}
                  {Math.round(100 * t.validFraction)}% usable.
                </li>
              )
            })}
          </ul>
          {applyCorrection && (
            <button
              type="button"
              className={`primary ${EyeButtonStyles}`}
              onClick={applyCorrection}
            >
              Apply correction and check accuracy
            </button>
          )}
        </details>
      )}
    </details>
  )
}

export function CalibratedHeadRange({ calibration }: CalibratedHeadRangeProps) {
  const bounds = remotePoseBounds(calibration)
  let correctionStatus = "No additional motion correction learned."
  if (calibration.inputKind !== "base-point") {
    correctionStatus =
      "Eye and head features fitted together; accuracy is checked separately."
  }
  if (calibration.headCorrection) {
    correctionStatus =
      "Local motion correction learned; other head positions remain unverified."
  }
  if (calibration.motionFit) {
    correctionStatus =
      "Motion hold fitted with the gaze grid; other head positions remain unverified."
  }
  if (calibration.motionFit?.movingReadout) {
    correctionStatus =
      "Gaze adjusts to each frame’s head position within the range captured during setup."
  }
  if (calibration.webcamGeometry || calibration.webcamDirection) {
    correctionStatus =
      "Automatic head compensation uses both eyes and the current head position. The range below comes from the setup dots."
    const readouts = [
      calibration.webcamGeometry,
      calibration.webcamDirection,
    ].filter((readout) => readout !== undefined)
    if (readouts.every((readout) => readout.axis === "horizontal")) {
      correctionStatus = calibration.webcamPitch
        ? "Horizontal gaze uses automatic head compensation. Vertical gaze can also adjust for head pitch while you face the camera."
        : "Horizontal gaze uses automatic head compensation. Vertical gaze uses the appearance estimate."
    } else if (readouts.every((readout) => readout.axis === "vertical")) {
      correctionStatus =
        "Vertical gaze uses automatic head compensation. Horizontal gaze uses the appearance estimate."
    }
  }
  if (calibration.headCorrection?.screenGradient) {
    correctionStatus =
      "Head correction varies across the screen. Use Check head movement to measure drift."
  }
  return (
    <details className={`remote-details ${RemoteDetailsStyles}`}>
      <summary aria-label="Calibrated head range">
        <Move3D size={16} />
        Head range
      </summary>
      <p>{correctionStatus}</p>
      {calibration.poseKind === "face" && (
        <p>
          Yaw {degrees(bounds.min[0]!)}–{degrees(bounds.max[0]!)} · Pitch{" "}
          {degrees(bounds.min[1]!)}–{degrees(bounds.max[1]!)}
        </p>
      )}
      <p>
        X {(bounds.min[3]! * 100).toFixed(0)}–
        {(bounds.max[3]! * 100).toFixed(0)}% · Y{" "}
        {(bounds.min[4]! * 100).toFixed(0)}–{(bounds.max[4]! * 100).toFixed(0)}%
      </p>
      <p>
        Scale {(Math.exp(bounds.min[5]!) * 100).toFixed(1)}–
        {(Math.exp(bounds.max[5]!) * 100).toFixed(1)}%
      </p>
    </details>
  )
}
