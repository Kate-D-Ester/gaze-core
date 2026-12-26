import { afterEach, expect, test } from "bun:test"
import sharp from "sharp"
import { SceneClient } from "../../../frontend/apps/web/src/features/scene-rig/scene-client"
import type {
  SceneFrame,
  SceneHold,
  ScenePrediction,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"
import { renderBoardPixels } from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import type { SceneRigRow, SceneRigStore } from "../db/scene-rigs"
import { fitWearer, type Hardware } from "./solve"

// The production auth module constructs Resend at import time, even with injected sessions.
async function loadRoutes() {
  const missing = process.env.RESEND_API_KEY === undefined
  if (missing) process.env.RESEND_API_KEY = "test-only"
  try {
    return await import("./routes")
  } finally {
    if (missing) delete process.env.RESEND_API_KEY
  }
}
const { sceneRoutes } = await loadRoutes()
const lens = {
  width: 640,
  height: 480,
  fx: 500,
  fy: 500,
  cx: 320,
  cy: 240,
  distortion: [0, 0, 0, 0, 0],
}
const hardware: Hardware = {
  mode: "left",
  rmsPx: 0.1,
  lenses: { scene: lens, left: lens },
  poses: {
    left: {
      rotation: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
      translation: [-17, 14, 25],
    },
  },
}

function frame(time: number, x = 0): SceneFrame {
  const length = Math.hypot(x, 1)
  return {
    seq: time,
    now: time + 15,
    scene: { time, width: 640, height: 480 },
    left: {
      time,
      confidence: 0.95,
      origin: [0, 0, 60],
      direction: [-x / length, 0, -1 / length],
    },
  }
}

function hold(start: number, x: number): SceneHold {
  return {
    pixel: [320 + 500 * x, 240],
    frames: Array.from({ length: 8 }, (_, index) =>
      frame(start + index * 110, x)
    ),
  }
}
const holds = [hold(1000, 0), hold(3000, 0.2)]
let stop: (() => Promise<void>) | undefined
afterEach(async () => {
  await stop?.()
})

function serve() {
  const row: SceneRigRow = {
    id: crypto.randomUUID(),
    name: "Desk",
    revision: 1,
    active: true,
    hardware,
    wearer: fitWearer(hardware, holds),
  }
  const owns = (owner: string, id: string) => owner === "owner" && id === row.id
  const store: SceneRigStore = {
    async list(owner) {
      return owner === "owner" ? [row] : []
    },
    async get(owner, id) {
      return owns(owner, id) ? row : null
    },
    async activate(owner, id) {
      return owns(owner, id) ? row : null
    },
    async remove(owner, id) {
      return owns(owner, id)
    },
    async create() {
      throw Error("Unexpected creation")
    },
    async saveWearer(owner, id, revision, wearer) {
      if (!owns(owner, id) || revision !== row.revision) return null
      row.wearer = wearer
      row.revision++
      return row
    },
  }
  const session = { valid: true }
  const app = sceneRoutes(async (headers) => {
    const token = headers.get("authorization")
    if (!session.valid || !token?.startsWith("Bearer ")) return null
    const id = token.slice(7)
    return { account: { id, label: id }, check: async () => session.valid }
  }, store).listen({ hostname: "127.0.0.1", port: 0 })
  stop = async () => {
    await app.stop(true)
  }
  const url = "http://127.0.0.1:" + app.server!.port
  const client = new SceneClient(url, "owner")
  function post(path: string, body: unknown) {
    return fetch(url + "/api/scene/" + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer owner",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    })
  }
  return { url, client, row, session, post }
}

test("shared client calibrates, rejects stale revisions and projects a new ray", async () => {
  const { client, row } = serve()
  const [initial] = await client.list()
  expect(initial).toMatchObject({ id: row.id, ready: true, revision: 1 })
  expect(initial).not.toHaveProperty("wearer")
  const updated = await client.calibrate(row.id, { revision: 1, holds })
  expect(updated.revision).toBe(2)
  await expect(
    client.calibrate(row.id, { revision: 1, holds })
  ).rejects.toThrow("Reload")
  await expect(
    client.connect(
      initial,
      () => {},
      () => {}
    )
  ).rejects.toThrow("Reload")
  const result = Promise.withResolvers<ScenePrediction>()
  const stream = await client.connect(updated, result.resolve, result.reject)
  try {
    stream.send(frame(5000, -0.1))
    const point = await result.promise
    expect(point.seq).toBe(5000)
    expect(point.pixel?.[0]).toBeCloseTo(270, 5)
    expect(point.pixel?.[1]).toBeCloseTo(240, 5)
  } finally {
    stream.close()
  }
})

test("requires user sessions and scopes rig operations to their owner", async () => {
  const { url, client, row } = serve()
  let denied = 0
  for (const bearer of [undefined, "gaze_test"]) {
    await expect(
      new SceneClient(url, bearer, () => denied++).list()
    ).rejects.toThrow("Sign in")
  }
  expect(denied).toBe(2)
  const other = new SceneClient(url, "other")
  const [rig] = await client.list()
  expect(await other.list()).toEqual([])
  await expect(other.activate(row.id)).rejects.toThrow("unavailable")
  await expect(other.remove(row.id)).rejects.toThrow("unavailable")
  await expect(other.calibrate(row.id, { revision: 1, holds })).rejects.toThrow(
    "unavailable"
  )
  await expect(
    other.connect(
      rig,
      () => {},
      () => {}
    )
  ).rejects.toThrow("Reload")
})

test("rejects malformed REST payloads before processing", async () => {
  const { post, row, url } = serve()
  const malformed = await fetch(url + "/api/scene/ticket", {
    method: "POST",
    headers: {
      Authorization: "Bearer owner",
      "Content-Type": "application/json",
    },
    body: "{",
  })
  expect(malformed.status).toBe(400)
  expect(
    (await post("ticket", { id: row.id, revision: 1, owner: "other" })).status
  ).toBe(400)
  expect((await post("rigs", { name: "Incomplete" })).status).toBe(400)
  expect(
    (await post("rigs/" + row.id + "/wearer", { revision: 1, holds: [] }))
      .status
  ).toBe(400)
  expect(
    (await post("observe", { role: "scene", jpeg: "invalid" })).status
  ).toBe(400)
})

function closeCode(url: string, ticket: string, onReady?: () => unknown) {
  return new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(
      url.replace(/^http/, "ws") + "/api/scene/stream"
    )
    let ready = false
    socket.onopen = () => socket.send(JSON.stringify({ ticket }))
    socket.onmessage = (event) => {
      if (ready || !onReady || !JSON.parse(event.data).ready) {
        reject(Error("Unexpected stream response"))
        socket.close()
        return
      }
      ready = true
      socket.send(JSON.stringify(onReady()))
    }
    socket.onclose = (event) => {
      if (onReady && !ready) reject(Error("Stream failed before ready"))
      else resolve(event.code)
    }
  })
}

