import { accountKey } from "../remote-eye-tracking/account-storage"
import type { SessionLog } from "../scene-eye-tracking/session.types"
import type {
  HeatmapArchiveEntry,
  HeatmapArchiveKind,
} from "./heatmap-archive.types"

function sceneVideoOffset(
  metadata: Record<string, unknown>
): number | undefined {
  const videos = metadata.videos as
    { scene?: { offsetMs?: unknown } } | undefined
  const offset = videos?.scene?.offsetMs
  return typeof offset === "number" && Number.isFinite(offset)
    ? offset
    : undefined
}

export function createHeatmapArchiveEntry(
  kind: HeatmapArchiveKind,
  log: SessionLog,
  width: number,
  height: number,
  background: Blob | null
): HeatmapArchiveEntry {
  return {
    id: `${kind}:${log.timeOrigin}:${log.startedAt}`,
    kind,
    createdAt: log.createdAt,
    startedAt: log.startedAt,
    durationMs: Math.max(0, (log.endedAt ?? log.startedAt) - log.startedAt),
    ...(kind === "scene" && sceneVideoOffset(log.metadata) !== undefined
      ? { videoStartOffsetMs: sceneVideoOffset(log.metadata) }
      : {}),
    width,
    height,
    background,
    samples: log.measurements.map((item) => ({
      timestamp: item.timestamp,
      position: item.position ? [...item.position] : null,
      valid: item.valid,
      ...(item.preview === true ? { preview: true } : {}),
    })),
  }
}

function database(accountId?: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser cannot store heat-map history."))
      return
    }
    const request = indexedDB.open(
      accountKey("gazecore-heatmaps", accountId),
      1
    )
    request.onupgradeneeded = () => {
      request.result.createObjectStore("recordings", { keyPath: "id" })
    }
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open heat-map history."))
    request.onsuccess = () => resolve(request.result)
  })
}

export async function saveHeatmapEntry(
  entry: HeatmapArchiveEntry,
  accountId?: string
): Promise<void> {
  const db = await database(accountId)
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("recordings", "readwrite")
      tx.objectStore("recordings").put(entry)
      tx.oncomplete = () => resolve()
      tx.onerror = () =>
        reject(tx.error ?? new Error("Could not save heat-map history."))
      tx.onabort = () =>
        reject(
          tx.error ?? new Error("Saving heat-map history was interrupted.")
        )
    })
  } finally {
    db.close()
  }
}

/** Save gaze even when the browser cannot read the optional background image. */
export async function saveHeatmapLog(
  kind: HeatmapArchiveKind,
  log: SessionLog,
  background: HTMLCanvasElement | null,
  fallbackWidth: number,
  fallbackHeight: number,
  accountId?: string
): Promise<boolean> {
  let image: Blob | null = null
  if (background && background.width > 0 && background.height > 0) {
    try {
      image = await new Promise<Blob | null>((resolve) =>
        background.toBlob(resolve, "image/png")
      )
    } catch {
      /* The gaze samples are still useful when a camera frame is not readable. */
    }
  }
  const width = background?.width || Math.max(1, Math.round(fallbackWidth))
  const height = background?.height || Math.max(1, Math.round(fallbackHeight))
  await saveHeatmapEntry(
    createHeatmapArchiveEntry(kind, log, width, height, image),
    accountId
  )
  return !background || image !== null
}

