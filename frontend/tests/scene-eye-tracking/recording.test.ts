import { afterEach, beforeEach, expect, test } from "bun:test"
import { createSceneRecording } from "../../apps/web/src/features/scene-eye-tracking/recording"
import * as recording from "../../apps/web/src/features/scene-eye-tracking/recording"
const original = globalThis.MediaRecorder
let last: any, stopped: number
class FakeRecorder {
  static isTypeSupported = (mime: string) => mime.startsWith("video/mp4")
  mimeType: string
  videoBitsPerSecond?: number
  state = "inactive"
  ondataavailable: any
  onstop: any
  onerror: any
  constructor(
    _stream: unknown,
    options: { mimeType?: string; videoBitsPerSecond?: number }
  ) {
    this.mimeType = options.mimeType || "video/mp4"
    this.videoBitsPerSecond = options.videoBitsPerSecond
    last = this
  }
  start() {
    this.state = "recording"
  }
  stop() {
    if (this.state === "inactive") throw new Error("already stopped")
    this.state = "inactive"
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(["last"]) })
      this.onstop?.()
    })
  }
}
const canvas = () =>
  ({
    captureStream: () => ({ getTracks: () => [{ stop: () => stopped++ }] }),
  }) as unknown as HTMLCanvasElement
beforeEach(() => {
  globalThis.MediaRecorder = FakeRecorder as any
  stopped = 0
})
afterEach(() => {
  globalThis.MediaRecorder = original
})
test("selects a supported codec, finalizes concurrent stop once, and releases recording tracks", async () => {
  const r = createSceneRecording(canvas())
  r.start()
  last.ondataavailable({ data: new Blob(["first"]) })
  const a = r.stop(),
    b = r.stop(),
    result = await a
  expect(await b).toBe(result)
  expect(await result.blob.text()).toBe("firstlast")
  expect(result.extension).toBe("mp4")
  expect(result.mimeType).toBe("video/mp4")
  expect(stopped).toBe(1)
  r.dispose()
  expect(result.blob.size).toBe(9)
})
test("recorder failure preserves partial raw video and a readable error", async () => {
  const r = createSceneRecording(canvas())
  r.start()
  last.ondataavailable({ data: new Blob(["partial"]) })
  last.onerror({ error: new Error("Encoder stopped") })
  const result = await r.stop()
  expect(result.error).toContain("Encoder stopped")
  expect(await result.blob.text()).toBe("partiallast")
})
test("size limit finalizes bounded data and notifies the session", async () => {
  let limited = false
  const r = createSceneRecording(canvas(), {
    maxBytes: 10,
    onLimit: () => {
      limited = true
    },
  })
  r.start()
  last.ondataavailable({ data: new Blob(["12345"]) })
  last.ondataavailable({ data: new Blob(["1234567"]) })
  const result = await r.stop()
  expect(limited).toBe(true)
  expect(result.blob.size).toBeLessThanOrEqual(10)
  expect(result.error).toContain("limit")
})
test("unsupported recording and canvas capture return clear failure", () => {
  globalThis.MediaRecorder = undefined as any
  expect(() => createSceneRecording(canvas()).start()).toThrow("record")
  globalThis.MediaRecorder = FakeRecorder as any
  expect(() => createSceneRecording({} as HTMLCanvasElement).start()).toThrow(
    "capture"
  )
})

test("startup encoder failure releases capture without reporting a completed recording", () => {
  let completed = 0
  globalThis.MediaRecorder = class extends FakeRecorder {
    start() {
      throw new Error("Encoder unavailable")
    }
  } as any
  const r = createSceneRecording(canvas(), { onStopped: () => completed++ })
  expect(() => r.start()).toThrow("Encoder unavailable")
  r.dispose()
  expect(stopped).toBe(1)
  expect(completed).toBe(0)
})

test("browser inactive-error-data-stop ordering preserves its final chunk", async () => {
  const r = createSceneRecording(canvas())
  r.start()
  last.state = "inactive"
  last.onerror({ error: new Error("Encoder failure") })
  const stoppedResult = r.stop()
  last.ondataavailable({ data: new Blob(["final partial video"]) })
  last.onstop()
  const result = await stoppedResult
  expect(await result.blob.text()).toBe("final partial video")
  expect(result.error).toContain("Encoder failure")
})

test("recording preserves its default bitrate and accepts a requested bitrate", async () => {
  for (const [requested, expected] of [
    [undefined, 4000000],
    [12000000, 12000000],
  ] as const) {
    const controller = createSceneRecording(canvas(), {
      videoBitsPerSecond: requested,
    })
    controller.start()
    expect(last.videoBitsPerSecond).toBe(expected)
    await controller.stop()
  }
})

