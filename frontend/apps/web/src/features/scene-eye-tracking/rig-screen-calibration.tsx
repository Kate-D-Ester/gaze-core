"use client"

import { useEffect, useEffectEvent, useRef, useState } from "react"
import { X } from "lucide-react"
import { WearerPinch } from "./rig-pinch"
import { fitWearerHold, validateWearerHold } from "./rig-wearer"
import type { ScreenCardProps, WearerFit, WearerDot } from "./rig-wearer.types"
import { collectWearerHold } from "./rig-wearer-capture"
import { useHandTracker } from "./use-hand-tracker"

export function RigScreenCalibration({
  camera,
  profile,
  readSample,
  onReset,
  onVerified,
  onClose,
}: ScreenCardProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const capture = useRef<AbortController | null>(null)
  const reader = useRef(readSample)
  const [cards, setCards] = useState<Record<WearerDot, ImageData> | null>(null)
  const [fit, setFit] = useState<WearerFit | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [guidance, setGuidance] = useState("")
  const [error, setError] = useState("")
  const [width, setWidth] = useState("")
  const [pinch] = useState(() => new WearerPinch())
  const invalidWidth =
    width !== "" && !(Number(width) > 0 && Number.isFinite(Number(width)))
  const ready = !!cards && !busy && !invalidWidth
  const hands = useHandTracker(camera, ready)
  const active = fit ? "wearer-second" : "wearer-first"

  useEffect(() => {
    reader.current = readSample
  }, [readSample])

  useEffect(() => {
    const panel = dialog.current!
    panel.showModal()
    panel.focus()
    let disposed = false
    async function prepare() {
      try {
        const { renderScreenCard } = await import("./rig-screen-card")
        const first = await renderScreenCard("wearer-first")
        const second = await renderScreenCard("wearer-second")
        if (!disposed) {
          if (!canvas.current?.getContext("2d")) {
            throw new Error(
              "Screen drawing unavailable. Try the printed cards."
            )
          }
          setCards({ "wearer-first": first, "wearer-second": second })
        }
      } catch (cause) {
        if (!disposed) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Cannot prepare the card. Try the printed cards."
          )
        }
      }
    }
    void prepare()
    const cardWidth = () =>
      Math.round(
        (canvas.current?.getBoundingClientRect().width ?? 0) *
          window.devicePixelRatio
      )
    let displayWidth = cardWidth()
    function interrupt(event: Event) {
      const nextWidth = cardWidth()
      const resized = displayWidth !== nextWidth
      displayWidth = nextWidth
      if (!resized && !document.hidden) {
        return
      }
      capture.current?.abort()
      capture.current = null
      setBusy(false)
      setFit(null)
      if (resized) {
        setWidth("")
      }
      setError(
        event.type === "resize"
          ? "The card size changed. Check the width and start again."
          : "Calibration paused. Look at the center and try again."
      )
    }
    window.addEventListener("resize", interrupt)
    document.addEventListener("visibilitychange", interrupt)
    return () => {
      disposed = true
      capture.current?.abort()
      window.removeEventListener("resize", interrupt)
      document.removeEventListener("visibilitychange", interrupt)
      panel.close()
    }
  }, [])

  useEffect(() => {
    if (cards) {
      canvas.current?.getContext("2d")?.putImageData(cards[active], 0, 0)
    }
  }, [cards, active])

  useEffect(() => {
    if (!ready || error || document.hidden) {
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function preview() {
      let hint = ""
      try {
        const { locateScreenDot } = await import("./rig-screen-card")
        if (stopped || capture.current) {
          return
        }
        const frame = reader.current()
        if (frame) {
          await locateScreenDot(frame.image, profile.lenses.scene, active)
        } else {
          hint = "Keep both eyes visible and all three cameras connected."
        }
      } catch (cause) {
        hint =
          cause instanceof Error
            ? cause.message
            : "Keep the entire card in view."
      }
      if (!stopped && !capture.current) {
        setGuidance(hint)
        timer = setTimeout(() => void preview(), 500)
      }
    }
    timer = setTimeout(() => void preview(), 350)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [ready, active, error, profile.lenses.scene])

  async function confirm() {
    if (!ready || capture.current || document.hidden) {
      return
    }
    const controller = new AbortController()
    capture.current = controller
    setBusy(true)
    setGuidance("")
    setError("")
    const collect = (role: WearerDot, previous: WearerFit | null) =>
      collectWearerHold(
        () => reader.current(),
        role,
        profile.lenses.scene,
        previous?.lastFrame ?? null,
        controller.signal,
        setMessage,
        Number(width)
      )
    try {
      let alignment = fit
      if (!alignment) {
        onReset()
        const first = await collect("wearer-first", null)
        controller.signal.throwIfAborted()
        const result = fitWearerHold(profile, first)
        if (!result.ok) {
          throw new Error(result.reason)
        }
        alignment = result.value
        setFit(alignment)
      }
      const second = await collect("wearer-second", alignment)
      controller.signal.throwIfAborted()
      const check = validateWearerHold(alignment, second, true)
      if (!check.ok) {
        throw new Error(check.reason)
      }
      onVerified(alignment.model, check.value)
      onClose()
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Couldn't read the dot. Try again."
        )
      }
    } finally {
      if (capture.current === controller) {
        capture.current = null
        setBusy(false)
      }
    }
  }

  const confirmGesture = useEffectEvent(() => {
    if (
      ready &&
      hands.status === "ready" &&
      hands.hand &&
      hands.hand.scene.generation === camera.latest?.generation &&
      pinch.confirm(hands.hand, performance.now())
    ) {
      void confirm()
    }
  })
  useEffect(() => {
    confirmGesture()
  }, [hands.hand])

  let hint = "Preparing the card…"
  if (cards) {
    hint =
      hands.status === "ready"
        ? "Pinch thumb and index finger, click the red dot or press Space."
        : "Click the red dot or press Space."
    if (busy) {
      hint = message
    } else if (invalidWidth) {
      hint = "Enter a positive width or leave it blank for 2D gaze."
    } else if (guidance) {
      hint = guidance
    }
  }

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="wearer-instruction"
      onCancel={onClose}
      onKeyDown={(event) => {
        if (
          event.code === "Space" &&
          (event.target === event.currentTarget ||
            event.target === canvas.current?.parentElement)
        ) {
          event.preventDefault()
          if (!event.repeat) {
            void confirm()
          }
        }
      }}
      className="fixed inset-0 m-auto h-dvh max-h-none w-screen max-w-none bg-white text-neutral-950 backdrop:bg-white open:flex open:flex-col open:items-center open:justify-center"
    >
      <div className="relative flex w-full items-center justify-center px-12 py-3">
        <h2
          id="wearer-instruction"
          className="text-center text-base font-semibold sm:text-xl"
        >
          {fit
            ? "2 of 2 · Follow the red dot up and right"
            : "1 of 2 · Look at the center dot"}
        </h2>
        <button
          type="button"
          aria-label="Close calibration"
          className="absolute right-2 grid size-11 place-items-center rounded-full hover:bg-neutral-100"
          onClick={onClose}
        >
          <X aria-hidden="true" size={20} />
        </button>
      </div>
      <button
        type="button"
        aria-label={fit ? "Retry the check" : "Confirm center fixation"}
        aria-keyshortcuts="Space"
        disabled={!ready}
        onClick={() => void confirm()}
        className="my-2 block shrink-0 cursor-pointer bg-white p-0 outline-offset-8 disabled:cursor-default"
        style={{ width: "min(92vw, max(12rem, calc((100svh - 13rem) * 1.8)))" }}
      >
        <canvas
          ref={canvas}
          width={900}
          height={500}
          className="block h-auto w-full"
        />
      </button>
      <div className="grid min-h-24 w-full max-w-xl content-start justify-items-center gap-2 px-4 pt-3 text-center text-sm">
        {error ? <p role="alert">{error}</p> : <p role="status">{hint}</p>}
        {error && ready && (
          <div className="flex items-center gap-4">
            <button
              className="rounded-md bg-neutral-900 px-4 py-2 text-white"
              type="button"
              onClick={() => void confirm()}
            >
              Retry {fit ? "check" : "alignment"}
            </button>
            {fit && (
              <button
                type="button"
                className="underline"
                onClick={() => {
                  setFit(null)
                  setError("")
                }}
              >
                Start over
              </button>
            )}
          </div>
        )}
        {!busy && !fit && cards && (
          <details className="text-xs text-neutral-600">
            <summary className="cursor-pointer py-1">
              {width
                ? `Measured width: ${width} mm`
                : "2D gaze · Add a measurement for depth"}
            </summary>
            <label className="flex flex-wrap items-center justify-center gap-2">
              Width of all 9 squares, excluding margins (mm)
              <input
                className="w-20 rounded border border-neutral-400 p-1 text-base"
                type="number"
                min="0"
                step="any"
                value={width}
                onChange={(event) => setWidth(event.target.value)}
              />
            </label>
          </details>
        )}
      </div>
    </dialog>
  )
}
