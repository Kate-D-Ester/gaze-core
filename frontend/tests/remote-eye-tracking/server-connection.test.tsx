import { expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import {
  configurePreview,
  usePreviewOutput,
} from "../../apps/web/src/features/remote-eye-tracking/preview"
import { webcamMotion } from "../../apps/web/src/features/remote-eye-tracking/calibration"
import { useServerPoint } from "../../apps/web/src/features/remote-eye-tracking/use-server-point"
import type {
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
  let observation = {
    timestamp: performance.now() - 410,
    timing: { endToEndMs: 410 },
    quality: 1,
    basePoint: [0.99, 0.99],
  } as RemoteObservation
  let areaWeight: number | undefined
  function Tracker({ epoch }: { epoch: number }) {
    const { reading } = useServerPoint(model, observation, epoch)
    areaWeight = reading?.observation.serviceAreaWeight
    usePreviewOutput(
      !!reading,
      true,
      reading?.observation ?? null,
      reading?.point ?? null,
      reading ? webcamMotion(reading.observation) : undefined,
      undefined,
      reading?.maxAgeMs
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
      socket.receive({
        type: "point",
        sequence: 1,
        point: [0.12, 0.34],
        stabilized: true,
        areaWeight: 0.35,
      })
    )
    expect(areaWeight).toBe(0.35)
    expect(outputs.at(-1)?.motion).toEqual({ stabilized: true })
    expect(outputs.at(-1)?.point).toEqual([0.12, 0.34])
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 210))
    })
    expect(outputs.at(-1)?.point).toEqual([0.12, 0.34])
    // Replies every 210 ms with 370 ms of camera + network latency.
    // A fixed 150 ms grace period makes the dot blink between replies.
    observation = {
      ...observation,
      timestamp: performance.now() - 370,
      timing: { endToEndMs: 30 },
    } as RemoteObservation
    await act(async () => root.render(createElement(Tracker, { epoch: 0 })))
    await act(async () =>
      socket.receive({ type: "point", sequence: 2, point: [0.4, 0.6] })
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 185))
    })
    expect(outputs.at(-1)?.point).toEqual([0.4, 0.6])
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

test("webcam validation pipelines bounded frames and scores replies against their own camera timestamps", async () => {
  const original = globalThis.WebSocket
  const root = createRoot(document.createElement("div"))
  const model = { mode: "webcam" } as RemoteCalibration
  const sent: number[] = []
  let socket: Connection
  class Connection {
    static OPEN = 1
    readyState = 1
    onmessage?: (event: { data: string }) => void
    constructor() {
      socket = this
    }
    send(data: string) {
      sent.push(JSON.parse(data).observation.timestamp)
    }
    receive(data: object) {
      this.onmessage?.({ data: JSON.stringify(data) })
    }
    close() {
      this.readyState = 3
    }
  }
  let result: number | undefined
  function Tracker({ sample }: { sample: RemoteObservation }) {
    result = useServerPoint(model, sample, 0, undefined, true).reading
      ?.observation.timestamp
    return null
  }
  try {
    Object.assign(globalThis, { WebSocket: Connection })
    configurePreview({
      desktop: true,
      endpoint: "http://localhost",
      ticket: async () => "ticket",
    })
    const start = performance.now()
    const render = (timestamp: number) =>
      act(async () =>
        root.render(
          createElement(Tracker, {
            sample: { timestamp, quality: 1 } as RemoteObservation,
          })
        )
      )
    await render(start - 450)
    await act(async () => socket.receive({ type: "ready" }))
    for (let i = 0; i < 6; i++) await render(start - 380 + i * 40)
    expect(sent).toEqual([start - 380, start - 340, start - 300, start - 260])
    await act(async () =>
      socket.receive({ type: "point", sequence: 1, point: [0.5, 0.5] })
    )
    expect(result).toBe(start - 380)
    expect(sent.at(-1)).toBe(start - 180)
    await act(async () =>
      socket.receive({ type: "point", sequence: 3, point: [0.4, 0.3] })
    )
    await act(async () =>
      socket.receive({ type: "point", sequence: 2, point: [0.2, 0.1] })
    )
    expect(result).toBe(start - 300)
    // A valid delayed response belongs to the original dot, even on a slow connection.
    const delayed = performance.now() - 660
    await render(delayed)
    await act(async () =>
      socket.receive({ type: "point", sequence: 6, point: [0.3, 0.4] })
    )
    expect(result).toBe(delayed)
    await render(performance.now() - 1100)
    await act(async () =>
      socket.receive({ type: "point", sequence: 7, point: [0.4, 0.2] })
    )
    expect(result).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    configurePreview(undefined)
    Object.assign(globalThis, { WebSocket: original })
  }
})
