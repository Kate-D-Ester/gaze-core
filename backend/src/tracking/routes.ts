import { Relay } from "./relay";
import { Elysia } from "elysia";
import { clientOrigins } from "../lib/frontend-origins";
import { auth } from "../lib/auth";
import { TrackingEngine } from "./engine";

import { db, apikey, session } from "../db";
import { and, eq, gt, or, isNull } from "drizzle-orm";

type Check = () => Promise<boolean>;
type Access = { check: Check; account: { id: string; label: string } };
type Peer = { id: string; close(code: number): unknown };

export async function authorize(headers: Headers): Promise<Access | null> {
  const authorization = headers.get("authorization");
  if (authorization !== null && !authorization.startsWith("Bearer "))
    return null;
  if (authorization?.startsWith("Bearer gaze_")) {
    const result = await auth.api.verifyApiKey({
      body: { key: authorization.slice(7) },
    });
    if (!result.valid || !result.key) return null;
    const id = result.key.id;
    const check = async () =>
      !!(await db.query.apikey.findFirst({
        columns: { id: true },
        where: and(
          eq(apikey.id, id),
          eq(apikey.enabled, true),
          or(isNull(apikey.expiresAt), gt(apikey.expiresAt, new Date())),
        ),
      }));
    return {
      check,
      account: {
        id: result.key.referenceId,
        label: "API key · " + (result.key.name || id.slice(-6)),
      },
    };
  }
  const result = await auth.api.getSession({
    headers: authorization ? new Headers({ authorization }) : headers,
  });
  if (!result?.user.emailVerified) return null;
  const id = result.session.id;
  const check = async () =>
    !!(await db.query.session.findFirst({
      columns: { id: true },
      where: and(eq(session.id, id), gt(session.expiresAt, new Date())),
    }));
  return { check, account: { id: result.user.id, label: result.user.email } };
}

export function trackingRoutes(verify = authorize, checkInterval = 10_000) {
  const tickets = new Map<string, { until: number; check: Check }>();
  const checks = new Map<string, ReturnType<typeof setInterval>>();
  function unwatch(id: string) {
    clearInterval(checks.get(id));
    checks.delete(id);
  }
  const sockets = new Map<
    string,
    { engine: TrackingEngine; expires: number; lastFit: number }
  >();
  const allowed = (origin: string | null) =>
    !origin || clientOrigins().includes(origin);
  // The credential is verified once. Subsequent checks use the row ID only,
  // so a long tracking session does not repeatedly consume API key quota.
  const redeem = (ticket: string, peer: Peer) => {
    const grant = tickets.get(ticket);
    tickets.delete(ticket);
    if (!grant || grant.until <= Date.now() || checks.has(peer.id))
      return false;
    let pending = false;
    const timer = setInterval(async () => {
      if (checks.get(peer.id) !== timer) return;
      if (!pending) {
        pending = true;
        const valid = await grant.check().catch(() => false);
        pending = false;
        if (valid || checks.get(peer.id) !== timer) return;
      }
      unwatch(peer.id);
      peer.close(4401);
    }, checkInterval);
    checks.set(peer.id, timer);
    return true;
  };
  const relay = new Relay(redeem);
  return new Elysia({ prefix: "/api/tracking" })
    .get("/account", async ({ request, status, set }) => {
      set.headers["cache-control"] = "no-store";
      if (!allowed(request.headers.get("Origin")))
        return status(403, "Origin denied");
      try {
        const access = await verify(request.headers);
        return access
          ? { account: access.account }
          : status(401, "Sign in or provide a valid API key");
      } catch {
        return status(503, "Authentication unavailable");
      }
    })
    .post("/ticket", async ({ request, status, set }) => {
      if (!allowed(request.headers.get("Origin")))
        return status(403, "Origin denied");
      let check: Check | null;
      try {
        check = (await verify(request.headers))?.check ?? null;
        if (!check) return status(401, "Sign in or provide a valid API key");
      } catch {
        return status(503, "Authentication unavailable");
      }
      const now = Date.now();
      for (const [key, { until }] of tickets)
        if (until <= now) tickets.delete(key);
      if (tickets.size >= 512)
        return status(429, "Too many pending connections");
      const ticket = crypto.randomUUID();
      tickets.set(ticket, { until: now + 15000, check });
      set.headers["cache-control"] = "no-store";
      return { ticket };
    })
    .ws("/relay", {
      maxPayloadLength: 1024,
      idleTimeout: 60,
      beforeHandle({ request, status }) {
        if (!allowed(request.headers.get("origin")))
          return status(403, "Origin denied");
      },
      message(ws, data) {
        relay.receive(ws, data);
      },
      close(ws) {
        unwatch(ws.id);
        relay.close(ws.id);
      },
    })
    .ws("/stream", {
      maxPayloadLength: 2 * 1024 * 1024,
      idleTimeout: 60,
      beforeHandle({ request, status }) {
        if (!allowed(request.headers.get("origin")))
          return status(403, "Origin denied");
      },
      message(ws, data) {
        const now = Date.now();
        const connection = sockets.get(ws.id);
        if (!connection) {
          const ticket =
            data && typeof data === "object" && "ticket" in data
              ? data.ticket
              : null;
          if (typeof ticket !== "string" || !redeem(ticket, ws)) {
            ws.close(4401, "Invalid ticket");
            return;
          }
          sockets.set(ws.id, {
            engine: new TrackingEngine(),
            expires: now + 15 * 60 * 1000,
            lastFit: 0,
          });
          ws.send({ type: "authorized" });
          return;
        }
        if (now >= connection.expires) {
          ws.close(4401, "Session expired");
          return;
        }
        try {
          if (
            data &&
            typeof data === "object" &&
            "type" in data &&
            data.type !== "frame"
          ) {
            if (now - connection.lastFit < 1000) throw Error();
            connection.lastFit = now;
          }
          ws.send(connection.engine.handle(data));
        } catch {
          ws.close(4400, "Invalid tracking request");
        }
      },
      close(ws) {
        unwatch(ws.id);
        sockets.delete(ws.id);
      },
    });
}
