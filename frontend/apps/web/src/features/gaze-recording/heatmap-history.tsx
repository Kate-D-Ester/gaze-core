import { RecordingSelection } from "./recording-selection"
import { preview } from "../remote-eye-tracking/preview"
import { useEffect, useRef, useState } from "react"
import { download } from "../scene-eye-tracking/download"
import { heatmapCanvas } from "../scene-eye-tracking/heatmap"
import { HeatmapControls } from "../scene-eye-tracking/heatmap-controls"
import { exportHeatmapVideo } from "../scene-eye-tracking/heatmap-video"
import type { HeatmapRange } from "../scene-eye-tracking/heatmap.types"
import {
  deleteHeatmapEntries,
  onRecordingsDeleted,
  importHeatmapArchiveEntry,
  listHeatmapSummaries,
  loadHeatmapEntry,
  saveHeatmapEntry,
  saveHeatmapLog,
} from "./heatmap-archive"
import type {
  HeatmapArchiveEntry,
  HeatmapArchiveSummary,
} from "./heatmap-archive.types"
import type { HeatmapHistoryProps } from "./heatmap-history.types"

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new Error("Could not save the heat-map background.")),
        "image/png"
      )
    } catch (cause) {
      reject(cause)
    }
  })
}

async function backgroundCanvas(
  entry: HeatmapArchiveEntry
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas")
  canvas.width = entry.width
  canvas.height = entry.height
  const context = canvas.getContext("2d")
  if (!context) {
    throw new Error("Could not prepare the saved heat map.")
  }
  context.fillStyle = "#101514"
  context.fillRect(0, 0, canvas.width, canvas.height)
  if (entry.background) {
    const url = URL.createObjectURL(entry.background)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  return canvas
}

export function HeatmapHistory({
  kind,
  log,
  background,
  ready,
  revision,
  fallbackWidth,
  fallbackHeight,
}: HeatmapHistoryProps) {
  const accountId = kind === "remote" ? preview()?.account?.id : undefined
  const [entries, setEntries] = useState<HeatmapArchiveSummary[]>([])
  const [selected, setSelected] = useState<HeatmapArchiveEntry | null>(null)
  const [error, setError] = useState("")
  const [open, setOpen] = useState(false)
  const [sourceVideo, setSourceVideo] = useState<File | null>(null)
  const [exporting, setExporting] = useState(false)
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null)
  useEffect(
    () => () => {
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl)
      }
    },
    [videoPreviewUrl]
  )
  useEffect(
    () =>
      onRecordingsDeleted((ids, owner) => {
        if (owner !== accountId) {
          return
        }
        setEntries((current) =>
          current.filter((entry) => !ids.includes(entry.id))
        )
        if (selected && ids.includes(selected.id)) {
          setSelected(null)
          setSourceVideo(null)
          setVideoPreviewUrl(null)
        }
      }),
    [accountId, selected]
  )
  const lastSaved = useRef("")
  const saveQueue = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    if (!ready || !log || log.endedAt === null) {
      return
    }
    const saveKey = `${log.timeOrigin}:${log.startedAt}:${revision ?? 0}`
    if (lastSaved.current === saveKey) {
      return
    }
    let active = true
    lastSaved.current = saveKey
    saveQueue.current = saveQueue.current
      .catch(() => undefined)
      .then(async () => {
        const hasBackground = await saveHeatmapLog(
          kind,
          log,
          background,
          fallbackWidth,
          fallbackHeight,
          accountId
        )
        if (active) {
          setEntries(await listHeatmapSummaries(kind, accountId))
          if (!hasBackground) {
            setError(
              "Gaze data was saved, but the background image was unavailable."
            )
          }
        }
      })
      .catch((cause) => {
        if (lastSaved.current === saveKey) {
          lastSaved.current = ""
        }
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not save heat-map history."
          )
        }
      })
    return () => {
      active = false
    }
  }, [
    accountId,
    ready,
    log,
    background,
    kind,
    revision,
    fallbackWidth,
    fallbackHeight,
  ])
  useEffect(() => {
    if (!open) {
      return
    }
    let active = true
    void listHeatmapSummaries(kind, accountId)
      .then((items) => {
        if (active) {
          setEntries(items)
          setError("")
        }
      })
      .catch((cause) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load heat-map history."
          )
        }
      })
    return () => {
      active = false
    }
  }, [accountId, open, kind])
  async function chooseRecording(id: string) {
    setSourceVideo(null)
    setVideoPreviewUrl(null)
    if (!id) {
      setSelected(null)
      return
    }
    try {
      const entry = await loadHeatmapEntry(id, accountId)
      if (!entry || entry.kind !== kind) {
        throw new Error("This recording is no longer available.")
      }
      setSelected(entry)
      setError("")
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load this recording."
      )
    }
  }
  async function importSession(file: File | undefined) {
    if (!file) {
      return
    }
    try {
      if (file.size > 128 * 1024 * 1024) {
        throw new Error("Session JSON must be smaller than 128 MB.")
      }
      setSourceVideo(null)
      setVideoPreviewUrl(null)
      const imported = importHeatmapArchiveEntry(
        kind,
        JSON.parse(await file.text()) as unknown
      )
      // Earlier archives may have stripped preview flags, but still have the
      // scene image. Match the original session before reusing its background.
      const original = await loadHeatmapEntry(
        imported.id.replace(/^imported:/, ""),
        accountId
      )
      const entry =
        original?.width === imported.width &&
        original.height === imported.height
          ? { ...imported, background: original.background }
          : imported
      await saveHeatmapEntry(entry, accountId)
      setEntries(await listHeatmapSummaries(kind, accountId))
      setSelected(entry)
      setError("")
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not import this session."
      )
    }
  }
  async function addBackground(file: File | undefined) {
    if (!file || !selected) {
      return
    }
    if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) {
      setError("Choose an image smaller than 20 MB.")
      return
    }
    const url = URL.createObjectURL(file)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      if (
        !image.naturalWidth ||
        !image.naturalHeight ||
        Math.abs(
          image.naturalWidth / image.naturalHeight -
            selected.width / selected.height
        ) > 0.02
      ) {
        throw new Error(
          "Choose an image with the same aspect ratio as the recording."
        )
      }
      const updated = { ...selected, background: file }
      await saveQueue.current
      await saveHeatmapEntry(updated, accountId)
      setEntries(await listHeatmapSummaries(kind, accountId))
      setSelected(updated)
      setError("")
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load the background image."
      )
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  async function exportSaved(range: HeatmapRange, includePreview: boolean) {
    if (!selected) {
      return
    }
    try {
      setExporting(true)
      if (kind === "scene") {
        if (!sourceVideo) {
          throw new Error("Choose the matching scene video for this recording.")
        }
        const blob = await exportHeatmapVideo({
          video: sourceVideo,
          samples: selected.samples,
          range,
          startedAt: selected.startedAt,
          videoStartOffsetMs: selected.videoStartOffsetMs ?? 0,
          includePreview,
        })
        setVideoPreviewUrl(URL.createObjectURL(blob))
        download(
          blob,
          `scene-heatmap-${selected.createdAt.replace(/[:.]/g, "-")}.${blob.type.startsWith("video/mp4") ? "mp4" : "webm"}`
        )
        setError("")
        return
      }
      const canvas = heatmapCanvas(
        selected.samples,
        await backgroundCanvas(selected),
        range,
        includePreview
      )
      const blob = await canvasBlob(canvas)
      download(
        blob,
        `${selected.kind}-heatmap-${selected.createdAt.replace(/[:.]/g, "-")}.png`
      )
      setError("")
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not export the saved heat map."
      )
    } finally {
      setExporting(false)
    }
  }
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className="text-left text-sm underline"
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide saved recordings" : "Saved recording heatmaps"}
      </button>
      {open && (
        <>
          <p className="text-xs opacity-70">
            Stored on this device. Deleting a recording removes its saved gaze
            samples and image. Downloaded files stay in place.
          </p>
          <label className="text-xs">
            Import session JSON
            <input
              aria-label="Import saved gaze session JSON"
              type="file"
              accept=".json,application/json"
              className="block max-w-full text-xs"
              onChange={(event) => {
                void importSession(event.currentTarget.files?.[0])
                event.currentTarget.value = ""
              }}
            />
          </label>
          {entries.length === 0 ? (
            <p className="text-xs opacity-70">No saved recordings.</p>
          ) : (
            <label className="grid gap-1 text-xs">
              Recording
              <select
                aria-label="Saved heat-map recording"
                className="rounded border border-[var(--border)] bg-[var(--surface)] p-2"
                value={selected?.id ?? ""}
                onChange={(event) => void chooseRecording(event.target.value)}
              >
                <option value="">Choose recording</option>
                {entries.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {new Date(entry.createdAt).toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
          )}
          <RecordingSelection
            entries={entries}
            disabled={exporting}
            remove={async (ids) => {
              await saveQueue.current
              await deleteHeatmapEntries(ids, accountId)
              setError("")
            }}
          />
          {kind !== "scene" && selected && !selected.background && (
            <p className="text-xs opacity-70">
              No background image was saved; the heat map uses a blank frame.
            </p>
          )}
          {kind !== "scene" && selected && (
            <label className="text-xs">
              Background image (optional)
              <input
                aria-label="Saved heat map background image"
                type="file"
                accept="image/*"
                className="block max-w-full text-xs"
                onChange={(event) => {
                  void addBackground(event.currentTarget.files?.[0])
                  event.currentTarget.value = ""
                }}
              />
            </label>
          )}
          {kind === "scene" && selected && (
            <label className="text-xs">
              Matching scene video
              <input
                aria-label="Scene video for heatmap"
                type="file"
                accept="video/*"
                className="block max-w-full text-xs"
                onChange={(event) =>
                  setSourceVideo(event.currentTarget.files?.[0] ?? null)
                }
              />
            </label>
          )}
          {kind === "scene" && exporting && (
            <p role="status" className="text-xs">
              Rendering video in real time. Keep this tab open.
            </p>
          )}
          {selected &&
            !selected.samples.some((item) => item.valid || item.preview) && (
              <p className="text-xs opacity-70">
                No usable gaze was saved in this recording. If you downloaded
                its session JSON, import it above to recover any unverified
                preview gaze.
              </p>
            )}
          {selected && (
            <HeatmapControls
              key={selected.id}
              startedAt={selected.startedAt}
              durationMs={selected.durationMs}
              disabled={
                !selected.samples.some((item) => item.valid) ||
                (kind === "scene" && !sourceVideo)
              }
              disabledForPreview={kind === "scene" && !sourceVideo}
              busy={exporting}
              label={kind === "scene" ? "Heatmap video" : "Heatmap"}
              previewAvailable={
                kind === "scene" &&
                selected.samples.some((item) => item.preview)
              }
              onExport={(range, includePreview) =>
                void exportSaved(range, includePreview)
              }
            />
          )}
        </>
      )}
      {videoPreviewUrl && (
        <video
          controls
          src={videoPreviewUrl}
          aria-label="Saved scene heatmap video"
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
