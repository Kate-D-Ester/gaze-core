"use client"

import { useEffect, useRef, useState } from "react"
import { EyeButtonStyles } from "../tracking-ui/control-styles"
import { RigBoardTool } from "./rig-setup-board"
import { RigScreenCalibration } from "./rig-screen-calibration"
import { wearerBoard, wearerCards, usePreparedSquare } from "./rig-wearer-cards"
export { WearerCardKit } from "./rig-wearer-cards"
import { fitWearerHold, validateWearerHold } from "./rig-wearer"
import { collectWearerHold } from "./rig-wearer-capture"
import type {
  RigWearerProps,
  RigWearerValidation,
  WearerFit,
} from "./rig-wearer.types"

export function RigWearer(props: RigWearerProps) {
  const [screen, setScreen] = useState(false)
  const [paper, setPaper] = useState(false)
  return (
    <section className="grid gap-3" aria-label="Wearer setup">
      <p className="text-sm">
        Look at the center dot, then follow it up and right for a quick check.
        Keep your head still.
      </p>
      <button
        type="button"
        className={`eye-button ${EyeButtonStyles} primary`}
        disabled={props.disabled || paper || !props.camera}
        onClick={() => setScreen(true)}
      >
        Open screen card
      </button>
      {screen && props.camera && !props.disabled && (
        <RigScreenCalibration
          {...props}
          camera={props.camera}
          onClose={() => setScreen(false)}
        />
      )}
      <details
        onToggle={(event) => setPaper(event.currentTarget.open)}
        className="text-sm"
      >
        <summary className="cursor-pointer py-1">
          Use two measured cards instead
        </summary>
        <PrintedWearer
          key={String(paper)}
          {...props}
          disabled={props.disabled || screen}
        />
      </details>
    </section>
  )
}

function PrintedWearer({
  profile,
  readSample,
  onVerified,
  onReset,
  disabled = false,
}: RigWearerProps) {
  const [fit, setFit] = useState<WearerFit | null>(null)
  const [board, setBoard] = useState(() => wearerBoard("wearer-first"))
  const [check, setCheck] = useState<RigWearerValidation | null>(null)
  const role = fit ? "wearer-second" : "wearer-first"
  const preparedSquare = usePreparedSquare(role)
  const [boardRevision, setBoardRevision] = useState(0)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const run = useRef<AbortController | null>(null)
  const reader = useRef(readSample)
  useEffect(() => {
    reader.current = readSample
  }, [readSample])
  useEffect(() => () => run.current?.abort(), [profile.id, disabled])

  function cancel() {
    run.current?.abort()
    run.current = null
    setBusy(false)
    setMessage("")
    setError("")
  }

  function restart() {
    cancel()
    onReset()
    setFit(null)
    setCheck(null)
    setBoard(wearerBoard("wearer-first"))
  }

  async function capture() {
    if (disabled || !board.squareMm || run.current) {
      return
    }
    const controller = new AbortController()
    run.current = controller
    if (!fit) {
      onReset()
    }
    setBusy(true)
    setMessage("")
    setError("")
    try {
      const samples = await collectWearerHold(
        () => reader.current(),
        board,
        profile.lenses.scene,
        fit?.lastFrame ?? null,
        controller.signal,
        setMessage
      )
      controller.signal.throwIfAborted()
      if (fit) {
        const result = validateWearerHold(fit, samples)
        if (!result.ok) {
          throw new Error(result.reason)
        }
        onVerified(fit.model, result.value)
        setCheck(result.value)
      } else {
        const result = fitWearerHold(profile, samples)
        if (!result.ok) {
          throw new Error(result.reason)
        }
        setFit(result.value)
        // A second printout or window can have a different physical scale.
        setBoard(wearerBoard("wearer-second"))
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(
          e instanceof Error
            ? e.message
            : "Could not capture the dot. Try again."
        )
      }
    } finally {
      if (run.current === controller) {
        run.current = null
        setBusy(false)
        setMessage("")
      }
    }
  }

  const buttonStyle = `eye-button ${EyeButtonStyles}`
  if (check) {
    return (
      <section className="grid gap-3" aria-label="Wearer calibration result">
        <h3 className="text-sm font-semibold">Wearer check passed</h3>
        <p role="status" className="text-xs">
          Second dot · Left {check.leftAngularRmsDegrees.toFixed(1)}° · Right{" "}
          {check.rightAngularRmsDegrees.toFixed(1)}° · Scene{" "}
          {check.pixelRms.toFixed(1)} px RMS
        </p>
        <button
          type="button"
          className={`${buttonStyle} secondary`}
          onClick={restart}
          disabled={disabled}
        >
          Calibrate another wearer
        </button>
      </section>
    )
  }
  const targetLabel = wearerCards[role]
  return (
    <section className="grid gap-3" aria-label="Two-dot wearer calibration">
      <h3 className="text-sm font-semibold">{targetLabel}</h3>
      <p className="text-xs leading-relaxed">
        {fit
          ? "Move the second dot at least 8° sideways in the scene (about 9 cm at 60 cm), or turn your head that far. Measure this card and look at its red center for the independent check."
          : "Place the measured card near the middle of the scene. Look at its red center and hold your head and the card steady to align each eye."}
      </p>
      {preparedSquare > 0 && !board.squareMm && (
        <button
          type="button"
          className={`${buttonStyle} secondary`}
          disabled={disabled || busy}
          onClick={() => {
            setBoard(wearerBoard(role, preparedSquare))
            setBoardRevision((n) => n + 1)
          }}
        >
          Use the same prepared card · {Number(preparedSquare.toFixed(3))} mm
          square
        </button>
      )}
      <RigBoardTool
        key={role + "-" + boardRevision}
        label={fit ? "Second dot card" : "First dot card"}
        board={board}
        onChange={setBoard}
        disabled={disabled || busy}
      />
      {error && (
        <p role="alert" className="text-xs">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {busy ? (
          <button
            type="button"
            className={`${buttonStyle} secondary`}
            onClick={cancel}
          >
            Cancel capture
          </button>
        ) : (
          <button
            type="button"
            disabled={disabled || board.squareMm <= 0}
            className={`${buttonStyle} primary`}
            onClick={() => void capture()}
          >
            {fit ? "Check second dot" : "Capture first dot"}
          </button>
        )}
        {fit && !busy && (
          <button
            type="button"
            className={`${buttonStyle} secondary`}
            onClick={restart}
            disabled={disabled}
          >
            Refit first dot
          </button>
        )}
      </div>
    </section>
  )
}