/** Import only session formats containing timestamped gaze in the expected coordinate space. */
export function importHeatmapArchiveEntry(
  kind: HeatmapArchiveKind,
  input: unknown
): HeatmapArchiveEntry {
  if (!input || typeof input !== "object") {
    throw new Error("Choose a GazeCore session JSON file.")
  }
  const data = input as Record<string, unknown>
  const metadata =
    data.metadata && typeof data.metadata === "object"
      ? (data.metadata as Record<string, unknown>)
      : {}
  const coordinates =
    typeof data.coordinates === "string" ? data.coordinates : ""
  const expected =
    kind === "scene"
      ? coordinates.startsWith("camera-image")
      : coordinates === "normalized-screen" &&
        metadata.coordinateSpace === "normalized-screen"
  if (
    !expected ||
    !Array.isArray(data.measurements) ||
    data.measurements.length > 18_000 ||
    typeof data.startedAt !== "number" ||
    !Number.isFinite(data.startedAt) ||
    typeof data.endedAt !== "number" ||
    !Number.isFinite(data.endedAt) ||
    data.endedAt < data.startedAt ||
    typeof data.timeOrigin !== "number" ||
    !Number.isFinite(data.timeOrigin) ||
    typeof data.createdAt !== "string" ||
    !Number.isFinite(Date.parse(data.createdAt))
  ) {
    throw new Error(
      "This file does not contain a completed recording for this tracker."
    )
  }
  const samples = data.measurements.map((value: unknown) => {
    if (!value || typeof value !== "object") {
      throw new Error("The saved gaze samples are malformed.")
    }
    const item = value as Record<string, unknown>
    if (
      typeof item.timestamp !== "number" ||
      !Number.isFinite(item.timestamp) ||
      typeof item.valid !== "boolean"
    ) {
      throw new Error("The saved gaze samples are malformed.")
    }
    const position =
      Array.isArray(item.position) &&
      item.position.length === 2 &&
      item.position.every(
        (coordinate) =>
          typeof coordinate === "number" && Number.isFinite(coordinate)
      )
        ? ([item.position[0], item.position[1]] as [number, number])
        : null
    return {
      timestamp: item.timestamp,
      position,
      valid: item.valid && position !== null,
      ...(kind === "scene" && item.preview === true && position !== null
        ? { preview: true }
        : {}),
    }
  })
  const viewport =
    metadata.viewport && typeof metadata.viewport === "object"
      ? (metadata.viewport as Record<string, unknown>)
      : {}
  const candidateWidth = kind === "scene" ? metadata.sceneWidth : viewport.width
  const candidateHeight =
    kind === "scene" ? metadata.sceneHeight : viewport.height
  const width =
    typeof candidateWidth === "number" &&
    candidateWidth > 0 &&
    candidateWidth <= 8192
      ? Math.round(candidateWidth)
      : 640
  const height =
    typeof candidateHeight === "number" &&
    candidateHeight > 0 &&
    candidateHeight <= 8192
      ? Math.round(candidateHeight)
      : 480
  return {
    id: `imported:${kind}:${data.timeOrigin}:${data.startedAt}`,
    kind,
    createdAt: data.createdAt,
    startedAt: data.startedAt,
    durationMs: data.endedAt - data.startedAt,
    ...(kind === "scene" && sceneVideoOffset(metadata) !== undefined
      ? { videoStartOffsetMs: sceneVideoOffset(metadata) }
      : {}),
    width,
    height,
    samples,
    background: null,
  }
}

/** Read only one recording's samples and image when the user selects it. */
export async function loadHeatmapEntry(
  id: string,
  accountId?: string
): Promise<HeatmapArchiveEntry | null> {
  const db = await database(accountId)
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction("recordings", "readonly")
        .objectStore("recordings")
        .get(id)
      request.onsuccess = () =>
        resolve((request.result as HeatmapArchiveEntry | undefined) ?? null)
      request.onerror = () =>
        reject(request.error ?? new Error("Could not load this recording."))
    })
  } finally {
    db.close()
  }
}

export async function listHeatmapSummaries(
  kind: HeatmapArchiveKind,
  accountId?: string
): Promise<import("./heatmap-archive.types").HeatmapArchiveSummary[]> {
  const db = await database(accountId)
  try {
    return await new Promise((resolve, reject) => {
      const items: import("./heatmap-archive.types").HeatmapArchiveSummary[] =
        []
      const request = db
        .transaction("recordings", "readonly")
        .objectStore("recordings")
        .openCursor()
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) {
          resolve(items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
          return
        }
        const entry = cursor.value as HeatmapArchiveEntry
        if (entry.kind === kind) {
          items.push({
            id: entry.id,
            kind: entry.kind,
            createdAt: entry.createdAt,
            durationMs: entry.durationMs,
          })
        }
        cursor.continue()
      }
      request.onerror = () =>
        reject(request.error ?? new Error("Could not list saved heat maps."))
    })
  } finally {
    db.close()
  }
}

/** Only an unfinished recording needs a cleanup save; finished history may have newer user edits. */
export async function preserveActiveHeatmap(
  recorder: Pick<
    import("../scene-eye-tracking/session-recorder").SessionRecorder,
    "getSnapshot" | "stop"
  >,
  kind: HeatmapArchiveKind,
  save: typeof saveHeatmapLog = saveHeatmapLog,
  accountId?: string
): Promise<void> {
  const current = recorder.getSnapshot()
  if (!current.recording && !current.finalizing) {
    return
  }
  await recorder.stop("Recording stopped when this workspace closed.")
  const finished = recorder.getSnapshot()
  if (finished.log && finished.log.endedAt !== null) {
    await save(
      kind,
      finished.log,
      finished.background,
      640,
      480,
      ...(accountId ? [accountId] : [])
    )
  }
}

// The desktop controls and recording history can be open at the same time.
type DeleteListener = (ids: string[], accountId?: string) => void
const deleteListeners = new Set<DeleteListener>()
export function onRecordingsDeleted(listener: DeleteListener) {
  deleteListeners.add(listener)
  return () => {
    deleteListeners.delete(listener)
  }
}

/** One transaction removes samples and their optional image together. */
export async function deleteHeatmapEntries(
  ids: string[],
  accountId?: string
): Promise<void> {
  if (!ids.length) {
    return
  }
  const db = await database(accountId)
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("recordings", "readwrite")
      tx.oncomplete = () => resolve()
      tx.onabort = () =>
        reject(tx.error ?? new Error("Could not delete recordings."))
      const recordings = tx.objectStore("recordings")
      for (const id of new Set(ids)) {
        recordings.delete(id)
      }
    })
    for (const listener of deleteListeners) {
      listener(ids, accountId)
    }
  } finally {
    db.close()
  }
}
