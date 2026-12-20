import { expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import {
  configurePreview,
  usePreviewOutput,
} from "../../apps/web/src/features/remote-eye-tracking/preview"
import { useServerPoint } from "../../apps/web/src/features/remote-eye-tracking/use-server-point"
import type {
  CalibrationSample,
  RemoteCalibration,
  RemoteObservation,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import type { PreviewOutput } from "../../apps/web/src/features/remote-eye-tracking/preview.types"

if (typeof document === "undefined") GlobalRegistrator.register()
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")

test("desktop publishes only server responses and clears output on disconnect", async () => {
  const original = globalThis.WebSocket
  const outputs: PreviewOutput[] = []
  const requests: string[] = []
  const samples: CalibrationSample[] = []
  const model = { mode: "webcam" } as RemoteCalibration
  const root = createRoot(document.createElement("div"))
  let socket: Connection
  class Connection {
    static OPEN = 1
    readyState = 1
    onmessage?: (e: { data: string }) => void
    onopen?: () => void
    onclose?: () => void
    constructor() {
      socket = this
    }
    receive(value: unknown) {
      this.onmessage?.({ data: JSON.stringify(value) })
    }
    send(message: string) {
      requests.push(message)
    }
    close() {
      this.readyState = 3
    }
  }
  const observation = {
    timestamp: performance.now() - 250,
    timing: { endToEndMs: 250 },
    quality: 1,
    basePoint: [0.99, 0.99],
  } as RemoteObservation
  function Tracker({ epoch }: { epoch: number }) {
    const { reading } = useServerPoint(model, samples, observation, epoch)
    usePreviewOutput(
      !!reading,
      true,
      reading?.observation ?? null,
      reading?.point ?? null
    )
    return null
  }
  try {
    Object.assign(globalThis, { WebSocket: Connection })
    let tickets = 0
    configurePreview({
      desktop: true,
      endpoint: "http://localhost",
      ticket: async () => String(++tickets),
      publish: (value) => outputs.push(value),
    })
    await act(async () => root.render(createElement(Tracker, { epoch: 0 })))
    expect(outputs.at(-1)?.point).toBeNull()
    await act(async () => {
      socket.onopen?.()
      socket.receive({ type: "authorized" })
      socket.receive({ type: "ready" })
    })
    expect(JSON.parse(requests[0]!)).toEqual({ ticket: "1" })
    // The latest camera sample is sent as soon as calibration is ready.
    expect(JSON.parse(requests.at(-1)!)).toMatchObject({
      type: "frame",
      epoch: 0,
    })
    expect(tickets).toBe(1)
    await act(async () =>
      socket.receive({ type: "point", sequence: 1, point: [0.12, 0.34] })
    )
    expect(outputs.at(-1)?.point).toEqual([0.12, 0.34])
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 160))
    })
    expect(outputs.at(-1)?.point).toEqual([0.12, 0.34])
    await act(async () => socket.onclose?.())
    expect(outputs.at(-1)?.point).toBeNull()
    await act(async () => root.render(createElement(Tracker, { epoch: 2 })))
    expect(outputs.at(-1)?.point).toBeNull()
  } finally {
    await act(async () => root.unmount())
    configurePreview(undefined)
    Object.assign(globalThis, { WebSocket: original })
  }
})
