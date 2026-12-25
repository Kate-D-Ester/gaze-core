import { WebcamProfiles } from "./webcam/profiles";
import { Relay } from "./relay";
import { Elysia } from "elysia";
import { clientOrigins } from "../lib/frontend-origins";
import { auth } from "../lib/auth";
import { TrackingEngine } from "./engine";

import { db, apikey, session } from "../db";
import { and, eq, gt, or, isNull } from "drizzle-orm";

type Check = () => Promise<boolean>;
type Access = {
  keyId?: string;
  check: Check;
  account: { id: string; label: string };
};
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
      keyId: id,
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

async function availableKeys(access: Access, id = access.keyId) {
  return db.query.apikey.findMany({
    columns: { id: true, name: true },
    where: and(
      eq(apikey.referenceId, access.account.id),
      id ? eq(apikey.id, id) : undefined,
      eq(apikey.enabled, true),
      or(isNull(apikey.expiresAt), gt(apikey.expiresAt, new Date())),
    ),
  });
}
export function trackingRoutes(
  verify = authorize,
  checkInterval = 10_000,
  listKeys = availableKeys,
) {
  const profiles = new WebcamProfiles();
  const tickets = new Map<
    string,
    {
      until: number;
      owner: string;
      check: Check;
      reader?: string;
      publisher?: string;
    }
  >();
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
      return undefined;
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
    return grant;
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
    .get("/keys", async ({ request, status, set }) => {
      set.headers["cache-control"] = "no-store";
      if (!allowed(request.headers.get("Origin")))
        return status(403, "Origin denied");
      try {
        const access = await verify(request.headers);
        if (!access) return status(401, "Sign in first");
        return { keys: await listKeys(access) };
      } catch {
        return status(503, "Could not load API keys");
      }
    })
    .post("/ticket", async ({ request, status, set, query }) => {
      if (!allowed(request.headers.get("Origin")))
        return status(403, "Origin denied");
      let owner: string;
      let check: Check;
      let reader: string | undefined;
      const publisher = query.publishTo;
      try {
        const access = await verify(request.headers);
        if (!access) return status(401, "Sign in or provide a valid API key");
        owner = access.account.id;
        check = access.check;
        if (publisher !== undefined) {
          if (
            typeof publisher !== "string" ||
            !publisher ||
            publisher.length > 128 ||
            (access.keyId && access.keyId !== publisher)
          )
            return status(403, "Select an active key from this account");
          const enabled = async () =>
            (await listKeys(access, publisher)).length === 1;
          if (!(await enabled()))
            return status(403, "Select an active key from this account");
          check = async () => (await access.check()) && (await enabled());
        } else reader = access.keyId;
      } catch {
        return status(503, "Authentication unavailable");
      }
      const now = Date.now();
      for (const [key, { until }] of tickets)
        if (until <= now) tickets.delete(key);
      if (tickets.size >= 512)
        return status(429, "Too many pending connections");
      const ticket = crypto.randomUUID();
      tickets.set(ticket, {
        until: now + 15000,
        owner,
        check,
        reader,
        publisher,
      });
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
          const grant =
            typeof ticket === "string" ? redeem(ticket, ws) : undefined;
          if (!grant) {
            ws.close(4401, "Invalid ticket");
            return;
          }
          sockets.set(ws.id, {
            engine: new TrackingEngine(undefined, {
              profiles,
              owner: grant.owner,
            }),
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
            data.type !== "frame" &&
            data.type !== "sweep"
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
