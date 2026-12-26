import { useId, useState } from "react"
import { EyeButtonStyles, EyeFieldStyles } from "../tracking-ui/control-styles"
import { boardSquareMm } from "./rig-setup-measurements"
import {
  DEFAULT_EYE_SQUARE_MM,
  DEFAULT_SCENE_SQUARE_MM,
} from "./calibration-card-sizes"
import type { BoardSpan, BoardToolProps, BoardUnit } from "./rig-setup.types"

export function RigBoardTool({
  board,
  label,
  onChange,
  nominalSquareMm,
  disabled = false,
}: BoardToolProps) {
  const isEyeCard = board.role === "left" || board.role === "right"
  const defaultSize = isEyeCard
    ? DEFAULT_EYE_SQUARE_MM
    : DEFAULT_SCENE_SQUARE_MM
  const [nominal, setNominal] = useState(
    String(nominalSquareMm ?? (board.squareMm || defaultSize))
  )
  const [span, setSpan] = useState<BoardSpan>(
    board.squareMm > 0 ? "square" : "pattern"
  )
  const [unit, setUnit] = useState<BoardUnit>("mm")
  const [reading, setReading] = useState(
    board.squareMm > 0 ? String(board.squareMm) : ""
  )
  const patternId = useId()
  const { columns, rows } = board
  const apply = (text: string, u: BoardUnit, s: BoardSpan) => {
    setReading(text)
    onChange({ ...board, squareMm: boardSquareMm(Number(text), u, s, columns) })
  }
  const nominalMm = Number(nominal)
  const validSize =
    Number.isFinite(nominalMm) && nominalMm > 0 && nominalMm <= 100
  const screenUrl =
    "/calibration/board?" +
    new URLSearchParams({
      role: board.role ?? "",
      mm: nominal,
      label,
    })
  const measureCaption = {
    square: "One square",
    pattern: `Pattern width · ${columns} squares`,
    card: `Cut card width · ${columns + 2} squares`,
  }[span]
  const ends = { square: [50, 70], pattern: [50, 190], card: [30, 210] }[span]
  return (
    <fieldset
      disabled={disabled}
      className="grid gap-2 rounded-md border border-[var(--line)] p-3"
    >
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <div className="grid items-center gap-3 sm:grid-cols-2">
        <svg
          viewBox="0 0 240 180"
          role="img"
          aria-label={
            label +
            " diagram showing " +
            measureCaption +
            " and pattern corners O, X, Y"
          }
          className="mx-auto w-full max-w-56"
        >
          <defs>
            <pattern
              id={patternId}
              width="40"
              height="40"
              patternUnits="userSpaceOnUse"
              x="50"
              y="40"
            >
              <rect width="40" height="40" fill="#fff" />
              <path d="M0 0h20v20H0z M20 20h20v20H20z" fill="#333333" />
            </pattern>
          </defs>
          <rect
            x="30"
            y="20"
            width="180"
            height="140"
            fill="white"
            stroke="#908276"
            strokeDasharray="3 2"
          />
          <rect
            x="50"
            y="40"
            width="140"
            height="100"
            fill={`url(#${patternId})`}
          />
          <g fill="#3c3027" fontSize="11" fontWeight="bold">
            <text x="40" y="36">
              O
            </text>
            <text x="189" y="36">
              X
            </text>
            <text x="40" y="151">
              Y
            </text>
          </g>
          <path
            d={`M${ends[0]} 21V9m0 5H${ends[1]}m0 -5v12`}
            fill="none"
            stroke="#dd7805"
            strokeWidth="2"
          />
          <text
            x="120"
            y="177"
            fill="currentColor"
            textAnchor="middle"
            fontSize="11"
          >
            {measureCaption}
          </text>
        </svg>
        <div>
          <label className={EyeFieldStyles}>
            Requested square size (mm)
            <input
              type="number"
              min="0.1"
              max="100"
              step="any"
              value={nominal}
              onChange={(e) => {
                setNominal(e.target.value)
                apply("", unit, span)
              }}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <a
              href={validSize && !disabled ? screenUrl : undefined}
              target="_blank"
              rel="noopener"
              aria-disabled={!validSize || disabled}
              className={EyeButtonStyles}
            >
              Open screen board
            </a>
            <a
              href={validSize && !disabled ? screenUrl + "&print=1" : undefined}
              target="_blank"
              rel="noopener"
              aria-disabled={!validSize || disabled}
              className={EyeButtonStyles}
            >
              Print card
            </a>
          </div>
        </div>
      </div>
      <p className="text-xs">
        Print at actual size or open the board on a laptop at fixed zoom. Return
        to this tab to enter the measurement. Remeasure after changing screen,
        zoom, or print size. Measure across the {columns} checker squares for
        the most precise reading. The full card width runs between the dashed
        trim lines.
        {isEyeCard
          ? " Use the largest pattern that stays sharp and fits the eye camera at its normal working distance. The compact fixture PDF includes three sizes for this camera."
          : " Keep the grid facing the scene camera. If the codes look tiny, move the card closer while it stays sharp."}
      </p>
      <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,.7fr)] gap-2">
        <label className={EyeFieldStyles}>
          Measured span
          <select
            aria-label={label + " measured span"}
            value={span}
            onChange={(e) => {
              const s = e.target.value as BoardSpan
              setSpan(s)
              apply("", unit, s)
            }}
          >
            <option value="square">One square</option>
            <option value="pattern">Pattern width</option>
            <option value="card">Full card width</option>
          </select>
        </label>
        <label className={EyeFieldStyles}>
          Actual length
          <input
            aria-label={label + " actual measurement"}
            type="number"
            min="0"
            step="any"
            value={reading}
            onChange={(e) => apply(e.target.value, unit, span)}
          />
        </label>
        <label className={EyeFieldStyles}>
          Unit
          <select
            value={unit}
            onChange={(e) => {
              const u = e.target.value as BoardUnit
              setUnit(u)
              apply(reading, u, span)
            }}
          >
            <option>mm</option>
            <option>cm</option>
            <option>in</option>
          </select>
        </label>
      </div>
      {board.squareMm > 0 && (
        <small>
          Square {Number(board.squareMm.toFixed(3))} mm · pattern{" "}
          {Number((columns * board.squareMm).toFixed(2))} ×{" "}
          {Number((rows * board.squareMm).toFixed(2))} mm · card{" "}
          {Number(((columns + 2) * board.squareMm).toFixed(2))} ×{" "}
          {Number(((rows + 2) * board.squareMm).toFixed(2))} mm
        </small>
      )}
      {!validSize && (
        <p role="alert">Enter a square size greater than 0 and up to 100 mm.</p>
      )}
    </fieldset>
  )
}