test("invalid bitrates fail before acquiring a recording track", () => {
  for (const value of [0, -1, NaN, Infinity, 0x100000000]) {
    expect(() =>
      createSceneRecording(canvas(), { videoBitsPerSecond: value }).start()
    ).toThrow("bitrate")
  }
  expect(stopped).toBe(0)
})

test("stored ZIP exports UTF-8 paths, known CRC32, payloads and matching directory offsets", async () => {
  expect(typeof recording.createRecordingArchive).toBe("function")
  const archive = await recording.createRecordingArchive([
    { name: "camera.webm", blob: new Blob(["123456789"]) },
    { name: "metadata/é.json", blob: new Blob(["{}"]) },
    { name: "empty.txt", blob: new Blob() },
  ])
  expect(archive.type).toBe("application/zip")
  const bytes = new Uint8Array(await archive.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const end = bytes.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  expect(view.getUint16(end + 10, true)).toBe(3)
  let central = view.getUint32(end + 16, true)
  expect(central + view.getUint32(end + 12, true)).toBe(end)
  const expected = [
    ["camera.webm", "123456789", 0xcbf43926],
    ["metadata/é.json", "{}", 0xa3a6bf43],
    ["empty.txt", "", 0],
  ] as const
  for (const [name, content, crc] of expected) {
    expect(view.getUint32(central, true)).toBe(0x02014b50)
    const offset = view.getUint32(central + 42, true)
    const nameLength = view.getUint16(central + 28, true)
    expect(view.getUint32(offset, true)).toBe(0x04034b50)
    expect(view.getUint16(offset + 6, true)).toBe(0x800)
    expect(view.getUint16(offset + 8, true)).toBe(0)
    expect(view.getUint32(offset + 14, true)).toBe(crc)
    expect(view.getUint32(central + 16, true)).toBe(crc)
    expect(view.getUint32(offset + 18, true)).toBe(content.length)
    expect(view.getUint32(offset + 22, true)).toBe(content.length)
    expect(
      new TextDecoder().decode(
        bytes.slice(offset + 30, offset + 30 + nameLength)
      )
    ).toBe(name)
    expect(
      new TextDecoder().decode(
        bytes.slice(central + 46, central + 46 + nameLength)
      )
    ).toBe(name)
    expect(
      new TextDecoder().decode(
        bytes.slice(
          offset + 30 + nameLength,
          offset + 30 + nameLength + content.length
        )
      )
    ).toBe(content)
    central += 46 + nameLength
  }
  expect(central).toBe(end)
})

test("ZIP checksum reads bounded slices instead of materializing the complete video", async () => {
  const sizes: number[] = []
  class VideoBlob extends Blob {
    override arrayBuffer(): Promise<ArrayBuffer> {
      throw new Error("Whole video read")
    }
    override slice(start?: number, end?: number, type?: string) {
      const part = super.slice(start, end, type)
      sizes.push(part.size)
      return part
    }
  }
  const video = new VideoBlob([new Uint8Array(2 * 1024 * 1024 + 3)])
  const archive = await recording.createRecordingArchive([
    { name: "camera.webm", blob: video },
  ])
  expect(archive.size).toBeGreaterThan(video.size)
  expect(sizes.reduce((sum, n) => sum + n, 0)).toBe(video.size)
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1024 * 1024)
})

test("ZIP rejects unsafe, ambiguous and duplicate entry names", async () => {
  for (const name of [
    "",
    "/video",
    "../video",
    "a/../video",
    "./video",
    "a//b",
    "a/",
    "a\\b",
    "C:video",
    "bad\0name",
    "\ud800",
    "a".repeat(65536),
  ]) {
    await expect(
      recording.createRecordingArchive([{ name, blob: new Blob() }])
    ).rejects.toThrow("name")
  }
  await expect(
    recording.createRecordingArchive([
      { name: "video", blob: new Blob() },
      { name: "video", blob: new Blob() },
    ])
  ).rejects.toThrow("Duplicate")
})

test("ZIP32 refuses overflow before reading any video and supports an empty archive", async () => {
  const huge = {
    size: 0xffffffff,
    slice() {
      throw new Error("Must not read")
    },
  } as unknown as Blob
  await expect(
    recording.createRecordingArchive([{ name: "video", blob: huge }])
  ).rejects.toThrow("ZIP32")
  const entries = Array.from({ length: 65535 }, (_, i) => ({
    name: String(i),
    blob: new Blob(),
  }))
  await expect(recording.createRecordingArchive(entries)).rejects.toThrow(
    "ZIP32"
  )
  const archive = await recording.createRecordingArchive([])
  expect(archive.size).toBe(22)
  expect(new DataView(await archive.arrayBuffer()).getUint32(0, true)).toBe(
    0x06054b50
  )
})
