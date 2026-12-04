import type {
  RecorderErrorEvent,
  RecordingArchiveEntry,
  RecordingController,
  RecordingOptions,
  RecordingResult,
} from "./recording.types"
export type {
  RecordingController,
  RecordingOptions,
  RecordingResult,
} from "./recording.types"
const MIMES = ["video/webm;codecs=vp8", "video/webm", "video/mp4"]

const ZIP32_LIMIT = 0xffffffff
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return crc >>> 0
})

async function recordingCrc32(blob: Blob): Promise<number> {
  let crc = 0xffffffff
  // Bound temporary checksum memory even when a browser emits one large chunk.
  const chunkSize = 1024 * 1024
  for (let offset = 0; offset < blob.size; offset += chunkSize) {
    const chunk = new Uint8Array(
      await blob.slice(offset, offset + chunkSize).arrayBuffer()
    )
    for (const byte of chunk) {
      crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ byte) & 0xff]!
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Store already-compressed video and accompanying data without copying video into one buffer. */
export async function createRecordingArchive(
  entries: readonly RecordingArchiveEntry[]
): Promise<Blob> {
  if (entries.length >= 0xffff) {
    throw new Error("Recording archive exceeds ZIP32 entry limits.")
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const names = new Set<string>()
  let localSize = 0
  let directorySize = 0
  const files = entries.map(({ name, blob }) => {
    const encoded = encoder.encode(name)
    if (
      !name ||
      /[\\:]/.test(name) ||
      [...name].some((character) => {
        const code = character.charCodeAt(0)
        return code < 32 || code === 127
      }) ||
      name.split("/").some((part) => !part || part === "." || part === "..") ||
      encoded.length > 0xffff ||
      decoder.decode(encoded) !== name
    ) {
      throw new Error("Invalid recording archive entry name.")
    }
    if (names.has(name)) {
      throw new Error("Duplicate recording archive entry name.")
    }
    names.add(name)
    const offset = localSize
    localSize += 30 + encoded.length + blob.size
    directorySize += 46 + encoded.length
    if (
      !Number.isSafeInteger(blob.size) ||
      blob.size < 0 ||
      localSize + directorySize + 22 >= ZIP32_LIMIT
    ) {
      throw new Error("Recording archive exceeds ZIP32 size limits.")
    }
    return { encoded, blob, offset }
  })
  const parts: BlobPart[] = []
  const directory: BlobPart[] = []
  for (const { encoded, blob, offset } of files) {
    const crc = await recordingCrc32(blob)
    const local = new Uint8Array(30 + encoded.length)
    const header = new DataView(local.buffer)
    header.setUint32(0, 0x04034b50, true)
    header.setUint16(4, 20, true)
    header.setUint16(6, 0x800, true) // UTF-8 names; stored method is zero.
    header.setUint16(12, 33, true) // DOS date: 1980-01-01; time zero.
    header.setUint32(14, crc, true)
    header.setUint32(18, blob.size, true)
    header.setUint32(22, blob.size, true)
    header.setUint16(26, encoded.length, true)
    local.set(encoded, 30)
    parts.push(local, blob)

    const central = new Uint8Array(46 + encoded.length)
    const record = new DataView(central.buffer)
    record.setUint32(0, 0x02014b50, true)
    record.setUint16(4, 20, true)
    // Version, flags, method, timestamp, CRC and sizes have the same layout.
    central.set(local.subarray(4, 28), 6)
    record.setUint32(42, offset, true)
    central.set(encoded, 46)
    directory.push(central)
  }
  const end = new Uint8Array(22)
  const footer = new DataView(end.buffer)
  footer.setUint32(0, 0x06054b50, true)
  footer.setUint16(8, files.length, true)
  footer.setUint16(10, files.length, true)
  footer.setUint32(12, directorySize, true)
  footer.setUint32(16, localSize, true)
  return new Blob([...parts, ...directory, end], { type: "application/zip" })
}

export function createSceneRecording(
  canvas: HTMLCanvasElement,
  options: RecordingOptions = {}
): RecordingController {
  let recorder: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let startedAt = 0
  let error = ""
  let chunks: Blob[] = []
  let bytes = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let completed: RecordingResult | null = null
  let finishPromise: Promise<RecordingResult> | null = null
  let resolveFinish: ((result: RecordingResult) => void) | null = null
  let stopping = false
  let capture: RecordingResult["capture"] = "canvas-reencode"
  function finalize() {
    if (completed) {
      return
    }
    clearTimeout(timer)
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    const mimeType = recorder?.mimeType || "video/webm"
    completed = {
      blob: new Blob(chunks, { type: mimeType }),
      mimeType,
      extension: mimeType.startsWith("video/mp4") ? "mp4" : "webm",
      startedAt,
      endedAt: performance.now(),
      error,
      capture,
    }
    chunks = []
    resolveFinish?.(completed)
    options.onStopped?.(completed)
  }
  function stop(): Promise<RecordingResult> {
    if (!finishPromise) {
      return Promise.reject(new Error("Start a recording first."))
    }
    if (!stopping && !completed) {
      stopping = true
      clearTimeout(timer)
      try {
        if (recorder?.state !== "inactive") {
          recorder?.stop()
        }
        // Inactive can precede final dataavailable/stop on encoder failure.
        // Only onstop finalizes a successfully started recorder.
      } catch (cause) {
        error =
          cause instanceof Error
            ? cause.message
            : "The recorder could not stop cleanly."
        finalize()
      }
    }
    return finishPromise
  }
  function limit(reason: string) {
    if (stopping || completed) {
      return
    }
    error = reason
    options.onLimit?.()
    void stop()
  }
  return {
    start() {
      if (finishPromise) {
        throw new Error("Create a new recorder for each session.")
      }
      const videoBitsPerSecond = options.videoBitsPerSecond ?? 4000000
      if (
        !Number.isFinite(videoBitsPerSecond) ||
        videoBitsPerSecond < 1 ||
        videoBitsPerSecond > 0xffffffff
      ) {
        throw new Error(
          "Recording bitrate must be between 1 and 4,294,967,295 bits per second."
        )
      }
      if (typeof MediaRecorder === "undefined") {
        throw new Error(
          "This browser cannot record video. You can still save gaze coordinates."
        )
      }
      const mimeType = MIMES.find((mime) => MediaRecorder.isTypeSupported(mime))
      if (!mimeType) {
        throw new Error(
          "No supported video recording codec. Use data logging or another browser."
        )
      }
      try {
        if (options.stream) {
          stream = new MediaStream(
            options.stream.getVideoTracks().map((track) => track.clone())
          )
          capture = "usb-track"
        } else {
          if (typeof canvas.captureStream !== "function") {
            throw new Error(
              "This browser cannot capture canvas video. You can still save gaze coordinates."
            )
          }
          stream = canvas.captureStream(30)
        }
        recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond,
        })
        recorder.ondataavailable = (event) => {
          if (!event.data.size || completed) {
            return
          }
          if (
            bytes + event.data.size >
            (options.maxBytes ?? 128 * 1024 * 1024)
          ) {
            limit(
              "Video size limit reached. Save this session and start another."
            )
            return
          }
          chunks.push(event.data)
          bytes += event.data.size
        }
        recorder.onstop = finalize
        recorder.onerror = (event) => {
          error =
            (event as Event & RecorderErrorEvent).error?.message ||
            "The video encoder stopped unexpectedly."
          void stop()
        }
        startedAt = performance.now()
        finishPromise = new Promise((resolve) => {
          resolveFinish = resolve
        })
        recorder.start(1000)
        timer = setTimeout(
          () =>
            limit(
              "Recording duration limit reached. Save this session and start another."
            ),
          options.limitMs ?? 600000
        )
      } catch (cause) {
        stream?.getTracks().forEach((track) => track.stop())
        stream = null
        finishPromise = null
        resolveFinish = null
        recorder = null
        throw cause
      }
    },
    stop,
    dispose() {
      if (finishPromise && !completed) {
        void stop()
      }
    },
  }
}
