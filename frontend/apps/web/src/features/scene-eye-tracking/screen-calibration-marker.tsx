import { ArrowLeft, Maximize, Minimize, Minus, Plus } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { useGazeBubble } from "../gaze-bubble/use-gaze-bubble"
import {
  EyeActionIconStyles,
  EyeButtonStyles,
} from "../tracking-ui/control-styles"
import {
  ScreenCalibrationMarkerStyles,
  ScreenMarkerSizeStyles,
  ScreenMarkerStageStyles,
} from "../tracking-ui/scene-styles"
import {
  DEFAULT_SCREEN_MARKER_BRIGHTNESS,
  markerSvg,
  screenMarkerLayout,
  screenMarkerSvg,
} from "./marker-detector"
import type { ScreenSurfaceLayout } from "./marker-detector.types"
import type {
  ScreenCalibrationMarkerProps,
  ScreenGazeDisplayProps,
} from "./screen-calibration-marker.types"
const markerUrl = "data:image/svg+xml," + encodeURIComponent(markerSvg())
const screenCheckPoints = [
  [0.5, 0.5],
  [0.25, 0.32],
  [0.75, 0.32],
  [0.75, 0.72],
  [0.25, 0.72],
] as const
export function ScreenCalibrationMarker({
  capturing,
}: ScreenCalibrationMarkerProps) {
  const [size, setSize] = useState(100)
  return (
    <div
      className={`screen-marker-stage ${ScreenMarkerStageStyles}`}
      aria-label="On-screen calibration marker"
    >
      <img
        className={`screen-calibration-marker ${ScreenCalibrationMarkerStyles}`}
        src={markerUrl}
        alt="Calibration marker. Look at the red center."
        style={{ "--marker-scale": size / 100 } as CSSProperties}
        draggable={false}
      />
      <div
        className={`screen-marker-size ${ScreenMarkerSizeStyles}`}
        role="group"
        aria-label="Marker size"
      >
        <button
          type="button"
          className={`eye-button ${EyeButtonStyles} secondary eye-action-icon ${EyeActionIconStyles}`}
          aria-label="Smaller marker"
          title="Smaller marker"
          data-tooltip="Smaller marker"
          disabled={capturing || size <= 60}
          onClick={() => setSize((value) => value - 10)}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`eye-button ${EyeButtonStyles} secondary eye-action-icon ${EyeActionIconStyles}`}
          aria-label="Larger marker"
          title="Larger marker · easier detection"
          data-tooltip="Larger marker · easier detection"
          disabled={capturing || size >= 100}
          onClick={() => setSize((value) => value + 10)}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function ScreenGazeDisplay({
  layout,
  brightness,
  onLayout,
  onClose,
  gaze,
  verified,
  status,
}: ScreenGazeDisplayProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [checkIndex, setCheckIndex] = useState(-1)
  const [targetSince, setTargetSince] = useState(0)
  const checkPoint = screenCheckPoints[checkIndex]
  const selectCheckPoint = (index: number) => {
    setTargetSince(performance.now())
    setCheckIndex(index)
  }
  const [error, setError] = useState("")
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    let viewport: ScreenSurfaceLayout | null = null
    const resize = () => {
      const width = window.innerWidth
      const height = window.innerHeight
      if (viewport?.width !== width || viewport.height !== height) {
        viewport = { width, height, since: performance.now() }
        onLayout(viewport)
      }
    }
    const updateFullscreen = () => {
      setFullscreen(document.fullscreenElement === element)
      resize()
    }
    window.addEventListener("resize", resize)
    document.addEventListener("fullscreenchange", updateFullscreen)
    resize()
    return () => {
      window.removeEventListener("resize", resize)
      document.removeEventListener("fullscreenchange", updateFullscreen)
      element?.close()
    }
  }, [onLayout])
  const bubble = useGazeBubble({
    point: gaze?.point ?? null,
    timestamp: gaze?.timestamp ?? null,
    view: layout
      ? {
          width: layout.width,
          height: layout.height,
          scale: 1,
          left: 0,
          top: 0,
        }
      : null,
    errorRadiusPx: null,
    verified,
    stabilize: true,
    profile: "remote-adaptive",
    resetKey: layout,
    maxAgeMs: gaze ? gaze.expiresAt - gaze.timestamp : undefined,
  })

  const markers = useMemo(
    () =>
      layout
        ? screenMarkerLayout(layout).map((marker) => ({
            ...marker,
            url:
              "data:image/svg+xml," +
              encodeURIComponent(screenMarkerSvg(marker.id)),
          }))
        : [],
    [layout]
  )
  const point = gaze ? (bubble?.center ?? null) : null
  let screenError = "Waiting for fresh gaze on the screen"
  if (layout && checkPoint && point && gaze && gaze.timestamp > targetSince) {
    const dx = (gaze.point[0] - checkPoint[0]) * layout.width
    const dy = (gaze.point[1] - checkPoint[1]) * layout.height
    const horizontal = Math.round(Math.abs(dx))
    const vertical = Math.round(Math.abs(dy))
    screenError = [
      `${Math.round(Math.hypot(dx, dy))} px from target`,
      horizontal && `${horizontal} px ${dx < 0 ? "left" : "right"}`,
      vertical && `${vertical} px ${dy < 0 ? "up" : "down"}`,
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const overMarker =
    point &&
    layout &&
    markers.some(({ left, top, size }) => {
      const x = point[0] * layout.width
      const y = point[1] * layout.height
      return x >= left && x <= left + size && y >= top && y <= top + size
    })
  const dotStyle = verified ? "bg-emerald-300" : "bg-amber-300"
  const outlineStyle = verified ? "border-emerald-400" : "border-amber-400"
  let hint = status
  if (layout && !markers.length) {
    hint = "Make this window larger to show the four markers."
  } else if (gaze && !point) {
    hint = "Waiting for fresh scene gaze"
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === dialog.current) {
        await document.exitFullscreen()
      } else {
        await dialog.current?.requestFullscreen()
      }
      setError("")
    } catch {
      setError(
        "Use your browser’s full-screen command to enlarge the marked display."
      )
    }
  }
  const FullscreenIcon = fullscreen ? Minimize : Maximize
  return (
    <dialog
      ref={dialog}
      aria-label="Marked screen gaze"
      className="fixed inset-0 m-0 h-screen max-h-none w-screen max-w-none overflow-hidden border-0 bg-neutral-950 p-0 text-neutral-100"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="absolute inset-x-0 top-6 mx-auto flex w-fit max-w-[36%] flex-col items-center gap-2 text-center">
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} secondary`}
            onClick={onClose}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Back to scene
          </button>
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} secondary`}
            onClick={() => void toggleFullscreen()}
          >
            <FullscreenIcon size={14} aria-hidden="true" />
            {fullscreen ? "Exit full screen" : "Full screen"}
          </button>
          <button
            type="button"
            className={`eye-button ${EyeButtonStyles} secondary`}
            onClick={() => selectCheckPoint(checkPoint ? -1 : 0)}
          >
            {checkPoint ? "End check" : "Check screen gaze"}
          </button>
          {checkPoint && checkIndex + 1 < screenCheckPoints.length && (
            <button
              type="button"
              className={`eye-button ${EyeButtonStyles} secondary`}
              onClick={() => selectCheckPoint(checkIndex + 1)}
            >
              Next point
            </button>
          )}
        </div>
        <p className="text-xs text-neutral-400" role="status">
          {error || hint}
        </p>
        {checkPoint && (
          <div className="text-xs">
            <p>Point {checkIndex + 1} of 5 · Look at the cross. Hold still, then move your head slowly.</p>
            <p className="tabular-nums">{screenError}</p>
          </div>
        )}
      </div>
      {markers.map(({ id, url, left, top, size }) => {
        const level = brightness?.[id] ?? DEFAULT_SCREEN_MARKER_BRIGHTNESS
        return (
          <img
            key={id}
            alt={`${["Top left", "Top right", "Bottom right", "Bottom left"][id]} screen marker`}
            src={url}
            className="pointer-events-none absolute select-none"
            style={{
              left,
              top,
              width: size,
              height: size,
              filter:
                level === DEFAULT_SCREEN_MARKER_BRIGHTNESS
                  ? undefined
                  : `brightness(${level / DEFAULT_SCREEN_MARKER_BRIGHTNESS})`,
            }}
            draggable={false}
          />
        )
      })}
      {checkPoint && (
        <svg
          role="img"
          aria-label="Fixation target"
          viewBox="0 0 20 20"
          width="20"
          height="20"
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-white"
          style={{ left: `${checkPoint[0] * 100}%`, top: `${checkPoint[1] * 100}%` }}
        >
          <path d="M2 10h16M10 2v16" stroke="currentColor" strokeWidth="2" />
        </svg>
      )}
      {point && !checkPoint && (
        <span
          role="img"
          aria-label="Screen gaze dot"
          className={`pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full ${overMarker ? `border ${outlineStyle}` : `border-2 border-neutral-950 ring-1 ring-white/65 ${dotStyle}`}`}
          style={{ left: `${point[0] * 100}%`, top: `${point[1] * 100}%` }}
        />
      )}
    </dialog>
  )
}
