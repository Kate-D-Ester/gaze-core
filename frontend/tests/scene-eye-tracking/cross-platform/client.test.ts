import { expect, test } from "bun:test"
import { SceneClient } from "../../../apps/web/src/features/scene-rig/scene-client"
import type {
  SceneFrame,
  ScenePrediction,
  SceneRig,
} from "../../../apps/web/src/features/scene-rig/scene.types"
import { sceneLens } from "./fixtures"

const rig: SceneRig = {
  id: "fixture",
  revision: 4,
  name: "test",
  mode: "left",
  lenses: { scene: sceneLens(640), left: sceneLens(320) },
  active: true,
  ready: true,
  rmsPx: 0,
  worstDegrees: 1,
  depth: false,
}
const frame: SceneFrame = {
  seq: 1,
  now: 101,
  scene: { time: 100, width: 640, height: 480 },
  left: { time: 100, confidence: 1, origin: [0, 0, 33], direction: [0, 0, -1] },
}

class Socket {
  readyState = 1
  bufferedAmount = 0
  sent: unknown[] = []
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  constructor(readonly url: string) {
    queueMicrotask(() => this.onopen?.())
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
    if (this.sent.length === 1) {
      this.receive({ ready: true })
    }
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
  close() {
    this.readyState = 3
  }
}

for (const auth of ["cookie", "bearer"]) {
  test(
    "scene client " + auth + " handles ordered numeric frames and fails closed",
    async () => {
      const originalFetch = globalThis.fetch
      const originalSocket = globalThis.WebSocket
      const sockets: Socket[] = []
      let expired = false
      const calls: Request[] = []
      try {
        globalThis.fetch = Object.assign(
          async (input: RequestInfo | URL, init?: RequestInit) => {
            calls.push(new Request(input, init))
            if (calls.length === 1) {
              return Response.json({ ticket: "fixture" })
            }
            return Response.json({ error: "expired" }, { status: 401 })
          },
          { preconnect: originalFetch.preconnect }
        ) as typeof fetch
        globalThis.WebSocket = class extends Socket {
          constructor(url: string) {
            super(url)
            sockets.push(this)
          }
        } as unknown as typeof WebSocket
        const client = new SceneClient(
          "https://scene.invalid/",
          auth === "cookie" ? undefined : "fixture",
          () => {
            expired = true
          }
        )
        const points: ScenePrediction[] = []
        const errors: string[] = []
        const stream = await client.connect(
          rig,
          (p) => points.push(p),
          (e) => errors.push(e)
        )
        const socket = sockets[0]
        expect(calls[0].url).toBe("https://scene.invalid/api/scene/ticket")
        expect(calls[0].headers.get("Authorization")).toBe(
          auth === "cookie" ? null : "Bearer fixture"
        )
        expect(await calls[0].json()).toEqual({ id: rig.id, revision: 4 })
        expect(socket.url).toBe("wss://scene.invalid/api/scene/stream")
        stream.send(frame)
        stream.send(frame)
        socket.bufferedAmount = 10000
        stream.send({ ...frame, seq: 2 })
        expect(socket.sent).toEqual([{ ticket: "fixture" }, frame])
        const result: ScenePrediction = {
          seq: 1,
          pixel: [320, 240],
          depthMm: null,
        }
        socket.receive(result)
        socket.receive(result)
        socket.bufferedAmount = 0
        stream.send({ ...frame, seq: 2 })
        if (auth === "cookie") {
          socket.receive({ ...result, seq: 2, pixel: [640, 100] })
        } else {
          socket.receive({ ...result, seq: 2, depthMm: 400 })
        }
        expect(points).toEqual([result])
        expect(errors).toHaveLength(1)
        expect(socket.readyState).toBe(3)
        await expect(client.list()).rejects.toThrow("expired")
        expect(expired).toBe(true)
      } finally {
        globalThis.fetch = originalFetch
        globalThis.WebSocket = originalSocket
      }
    }
  )
}
