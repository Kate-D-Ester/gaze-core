import { Elysia } from "elysia"
import { authorize } from "../tracking/routes"
import { clientOrigins } from "../lib/frontend-origins"
import {
  sceneRigStore,
  type SceneRigRow,
  type SceneRigStore,
} from "../db/scene-rigs"
import { fitHardware } from "./hardware"
import {
  depthCheck,
  fitWearer,
  verifyWearer,
  projectScene,
  type Hardware,
  type Wearer,
} from "./solve"
import { observeCard } from "./observe"
import {
  calibrationSchema,
  frameSchema,
  helloSchema,
  idSchema,
  observeSchema,
  setupSchema,
  ticketSchema,
} from "./input"
import type {
  SceneRig,
  SceneFrame,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"

type Permission = NonNullable<Awaited<ReturnType<typeof authorize>>>
type Grant = {
  access: Permission
  id: string
  revision: number
  until: number
  checkVergenceDegrees?: number
  planeMm?: number
}
type Connection = { grant: Grant; last?: SceneFrame; busy: boolean }
type CheckedSession = Omit<Grant, "access"> & { owner: string }
const allowed = (request: Request) => {
  const origin = request.headers.get("origin")
  return !origin || clientOrigins().includes(origin)
}
function summary(row: SceneRigRow): SceneRig {
  const hardware = row.hardware as Hardware
  const wearer = row.wearer as Wearer | null
  return {
    id: row.id,
    name: row.name,
    revision: row.revision,
    active: row.active,
    mode: hardware.mode,
    lenses: hardware.lenses,
    rmsPx: hardware.rmsPx,
    ready: !!wearer,
    worstDegrees: wearer?.worstDegrees ?? null,
    depthRelativeWorst: wearer?.depthRelativeWorst ?? null,
    depth: wearer?.depth ?? false,
    planeMm: wearer?.planeMm,
  }
}
function calibrationError(error: unknown) {
  const message = error instanceof Error ? error.message : ""
  // Do not expose internal file names, URLs, native stack traces or DB diagnostics.
  if (!message || message.length > 220 || /[\\/\n]/.test(message))
    return { error: "Calibration failed. Check the images and measurements." }
  return { error: message }
}
function newer(frame: SceneFrame, prior?: SceneFrame) {
  if (!prior) return true
  return (
    frame.seq > prior.seq &&
    frame.now > prior.now &&
    frame.scene.time > prior.scene.time &&
    (!frame.left || frame.left.time > (prior.left?.time ?? -1)) &&
    (!frame.right || frame.right.time > (prior.right?.time ?? -1))
  )
}

export function sceneRoutes(
  verify = authorize,
  store: SceneRigStore = sceneRigStore
) {
  const tickets = new Map<string, Grant>()
  // A measured working plane and any tighter uncertainty limit belong
  // only to this checked session. Never read overrides from a ticket request.
  const checks = new Map<string, CheckedSession>()
  const streams = new Map<string, Connection>()
  const api = new Elysia({ prefix: "/api/scene" })
    .onError(({ code, status }) => {
      if (code === "PARSE")
        return status(400, { error: "Invalid request body." })
      return status(503, { error: "Scene service unavailable." })
    })
    .resolve(async ({ request, status, set }) => {
      set.headers["cache-control"] = "no-store"
      if (!allowed(request)) return status(403, { error: "Origin denied." })
      if (request.headers.get("authorization")?.startsWith("Bearer gaze_"))
        return status(401, { error: "Sign in with a user account." })
      const access = await verify(request.headers)
      if (!access || access.keyId)
        return status(401, { error: "Sign in with a verified account." })
      return { access, owner: access.account.id }
    })
    .get("/rigs", async ({ owner }) => (await store.list(owner)).map(summary))
    .post("/observe", async ({ body, status }) => {
      const input = observeSchema.safeParse(body)
      if (!input.success)
        return status(400, {
          error: "Select a camera and a JPEG card capture.",
        })
      try {
        return await observeCard(input.data.role, input.data.jpeg)
      } catch {
        return status(422, {
          error:
            "Could not read the selected card. Check its role, sharpness, light and size in this camera.",
        })
      }
    })
    .post("/rigs", async ({ owner, body, status }) => {
      const input = setupSchema.safeParse(body)
      if (!input.success)
        return status(400, {
          error:
            "Check the rig measurements, camera roles and required captures.",
        })
      const setup = input.data
      let hardware: Hardware
      try {
        hardware = await fitHardware(setup)
      } catch (e) {
        return status(422, calibrationError(e))
      }
      return summary(
        await store.create(owner, setup.name, {
          ...hardware,
          wire: setup.wire,
          squareMm: setup.squareMm,
        })
      )
    })
    .post("/rigs/:id/activate", async ({ owner, params, status }) => {
      const row =
        idSchema.safeParse(params.id).success &&
        (await store.activate(owner, params.id))
      if (!row) return status(404, { error: "Rig unavailable." })
      return summary(row)
    })
    .delete("/rigs/:id", async ({ owner, params, status }) => {
      if (
        !idSchema.safeParse(params.id).success ||
        !(await store.remove(owner, params.id))
      )
        return status(404, { error: "Rig unavailable." })
      return { removed: true }
    })
    .post("/rigs/:id/wearer", async ({ owner, params, body, status }) => {
      const input = calibrationSchema.safeParse(body)
      if (!input.success || !idSchema.safeParse(params.id).success)
        return status(400, {
          error: "Check the target positions and timed eye readings.",
        })
      const row = await store.get(owner, params.id)
      if (!row) return status(404, { error: "Rig unavailable." })
      if (!row.active || row.revision !== input.data.revision)
        return status(409, {
          error: "Reload the active rig before calibration.",
        })
      let wearer: Wearer
      try {
        if ("checkOnly" in input.data) {
          if (!row.wearer)
            return status(409, {
              error: "Fit the wearer before checking a saved rig.",
            })
          const check = verifyWearer(
            row.hardware as Hardware,
            row.wearer as Wearer,
            input.data.holds
          )
          const now = Date.now()
          for (const [id, session] of checks)
            if (session.until <= now) checks.delete(id)
          if (checks.size >= 512)
            return status(429, { error: "Please retry later." })
          const checkId = crypto.randomUUID()
          checks.set(checkId, {
            owner,
            id: row.id,
            revision: row.revision,
            until: now + 900000,
            planeMm: check.planeMm,
            checkVergenceDegrees: check.checkVergenceDegrees,
          })
          return { ...summary(row), ...check, checkId }
        }
        wearer = fitWearer(row.hardware as Hardware, input.data.holds)
      } catch (e) {
        return status(422, calibrationError(e))
      }
      const saved = await store.saveWearer(owner, row.id, row.revision, wearer)
      if (!saved)
        return status(409, { error: "The rig changed. Reload and try again." })
      const result = summary(saved)
      if (wearer.depth) {
        result.depthChecks = [
          depthCheck(
            row.hardware as Hardware,
            wearer,
            input.data.holds.at(-1)!,
            wearer.worstDegrees
          ),
        ]
      }
      return result
    })
    .post("/ticket", async ({ owner, access, body, status }) => {
      const input = ticketSchema.safeParse(body)
      if (!input.success)
        return status(400, { error: "Select a calibrated rig." })
      const { id, revision, checkId } = input.data
      const row = await store.get(owner, id)
      if (!row?.active || row.revision !== revision || !row.wearer)
        return status(409, {
          error: "Reload the active rig and verify its calibration.",
        })
      const now = Date.now()
      const check = checkId ? checks.get(checkId) : undefined
      if (
        checkId &&
        (!check ||
          check.owner !== owner ||
          check.id !== id ||
          check.revision !== revision ||
          check.until <= now)
      )
        return status(409, {
          error: "Check the active rig again before tracking.",
        })
      for (const [key, grant] of tickets)
        if (grant.until <= now) tickets.delete(key)
      if (tickets.size >= 512)
        return status(429, { error: "Please retry later." })
      const ticket = crypto.randomUUID()
      tickets.set(ticket, {
        access,
        id,
        revision,
        until: now + 15000,
        planeMm: check?.planeMm,
        checkVergenceDegrees: check?.checkVergenceDegrees,
      })
      return { ticket }
    })
  return new Elysia().use(api).ws("/api/scene/stream", {
    maxPayloadLength: 4096,
    idleTimeout: 60,
    beforeHandle({ request, status }) {
      if (!allowed(request)) return status(403, "Origin denied")
    },
    async message(ws, data) {
      const connection = streams.get(ws.id)
      if (!connection) {
        const hello = helloSchema.safeParse(data)
        if (!hello.success) {
          ws.close(4401)
          return
        }
        const ticket = hello.data.ticket
        const grant = tickets.get(ticket)
        tickets.delete(ticket)
        if (!grant || grant.until <= Date.now()) {
          ws.close(4401)
          return
        }
        streams.set(ws.id, {
          grant: { ...grant, until: Date.now() + 900000 },
          busy: false,
        })
        ws.send({ ready: true })
        return
      }
      const input = frameSchema.safeParse(data)
      if (!input.success) {
        ws.close(4400)
        return
      }
      const frame = input.data
      if (connection.busy || !newer(frame, connection.last)) return
      connection.busy = true
      const { access, id, revision, until } = connection.grant
      try {
        // One frame in flight. Check account and active revision before returning
        // a point, including when another client switches rigs or signs out.
        if (Date.now() >= until) {
          ws.close(4408)
          return
        }
        if (!(await access.check())) {
          ws.close(4401)
          return
        }
        const row = await store.get(access.account.id, id)
        if (!row?.active || row.revision !== revision || !row.wearer) {
          ws.close(4409)
          return
        }
        if (streams.get(ws.id) !== connection) return
        const saved = row.wearer as Wearer
        const planeMm = connection.grant.planeMm ?? saved.planeMm
        const prediction = projectScene(
          row.hardware as Hardware,
          { ...saved, planeMm },
          frame,
          connection.grant.checkVergenceDegrees,
          connection.last
        )
        connection.last = frame
        ws.send(prediction)
      } catch {
        ws.close(1011)
      } finally {
        connection.busy = false
      }
    },
    close(ws) {
      streams.delete(ws.id)
    },
  })
}