for (const reason of [
  "malformed",
  "revoked",
  "revision",
  "inactive",
] as const) {
  test("single-use ticket and stream rejection for " + reason, async () => {
    const { url, post, row, session } = serve()
    const response = await post("ticket", { id: row.id, revision: 1 })
    expect(response.status).toBe(200)
    const { ticket } = (await response.json()) as { ticket: string }
    const code = await closeCode(url, ticket, () => {
      if (reason === "malformed") return { ...frame(5000), jpeg: "unexpected" }
      if (reason === "revoked") session.valid = false
      if (reason === "revision") row.revision++
      if (reason === "inactive") row.active = false
      return frame(5000)
    })
    expect(code).toBe(
      { malformed: 4400, revoked: 4401, revision: 4409, inactive: 4409 }[reason]
    )
    expect(await closeCode(url, ticket)).toBe(4401)
  })
}

test("shared client uploads an encoded scene board JPEG and rejects the wrong role", async () => {
  const { client } = serve()
  const { data, width, height } = await renderBoardPixels({
    role: "scene",
    columns: 7,
    rows: 5,
    squareMm: 8,
  })
  const jpeg = await sharp(Buffer.from(data), {
    raw: { width, height, channels: 4 },
  })
    .jpeg()
    .toBuffer()
  const encoded = jpeg.toString("base64")
  const view = await client.observe("scene", encoded)
  expect(view).toMatchObject({ width, height })
  expect(view.ids).toHaveLength(24)
  expect(view.points).toHaveLength(24)
  await expect(client.observe("left", encoded)).rejects.toThrow(
    "Could not read"
  )
}, 15000)

test("new eye locks must pass a held-out check without replacing the saved fit", async () => {
  const { client, row } = serve()
  const saved = row.wearer
  const validate = (target: SceneHold) =>
    client.calibrate(row.id, { revision: 1, checkOnly: true, holds: [target] })
  const target = hold(6000, 0.07)
  const check = await validate(target)
  expect(check.worstDegrees).toBeLessThan(0.001)
  await expect(validate({ ...target, pixel: [370, 240] })).rejects.toThrow(
    "Missed 0.5°"
  )
  await expect(validate({ ...target, depthMm: 600 })).rejects.toThrow(
    "Leave depth blank"
  )
  expect(row.wearer).toBe(saved)
  expect(row.revision).toBe(1)
  row.wearer = null
  await expect(validate(target)).rejects.toThrow("Fit the wearer")
})
