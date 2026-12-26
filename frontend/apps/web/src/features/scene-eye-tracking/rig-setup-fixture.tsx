import { useState } from "react"
import { EyeButtonStyles, EyeFieldStyles } from "../tracking-ui/control-styles"
import { RIG_ROLES, ROLE_LABELS } from "./rig-profile"
import type { RigFace, RigRole } from "./rig-vision"
import { WireFixtureMeasurements } from "./rig-setup-wire"
import type {
  FaceEntry,
  PlacementDrawingProps,
  RigFixtureProps,
} from "./rig-setup.types"
import {
  faceMeasurementIssue,
  parseRigFace,
  parseRigPoint,
} from "./rig-setup-measurements"

const corners = ["origin", "xCorner", "yCorner"] as const
const names = {
  origin: "O · top left",
  xCorner: "X · top right",
  yCorner: "Y · bottom left",
}
const marks = { origin: "O", xCorner: "X", yCorner: "Y" }
const colours = { origin: "#e6a548", xCorner: "#df817b", yCorner: "#97acf1" }
const blank: FaceEntry = { origin: ",,", xCorner: ",,", yCorner: ",," }

function PlacementDrawing({ entry }: PlacementDrawingProps) {
  const points = corners.map((c) => parseRigPoint(entry[c]))
  const extent = Math.max(
    1,
    ...points.flatMap((p) => (p ? p.map(Math.abs) : []))
  )
  return (
    <svg
      viewBox="0 0 370 148"
      className="w-full max-w-lg"
      role="img"
      aria-label="Front and top views of measured corners relative to the fixture center C"
    >
      {[1, 2].map((axis, index) => {
        const cx = 92 + index * 185
        const cy = 79
        const sign = axis === 1 ? -1 : 1
        const project = (p: number[]) => [
          cx + (54 * p[0]) / extent,
          cy + (sign * 54 * p[axis]) / extent,
        ]
        const plotted = points.flatMap((p) => (p ? [project(p)] : []))
        return (
          <g key={axis}>
            <text
              x={cx}
              y="13"
              fill="currentColor"
              fontSize="11"
              textAnchor="middle"
            >
              {axis === 1 ? "FRONT · height" : "TOP · depth"}
            </text>
            <path
              d={`M${cx - 65} ${cy}h130m-65 -57v114`}
              stroke="currentColor"
              opacity=".45"
            />
            <text x={cx + 57} y={cy - 5} fill="currentColor" fontSize="10">
              +X
            </text>
            <text
              x={cx + 5}
              y={cy + sign * 53}
              fill="currentColor"
              fontSize="10"
            >
              {axis === 1 ? "+Y" : "+Z"}
            </text>
            <circle cx={cx} cy={cy} r="3" fill="currentColor" />
            <text x={cx - 11} y={cy + 13} fill="currentColor" fontSize="10">
              C
            </text>
            {plotted.length === 3 && (
              <path
                d={`M${plotted[1].join(" ")}L${plotted[0].join(" ")}L${plotted[2].join(" ")}`}
                fill="none"
                stroke="#a08d80"
                strokeWidth="2"
              />
            )}
            {points.map((p, i) => {
              if (!p) {
                return null
              }
              const [x, y] = project(p)
              return (
                <g key={i} fill={colours[corners[i]]}>
                  <path
                    d={`M${cx} ${cy}H${x}V${y}`}
                    fill="none"
                    stroke={colours[corners[i]]}
                    strokeDasharray="2 3"
                    opacity=".6"
                  />
                  <circle cx={x} cy={y} r="3" />
                  <text x={x + 4} y={y - 4} fontSize="11">
                    {marks[corners[i]]}
                  </text>
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}
export function RigFixtureMeasurements(props: RigFixtureProps) {
  const [mode, setMode] = useState(
    props.initialFaces && !props.initialWire ? "corners" : "wire"
  )
  return (
    <div className="grid gap-3">
      <label className={EyeFieldStyles}>
        Fixture layout
        <select value={mode} onChange={(event) => setMode(event.target.value)}>
          <option value="wire">Wire Y · one ESP T-joint</option>
          <option value="corners">Measure each card corner</option>
        </select>
      </label>
      {mode === "wire" ? (
        <WireFixtureMeasurements {...props} />
      ) : (
        <CornerFixtureMeasurements {...props} />
      )}
    </div>
  )
}

function CornerFixtureMeasurements({
  boards,
  initialFaces,
  onDone,
}: RigFixtureProps) {
  const [entries, setEntries] = useState<Record<RigRole, FaceEntry>>(
    () =>
      Object.fromEntries(
        RIG_ROLES.map((role) => [
          role,
          initialFaces
            ? Object.fromEntries(
                corners.map((c) => [c, initialFaces[role][c].join(",")])
              )
            : blank,
        ])
      ) as Record<RigRole, FaceEntry>
  )
  const [active, setActive] = useState<RigRole>("left")
  const [errors, setErrors] = useState(false)
  const board = boards[active]
  const entry = entries[active]
  const issue = faceMeasurementIssue(board, parseRigFace(entry))
  function advance() {
    const faces = Object.fromEntries(
      RIG_ROLES.map((r) => [r, parseRigFace(entries[r])])
    ) as Record<RigRole, RigFace | null>
    const first = RIG_ROLES.find((r) =>
      faceMeasurementIssue(boards[r], faces[r])
    )
    if (first) {
      setActive(first)
      setErrors(true)
      return
    }
    onDone(faces as Record<RigRole, RigFace>)
  }
  return (
    <div className="grid gap-3">
      <h4 className="font-semibold">Measure the three fixed faces</h4>
      <p>
        Use this for fixtures with tilted, raised or offset targets that the
        wire measurements cannot describe. Keep all three target faces visible
        together and rigid relative to each other.
      </p>
      <p>
        Mark the Y junction or a fixed point on the block as center C. Mark
        FRONT on the scene end. Stand there looking back at C. Measure right
        (+X), up (+Y) and toward you (+Z) from C in millimetres. Use minus signs
        in the opposite directions. A ruler and a square help measure the
        perpendicular offsets.
      </p>
      <div className="flex flex-wrap gap-2">
        {RIG_ROLES.map((r) => (
          <button
            type="button"
            key={r}
            aria-pressed={active === r}
            className={EyeButtonStyles}
            onClick={() => {
              setActive(r)
              setErrors(false)
            }}
          >
            {ROLE_LABELS[r]} face
            {!faceMeasurementIssue(boards[r], parseRigFace(entries[r]))
              ? " ✓"
              : ""}
          </button>
        ))}
      </div>
      <fieldset className="rounded-md border border-[var(--line)] p-3">
        <legend>{ROLE_LABELS[active]} face</legend>
        <p>
          Use the three corners of the <strong>pattern</strong>. Read O, X and Y
          from the printed front of the card, even when the card is rotated on
          the fixture.
        </p>
        <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)]">
          <svg
            viewBox="0 0 180 122"
            role="img"
            aria-label="Card front with O at the top left, X at the top right and Y at the bottom left"
          >
            <rect
              x="15"
              y="8"
              width="149"
              height="107"
              fill="white"
              stroke="#8b7668"
              strokeDasharray="3 2"
            />
            <rect
              x="36"
              y="30"
              width="108"
              height="75"
              fill="#ebd8c6"
              stroke="#755d4d"
            />
            <text
              x="90"
              y="70"
              textAnchor="middle"
              fill="#473326"
              fontSize="12"
            >
              {ROLE_LABELS[active]}
            </text>
            {[
              [36, 30],
              [144, 30],
              [36, 105],
            ].map(([x, y], i) => (
              <g key={i}>
                <circle cx={x} cy={y} r="4" fill={colours[corners[i]]} />
                <text
                  x={x - 3}
                  y={i === 2 ? y - 7 : y - 8}
                  fill="#3a2c26"
                  fontSize="12"
                  fontWeight="700"
                >
                  {marks[corners[i]]}
                </text>
              </g>
            ))}
          </svg>
          <PlacementDrawing entry={entry} />
        </div>
        <table className="w-full table-fixed text-left text-xs">
          <thead>
            <tr>
              <th>Corner</th>
              {["X · right", "Y · height", "Z · depth"].map((value) => (
                <th key={value}>{value} (mm)</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {corners.map((c) => (
              <tr key={c}>
                <th scope="row" style={{ color: colours[c] }}>
                  {names[c]}
                </th>
                {entry[c].split(",").map((v, i) => (
                  <td key={i} className="px-1">
                    <label className={EyeFieldStyles}>
                      <input
                        type="number"
                        step="any"
                        value={v}
                        aria-label={`${ROLE_LABELS[active]} ${names[c]} ${["X", "Y", "Z"][i]} mm`}
                        onChange={(e) => {
                          const values = entry[c].split(",")
                          values[i] = e.target.value
                          setEntries({
                            ...entries,
                            [active]: { ...entry, [c]: values.join(",") },
                          })
                        }}
                      />
                    </label>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <small>
          O to X should measure {(board.columns * board.squareMm).toFixed(2)}{" "}
          mm. O to Y should measure {(board.rows * board.squareMm).toFixed(2)}{" "}
          mm.
        </small>
        {errors && issue && <p role="alert">{issue}</p>}
      </fieldset>
      <button type="button" className={EyeButtonStyles} onClick={advance}>
        Check all faces and continue
      </button>
    </div>
  )
}
