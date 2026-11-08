import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RemoteCaptureRecorder, RemoteLiveTrace } from "./live-trace"
import type {
  RemoteCaptureSnapshot,
  RemoteLiveTraceOptions,
} from "./live-trace.types"
import type { RemoteTargetEvent } from "./calibration-overlay.types"
import type { RemoteObservation } from "./remote-eye-tracking.types"

/** Changing the mapping or its coordinate context starts a fresh diagnostic window. */
export function useRemoteLiveTrace({
  calibration,
  alignment,
  offset,
  width,
  height,
  enabled,
  observation,
  mappedPoint,
  screenPoint,
}: RemoteLiveTraceOptions) {
  const [offsetX, offsetY] = offset
  const trace = useMemo(
    () => new RemoteLiveTrace(),
    // These dependencies define the coordinate context, not individual frames.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [calibration, alignment, offsetX, offsetY, width, height]
  )
  useEffect(() => {
    if (enabled && calibration && observation) {
      trace.record({ observation, mappedPoint, screenPoint })
    }
  }, [trace, enabled, calibration, observation, mappedPoint, screenPoint])
  return trace
}

/** One explicitly requested capture, owned by this mounted page only. */
export function useRemoteCapture() {
  const recorder = useRef<RemoteCaptureRecorder | null>(null)
  const filename = useRef("gazecore-calibration.zip")
  const [snapshot, setSnapshot] = useState<RemoteCaptureSnapshot>({
    status: "idle",
    elapsedMs: 0,
    frameCount: 0,
    error: "",
    byteSize: 0,
  })
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [downloading, setDownloading] = useState(false)
  const exporting = useRef(false)
  useEffect(() => {
    const current = new RemoteCaptureRecorder()
    recorder.current = current
    const unsubscribe = current.subscribe(() =>
      setSnapshot(current.getSnapshot())
    )
    return () => {
      unsubscribe()
      current.dispose()
      recorder.current = null
    }
  }, [])
  const start = useCallback(
    (video: HTMLVideoElement, metadata: Record<string, unknown>) => {
      setError("")
      setMessage("")
      try {
        if (!recorder.current) {
          throw new Error("The recorder is not ready yet.")
        }
        recorder.current.start(video, metadata)
        const mode =
          typeof metadata.mode === "string" ? metadata.mode : "remote"
        filename.current = `gazecore-${mode}-calibration-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`
        return true
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not start recording."
        )
        return false
      }
    },
    []
  )
  const target = useCallback(
    (event: RemoteTargetEvent) => recorder.current?.target(event),
    []
  )
  const observe = useCallback(
    (observation: RemoteObservation) => recorder.current?.observe(observation),
    []
  )
  const stop = useCallback(
    (reason?: string, results?: Record<string, unknown>) => {
      void recorder.current?.stop(reason, results).catch((cause) => {
        setError(
          cause instanceof Error ? cause.message : "Could not finish recording."
        )
      })
    },
    []
  )
  const discard = useCallback(() => {
    if (exporting.current) {
      return
    }
    recorder.current?.clear()
    setError("")
    setMessage("Temporary capture discarded.")
  }, [])
  const download = useCallback(async () => {
    const current = recorder.current
    if (!current || exporting.current) {
      return
    }
    exporting.current = true
    setDownloading(true)
    setError("")
    let url: string | null = null
    try {
      const archive = await current.archive()
      if (recorder.current !== current) {
        return
      }
      url = URL.createObjectURL(archive)
      const link = document.createElement("a")
      link.href = url
      link.download = filename.current
      link.click()
      current.clear()
      setMessage("Download started. Temporary capture cleared.")
    } catch (cause) {
      if (recorder.current === current) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Download failed. Your capture is still available; try again."
        )
      }
    } finally {
      // Allow the browser to take ownership of the download before releasing the URL.
      if (url) {
        const completedUrl = url
        setTimeout(() => URL.revokeObjectURL(completedUrl), 30_000)
      }
      exporting.current = false
      if (recorder.current === current) {
        setDownloading(false)
      }
    }
  }, [])
  return {
    ...snapshot,
    error: error || snapshot.error,
    message,
    downloading,
    start,
    target,
    observe,
    stop,
    discard,
    download,
  }
}
