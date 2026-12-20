import { preview as currentPreview } from "../remote-eye-tracking/preview"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Download, Square, Video } from "lucide-react"
import { EyeButtonStyles } from "../tracking-ui/control-styles"
import { download } from "../scene-eye-tracking/download"
import { heatmapCanvas } from "../scene-eye-tracking/heatmap"
import { HeatmapControls } from "../scene-eye-tracking/heatmap-controls"
import type { HeatmapRange } from "../scene-eye-tracking/heatmap.types"
import { exportSessionCsv } from "../scene-eye-tracking/session"
import { SessionRecorder } from "../scene-eye-tracking/session-recorder"
import { screenGazeMeasurement } from "./screen-recording"
import { HeatmapHistory } from "./heatmap-history"
import { preserveActiveHeatmap } from "./heatmap-archive"
import type { ScreenRecordingControlsProps } from "./screen-recording-controls.types"

export function ScreenRecordingControls({
  point,
  timestamp,
  usable,
  invalidReason,
  confidence,
  enabled,
  width,
  height,
  calibration,
  alignment,
  offset,
  getSource,
  name,
  historyKind,
}: ScreenRecordingControlsProps) {
  const [recorder] = useState(() => new SessionRecorder())
  const state = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot)
  const videoCanvas = useRef<HTMLCanvasElement>(null)
  const sourceRef = useRef(getSource)
  useEffect(() => {
    sourceRef.current = getSource
  }, [getSource])
  const accountId =
    historyKind === "remote" ? currentPreview()?.account?.id : undefined
  const screenCanvas = useRef<HTMLCanvasElement | null>(null)
  const [error, setError] = useState("")
  const [clock, setClock] = useState(0)
  const [preview, setPreview] = useState<string | null>(null)
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const previousSignal = useRef<boolean | null>(null)
  const offsetX = offset[0]
  const offsetY = offset[1]

  useEffect(() => {
    void recorder.stop("Calibration or screen setup changed. Recording saved.")
  }, [recorder, calibration, alignment, offsetX, offsetY, width, height])
  useEffect(() => {
    if (!enabled) {
      void recorder.stop("Tracking stopped. Recording saved.")
    }
  }, [enabled, recorder])
  useEffect(
    () => () => {
      void preserveActiveHeatmap(
        recorder,
        historyKind,
        undefined,
        accountId
      ).catch(() => undefined)
      recorder.dispose()
    },
    [recorder, historyKind, accountId]
  )
  useEffect(
    () => () => {
      if (preview) {
        URL.revokeObjectURL(preview)
      }
    },
    [preview]
  )
  useEffect(() => {
    if (!state.recording) {
      return
    }
    const sourceTime = Number.isFinite(timestamp)
      ? timestamp!
      : performance.now()
    // Insert one explicit invalid sample on signal loss so heat maps never bridge it.
    if (!usable && previousSignal.current === false) {
      return
    }
    previousSignal.current = usable
    recorder.observeMeasurement(
      screenGazeMeasurement(
        point,
        sourceTime,
        usable,
        confidence,
        invalidReason
      )
    )
  }, [
    point,
    timestamp,
    usable,
    confidence,
    invalidReason,
    recorder,
    state.recording,
  ])
  useEffect(() => {
    if (!state.recording) {
      return
    }
    let frame = 0
    const timer = window.setInterval(() => setClock(performance.now()), 250)
    const paint = () => {
      const source = sourceRef.current()
      const canvas = videoCanvas.current
      if (source && canvas) {
        const sourceWidth =
          source instanceof HTMLVideoElement ? source.videoWidth : source.width
        const sourceHeight =
          source instanceof HTMLVideoElement
            ? source.videoHeight
            : source.height
        if (sourceWidth > 0 && sourceHeight > 0) {
          if (canvas.width !== sourceWidth || canvas.height !== sourceHeight) {
            canvas.width = sourceWidth
            canvas.height = sourceHeight
          }
          canvas
            .getContext("2d")
            ?.drawImage(source, 0, 0, sourceWidth, sourceHeight)
        }
      }
      frame = requestAnimationFrame(paint)
    }
    frame = requestAnimationFrame(paint)
    return () => {
      cancelAnimationFrame(frame)
      clearInterval(timer)
    }
  }, [state.recording])

  function start() {
    const source = getSource()
    const canvas = videoCanvas.current
    if (!source || !canvas) {
      setError("Connect the eye camera before recording.")
      return
    }
    const sourceWidth =
      source instanceof HTMLVideoElement ? source.videoWidth : source.width
    const sourceHeight =
      source instanceof HTMLVideoElement ? source.videoHeight : source.height
    if (!sourceWidth || !sourceHeight || width <= 0 || height <= 0) {
      setError("Wait for the camera and screen to be ready.")
      return
    }
    canvas.width = sourceWidth
    canvas.height = sourceHeight
    canvas.getContext("2d")?.drawImage(source, 0, 0, sourceWidth, sourceHeight)
    const background = document.createElement("canvas")
    background.width = Math.min(1920, Math.round(width))
    background.height = Math.max(
      1,
      Math.round((background.width * height) / width)
    )
    const context = background.getContext("2d")
    if (!context) {
      setError("Could not create the screen heat map.")
      return
    }
    context.fillStyle = "#101514"
    context.fillRect(0, 0, background.width, background.height)
    screenCanvas.current = background
    setPreview(null)
    setError("")
    previousSignal.current = null
    recorder.start(
      canvas,
      null,
      {
        coordinateSpace: "normalized-screen",
        viewport: { width, height },
        calibration,
        alignment,
        offset,
        background: "blank screen-coordinate canvas",
      },
      null,
      false,
      background
    )
    setClock(performance.now())
  }
  async function loadBackground(file: File | undefined) {
    const background = screenCanvas.current
    const sessionId = state.log?.startedAt
    if (!file || !background || sessionId === undefined) {
      return
    }
    if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) {
      setError("Choose an image smaller than 20 MB.")
      return
    }
    let url: string | null = null
    try {
      url = URL.createObjectURL(file)
      const image = new Image()
      image.src = url
      await image.decode()
      if (recorder.getSnapshot().log?.startedAt !== sessionId) {
        return
      }
      if (
        !image.naturalWidth ||
        !image.naturalHeight ||
        Math.abs(
          image.naturalWidth / image.naturalHeight -
            background.width / background.height
        ) > 0.02
      ) {
        throw new Error(
          "Choose an image with the same aspect ratio as the calibrated screen."
        )
      }
      const context = background.getContext("2d")
      if (!context) {
        throw new Error("Could not prepare the background image.")
      }
      context.drawImage(image, 0, 0, background.width, background.height)
      if (state.background && state.background !== background) {
        state.background
          .getContext("2d")
          ?.drawImage(
            image,
            0,
            0,
            state.background.width,
            state.background.height
          )
      }
      setBackgroundRevision((value) => value + 1)
      setError("")
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load the background image."
      )
    } finally {
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }
  async function exportHeatmap(range: HeatmapRange) {
    try {
      const log = state.log
      const background = screenCanvas.current ?? state.background
      if (!log || !background) {
        return
      }
      const canvas = heatmapCanvas(log.measurements, background, range)
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) =>
            value ? resolve(value) : reject(new Error("PNG export failed.")),
          "image/png"
        )
      )
      setPreview(URL.createObjectURL(blob))
      download(blob, `${name}-heatmap.png`)
      setError("")
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not export heat map."
      )
    }
  }
  let duration = 0
  if (state.log) {
    duration = state.recording
      ? Math.max(0, clock - state.log.startedAt)
      : state.elapsedMs
  }
  return (
    <section
      className="mt-3 grid gap-2 border-t border-[var(--border)] pt-3"
      aria-label="Gaze recording"
    >
      <h3>Recording</h3>
      <canvas ref={videoCanvas} hidden aria-hidden="true" />
      <p className="text-xs opacity-70">
        Heat map uses screen coordinates. Add a matching screen image for
        context; otherwise its background is blank. Camera video and gaze data
        are saved separately.
      </p>
      {state.recording ? (
        <button
          className={`eye-button ${EyeButtonStyles} primary`}
          onClick={() => void recorder.stop()}
        >
          <Square size={15} /> Stop · {Math.floor(duration / 1000)}s
        </button>
      ) : (
        <button
          className={`eye-button ${EyeButtonStyles} primary`}
          disabled={!enabled || state.finalizing}
          onClick={start}
        >
          <Video size={15} /> {state.log ? "New recording" : "Record"}
        </button>
      )}
      {state.log && !state.finalizing && (
        <label className="text-xs">
          Background image (optional)
          <input
            aria-label="Heat map background image"
            type="file"
            accept="image/*"
            className="block max-w-full text-xs"
            onChange={(event) => {
              void loadBackground(event.currentTarget.files?.[0])
              event.currentTarget.value = ""
            }}
          />
        </label>
      )}
      {state.log && !state.finalizing && (
        <HeatmapControls
          key={state.log.startedAt}
          startedAt={state.log.startedAt}
          durationMs={duration}
          disabled={!state.log.measurements.some((item) => item.valid)}
          onExport={(range) => void exportHeatmap(range)}
        />
      )}
      {state.log && !state.recording && !state.finalizing && (
        <div className="flex flex-wrap gap-2">
          {state.sceneUrl && (
            <a
              className={`eye-button ${EyeButtonStyles} secondary`}
              href={state.sceneUrl}
              download={`${name}-camera.${state.sceneVideo?.extension ?? "webm"}`}
            >
              <Download size={15} /> Camera video
            </a>
          )}
          <button
            className={`eye-button ${EyeButtonStyles} secondary`}
            onClick={() =>
              download(
                new Blob([exportSessionCsv(state.log!)], { type: "text/csv" }),
                `${name}-gaze.csv`
              )
            }
          >
            Gaze CSV
          </button>
          <button
            className={`eye-button ${EyeButtonStyles} secondary`}
            onClick={() =>
              download(
                new Blob(
                  [
                    JSON.stringify(
                      {
                        schemaVersion: 1,
                        coordinates: "normalized-screen",
                        ...state.log,
                      },
                      null,
                      2
                    ),
                  ],
                  { type: "application/json" }
                ),
                `${name}-session.json`
              )
            }
          >
            Session JSON
          </button>
        </div>
      )}
      {(error || state.error) && (
        <p role="alert" className="text-red-400">
          {error || state.error}
        </p>
      )}
      <HeatmapHistory
        kind={historyKind}
        log={state.log}
        background={state.background}
        ready={!state.recording && !state.finalizing}
        revision={backgroundRevision}
        fallbackWidth={width}
        fallbackHeight={height}
      />
      {preview && <img src={preview} alt="Screen-coordinate gaze heat map" />}
    </section>
  )
}
