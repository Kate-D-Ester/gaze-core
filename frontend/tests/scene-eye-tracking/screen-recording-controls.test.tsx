import { afterEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
if (typeof document === "undefined") GlobalRegistrator.register()
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { ScreenRecordingControls } =
  await import("../../apps/web/src/features/gaze-recording/screen-recording-controls")

const oldRecorder = globalThis.MediaRecorder
const oldContext = HTMLCanvasElement.prototype.getContext
const oldCapture = HTMLCanvasElement.prototype.captureStream
const oldCreate = URL.createObjectURL
const oldRevoke = URL.revokeObjectURL
const oldClick = HTMLAnchorElement.prototype.click
const oldRaf = globalThis.requestAnimationFrame
const oldCancel = globalThis.cancelAnimationFrame
let root: ReturnType<typeof createRoot> | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  globalThis.MediaRecorder = oldRecorder
  HTMLCanvasElement.prototype.getContext = oldContext
  HTMLCanvasElement.prototype.captureStream = oldCapture
  URL.createObjectURL = oldCreate
  URL.revokeObjectURL = oldRevoke
  HTMLAnchorElement.prototype.click = oldClick
  globalThis.requestAnimationFrame = oldRaf
  globalThis.cancelAnimationFrame = oldCancel
})

test("records screen gaze with camera video and retains data after stopping", async () => {
  const blobs: Blob[] = []
  URL.createObjectURL = (blob) => {
    blobs.push(blob as Blob)
    return `blob:test-${blobs.length}`
  }
  URL.revokeObjectURL = () => {}
  HTMLAnchorElement.prototype.click = () => {}
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage() {},
    fillRect() {},
  })) as typeof HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.captureStream = (() => ({
    getTracks: () => [{ stop() {} }],
  })) as typeof HTMLCanvasElement.prototype.captureStream
  globalThis.MediaRecorder = class {
    static isTypeSupported() {
      return true
    }
    mimeType = "video/webm"
    state = "inactive"
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    constructor(_stream: MediaStream, _options: MediaRecorderOptions) {}
    start() {
      this.state = "recording"
    }
    stop() {
      this.state = "inactive"
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(["video"]) })
        this.onstop?.()
      })
    }
  } as unknown as typeof MediaRecorder
  const host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  const source = document.createElement("canvas")
  source.width = 640
  source.height = 480
  const calibration = {}
  const getSource = () => source
  const props = {
    point: [0.25, 0.75] as [number, number],
    timestamp: performance.now(),
    usable: true,
    invalidReason: undefined as string | undefined,
    enabled: true,
    width: 640,
    height: 480,
    calibration,
    alignment: null,
    offset: [0, 0] as [number, number],
    getSource,
    name: "screen",
    historyKind: "screen" as const,
  }
  const render = async (next = props) =>
    act(async () => root!.render(createElement(ScreenRecordingControls, next)))
  await render()
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Record"))!
      .click()
  )
  await new Promise((resolve) => setTimeout(resolve, 30))
  await render({ ...props, timestamp: performance.now() })
  await new Promise((resolve) => setTimeout(resolve, 30))
  await render({
    ...props,
    timestamp: performance.now(),
    usable: false,
    invalidReason: "outside-calibrated-head-range",
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  await render({ ...props, timestamp: performance.now(), point: [0.75, 0.25] })
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Stop"))!
      .click()
  )
  await act(async () => {})
  expect(host.textContent).toContain("Camera video")
  await act(async () =>
    Array.from(host.querySelectorAll("button"))
      .find((b) => b.textContent?.includes("Session JSON"))!
      .click()
  )
  const data = JSON.parse(await blobs.at(-1)!.text())
  expect(data.coordinates).toBe("normalized-screen")
  expect(
    data.measurements.map((sample: { position: unknown }) => sample.position)
  ).toEqual([[0.25, 0.75], null, [0.75, 0.25]])
  expect(data.measurements[1]).toMatchObject({
    valid: false,
    reason: "outside-calibrated-head-range",
  })
  host.remove()
})
