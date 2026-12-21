import { and, eq, gt } from "drizzle-orm"
import { Elysia } from "elysia"
import { db, session, user } from "../db"
import { auth } from "./auth"
import { getFrontendOrigins } from "./frontend-origins"

const lifetime = 15 * 60 * 1000

async function verifiedSessionId(headers: Headers) {
  const cookie = headers.get("cookie")
  if (!cookie) return null
  const result = await auth.api.getSession({ headers: new Headers({ cookie }) })
  return result?.user.emailVerified ? result.session.id : null
}

async function stillVerified(id: string) {
  const rows = await db.select({ id: session.id }).from(session)
    .innerJoin(user, eq(session.userId, user.id))
    .where(and(eq(session.id, id), gt(session.expiresAt, new Date()), eq(user.emailVerified, true)))
    .limit(1)
  return rows.length === 1
}

// Only the API host receives the Better Auth cookie. A short-lived page pass
// lets the website check the underlying session without copying its credentials.
// It cannot authorize account, API key or tracking operations.
export function pageAccessRoutes(identify = verifiedSessionId, active = stillVerified) {
  const passes = new Map<string, { sessionId: string; expires: number }>()
  return new Elysia({ prefix: "/api/page-access" })
    .post("/issue", async ({ request, set, status }) => {
      set.headers["cache-control"] = "no-store"
      if (!getFrontendOrigins().includes(request.headers.get("origin") ?? "")) {
        return status(403, "Origin denied")
      }
      const sessionId = await identify(request.headers)
      if (!sessionId) return status(401, "Verified session required")
      const now = Date.now()
      for (const [key, entry] of passes) {
        if (entry.expires > now && passes.size < 4096) break
        passes.delete(key)
      }
      const pass = crypto.randomUUID()
      passes.set(pass, { sessionId, expires: now + lifetime })
      return { pass }
    })
    .get("/check", async ({ request, set, status }) => {
      set.headers["cache-control"] = "no-store"
      const pass = request.headers.get("x-gazecore-page") ?? ""
      const entry = passes.get(pass)
      if (!entry || entry.expires <= Date.now() || !(await active(entry.sessionId))) {
        passes.delete(pass)
        return status(401, "Session required")
      }
      return { verified: true }
    })
}
