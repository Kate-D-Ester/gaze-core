import { useState } from "react"
import { EyeButtonStyles, EyeFieldStyles } from "../tracking-ui/control-styles"
import { ROLE_LABELS } from "./rig-profile"
import { wireFixtureFaces } from "./rig-setup-measurements"
import type { RigFixtureProps, WireEyeCard } from "./rig-setup.types"

const sceneFields = [
  [
    "hubToHousingMm",
    "Y center to ESP housing edge",
    "C to front housing edge (mm)",
  ],
  [
    "housingToTMm",
    "ESP housing edge to T center",
    "Same edge to T center (mm)",
  ],
  ["heightMm", "ESP card center height", "Grid center above wire plane (mm)"],
] as const
const eyeFields = [
  ["distanceMm", "branch distance", "C to grid center along branch (mm)"],
  ["angleDeg", "branch angle", "Signed branch angle from ESP leg (°)"],
  ["heightMm", "card center height", "Grid center above wire plane (mm)"],
] as const
const eyeRoles = ["left", "right"] as const
const mm = (reading: FormDataEntryValue | null) =>
  typeof reading === "string" && reading.trim() ? Number(reading) : NaN

export function WireFixtureMeasurements({
  boards,
  initialWire,
  onDone,
}: RigFixtureProps) {
  const [swivel, setSwivel] = useState({
    left: initialWire?.left.cameraSide === "swivel",
    right: initialWire?.right.cameraSide === "swivel",
  })
  const [error, setError] = useState("")

  return (
    <form
      className="grid gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const eye = (role: "left" | "right"): WireEyeCard => ({
          distanceMm: mm(data.get(role + "distanceMm")),
          angleDeg: mm(data.get(role + "angleDeg")),
          heightMm: mm(data.get(role + "heightMm")),
          tiltDeg: mm(data.get(role + "tiltDeg")),
          edgeDeg: swivel[role] ? mm(data.get(role + "edgeDeg")) : undefined,
          cameraSide: data.get(
            role + "cameraSide"
          ) as WireEyeCard["cameraSide"],
        })
        const geometry = {
          scene: {
            hubToHousingMm: mm(data.get("hubToHousingMm")),
            housingToTMm: mm(data.get("housingToTMm")),
            heightMm: mm(data.get("heightMm")),
            offsetMm: mm(data.get("offsetMm")),
          },
          left: eye("left"),
          right: eye("right"),
        }
        try {
          onDone(wireFixtureFaces(boards, geometry), geometry)
        } catch (issue) {
          setError(
            issue instanceof Error
              ? issue.message
              : "Check the wire measurements."
          )
        }
      }}
    >
      <p>
        Lay the wire flat. Mark the shared Y center <strong>C</strong> and the
        forward ESP leg. Center each eye grid above its branch. Keep O to X
        level. Measure to the printed surface, including any cardboard offset.
        If a center is off its branch or the top edge slopes, use measured
        corners.
      </p>
      <fieldset className="grid gap-2 rounded-md border border-[var(--line)] p-3">
        <legend className="px-1 font-medium">ESP T-joint</legend>
        <p className="text-xs">
          Measure both offsets parallel to the ESP leg. Use the same front edge
          of the ESP housing for both. Enter a minus sign for the first offset
          if that edge is behind C. Measure grid-center height from the wire
          plane.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {sceneFields.map(([key, label, text]) => (
            <label className={EyeFieldStyles} key={key}>
              {text}
              <input
                aria-label={label}
                name={key}
                type="number"
                step="any"
                defaultValue={initialWire?.scene[key] ?? ""}
              />
            </label>
          ))}
        </div>
        <label className={EyeFieldStyles}>
          Scene grid offset along the crossbar (mm). From the T looking back
          toward C, right is positive.
          <input
            type="number"
            step="any"
            name="offsetMm"
            defaultValue={initialWire?.scene.offsetMm ?? 0}
            required
          />
        </label>
      </fieldset>
      <p className="text-xs">
        Stand at FRONT, looking back toward C. On the top view, measure each
        branch angle from the forward ESP leg. Angles toward your right are
        positive and angles toward your left are negative.
      </p>
      {eyeRoles.map((role) => (
        <fieldset
          key={role}
          className="grid gap-2 rounded-md border border-[var(--line)] p-3"
        >
          <legend className="px-1 font-medium">
            {ROLE_LABELS[role]} straight branch
          </legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {eyeFields.map(([key, label, text]) => (
              <label className={EyeFieldStyles} key={key}>
                {text}
                <input
                  aria-label={ROLE_LABELS[role] + " " + label}
                  name={role + key}
                  type="number"
                  step="any"
                  defaultValue={initialWire?.[role][key] ?? ""}
                />
              </label>
            ))}
          </div>
          <label className={EyeFieldStyles}>
            Looking from C toward the branch tip, which side faces the camera?
            For a turned card, choose the measured edge angle.
            <select
              aria-label={ROLE_LABELS[role] + " camera side of wire"}
              name={role + "cameraSide"}
              onChange={(event) =>
                setSwivel((old) => ({
                  ...old,
                  [role]: event.target.value === "swivel",
                }))
              }
              defaultValue={initialWire?.[role].cameraSide ?? ""}
            >
              <option value="">Choose a side</option>
              <option value="left">Left side of the wire</option>
              <option value="right">Right side of the wire</option>
              <option value="swivel">Turned card · use O to X angle</option>
            </select>
          </label>
          {swivel[role] && (
            <label className={EyeFieldStyles}>
              Top view · signed direction of O to X from the ESP leg (°)
              <input
                type="number"
                step="any"
                name={role + "edgeDeg"}
                defaultValue={initialWire?.[role].edgeDeg}
              />
            </label>
          )}
          <label className={EyeFieldStyles}>
            Card tilt from upright (°). Positive when the printed face points
            down toward a lower camera.
            <input
              type="number"
              step="any"
              min="-90"
              max="90"
              name={role + "tiltDeg"}
              defaultValue={initialWire?.[role].tiltDeg ?? 0}
            />
          </label>
        </fieldset>
      ))}
      <p className="text-xs">
        The housing-edge readings locate the ESP card on the wire. Camera
        alignment is calculated from the three images after the lens steps.
      </p>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className={EyeButtonStyles}>
        Use wire measurements
      </button>
    </form>
  )
}
