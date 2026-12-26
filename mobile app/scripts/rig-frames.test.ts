import { expect, test } from "bun:test"
import {
  nextFrame,
  collect,
  synchronized,
  sides,
} from "../src/domain/rig-frames"
import type {
  SceneFrame,
  SceneHold,
  SceneRig,
  SceneMode,
} from "../src/domain/scene-client"
import type { EyeObservation, SceneObservation } from "../src/cameras/types"
import { frameSchema, calibrationSchema } from "../../backend/src/scene/input"

const size = { width: 640, height: 480 }
function sample(
  mode: SceneMode,
  time: number,
  previous?: SceneFrame,
  lag = 20,
) {
  const rig = {
    mode,
    lenses: { scene: size, right: size, left: size },
  } as SceneRig
  const scene = {
    ...size,
    timestampNs: time * 1e6,
    hands: [],
    frameId: time,
    marker: null,
  } as SceneObservation
  const eye = {
    ...size,
    timestampNs: (time - lag) * 1e6,
    pupil: { confidence: 0.94 },
    gazeRay: { origin: [0, 0, 0], direction: [0, 0, 1], resolutionDegrees: 0.04 },
    jpegBase64: "PRIVATE",
  } as unknown as EyeObservation
  return nextFrame(rig, scene, { left: eye, right: eye }, previous)
}
for (const mode of ["left", "right", "both"] as const) {
  test(
    mode + " sends only the required numeric rays and fresh camera stamps",
    () => {
      const frame = sample(mode, 1000)!
      expect(frame[sides(mode)[0]!]!.resolutionDegrees).toBe(0.04)
      expect(frameSchema.parse(frame)).toEqual(frame)
      expect(Object.keys(frame).sort()).toEqual(
        ["seq", "now", "scene", ...sides(mode)].sort(),
      )
      expect(JSON.stringify(frame)).not.toContain("PRIVATE")
      expect(sample(mode, 1000, frame)).toBeUndefined()
      expect(sample(mode, 1100, frame, 101)).toBeUndefined()
      expect(sample(mode, 1100, frame, 100)).toBeDefined()
    },
  )
  test(
    mode + " verifies every camera covers 720 ms and 8 unique frames",
    () => {
      let previous: SceneFrame | undefined
      const holds: SceneHold[] = []
      for (const start of [1000, 3000]) {
        const hold: SceneHold = { pixel: [start / 10, 100], frames: [] }
        for (let i = 0; i < 9; i++) {
          previous = sample(mode, start + i * 100, previous)!
          expect(collect(hold, previous)).toBe(i === 8)
        }
        holds.push(hold)
      }
      expect(calibrationSchema.safeParse({ revision: 1, holds }).success).toBe(
        true,
      )
    },
  )
}
test("long gap restarts hold and unsynchronized Y snapshots fail before upload", () => {
  const hold: SceneHold = { pixel: [100, 100], frames: [] }
  collect(hold, sample("both", 1000)!)
  collect(hold, sample("both", 1351)!)
  expect(hold.frames.length).toBe(1)
  expect(() =>
    synchronized([
      { time: 100, jpeg: "" },
      { time: 201, jpeg: "" },
    ]),
  ).toThrow()
})

test("shared mobile client sends a one-use ticket then image-free samples and receives server pixels", async () => {
  const { SceneClient } = await import("./scene-client-entry")
  const originalFetch = globalThis.fetch
  const originalSocket = globalThis.WebSocket
  const sent: string[] = []
  const points: unknown[] = []
  class Socket {
    readyState = 1
    bufferedAmount = 0
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    constructor() {
      queueMicrotask(() => this.onopen?.())
    }
    send(data: string) {
      sent.push(data)
      const result =
        sent.length === 1
          ? { ready: true }
          : { seq: 1, pixel: [45, 67], depthMm: null }
      this.onmessage?.({ data: JSON.stringify(result) })
    }
    close() {}
  }
  try {
    globalThis.WebSocket = Socket as unknown as typeof WebSocket
    globalThis.fetch = (async (url, options) => {
      expect(String(url)).toBe("https://example.invalid/api/scene/ticket")
      expect(options?.credentials).toBe("omit")
      expect(JSON.parse(String(options?.body))).toEqual({
        id: "test",
        revision: 3,
      })
      return Response.json({ ticket: "single-use" })
    }) as typeof fetch
    const client = new SceneClient("https://example.invalid", "simulation")
    const rig = {
      id: "test",
      revision: 3,
      mode: "both",
      lenses: { scene: size },
    } as SceneRig
    const stream = await client.connect(
      rig,
      (p) => points.push(p),
      (message) => {
        throw Error(message)
      },
    )
    const frame = sample("both", 1000)!
    stream.send(frame)
    stream.send(frame)
    stream.close()
    expect(sent.map((value) => JSON.parse(value))).toEqual([
      { ticket: "single-use" },
      frame,
    ])
    expect(points).toEqual([{ seq: 1, pixel: [45, 67], depthMm: null }])
  } finally {
    globalThis.fetch = originalFetch
    globalThis.WebSocket = originalSocket
  }
})
