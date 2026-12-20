import { Relay } from "./relay";
import { Elysia } from "elysia";
import { clientOrigins } from "../lib/frontend-origins";
import { auth } from "../lib/auth";
import { TrackingEngine } from "./engine";

export async function authorize(headers: Headers) {
  const authorization = headers.get("authorization");
  if (authorization !== null) {
    if (!authorization.startsWith("Bearer ")) return null;
    if (!authorization.startsWith("Bearer gaze_"))
      return (
        await auth.api.getSession({ headers: new Headers({ authorization }) })
      )?.user.id;
    const result = await auth.api.verifyApiKey({
      body: { key: authorization.slice(7) },
    });
    return result.valid ? result.key?.referenceId : null;
  }
  return (await auth.api.getSession({ headers }))?.user.id;
}
export function trackingRoutes(verify = authorize) {
  const tickets = new Map<string, number>();
  const sockets = new Map<
    string,
    { engine: TrackingEngine; expires: number; lastFit: number }
  >();
  const allowed = (origin: string | null) =>
    !origin || clientOrigins().includes(origin);
  const redeem = (ticket: string) => {
    const until = tickets.get(ticket);
    tickets.delete(ticket);
    return !!until && until > Date.now();
  };
  const relay = new Relay(redeem);
  return new Elysia({ prefix: "/api/tracking" })
    .post("/ticket", async ({ request, status, set }) => {
      if (!allowed(request.headers.get("Origin")))
        return status(403, "Origin denied");
      try {
        if (!(await verify(request.headers)))
          return status(401, "Sign in or provide a valid API key");
      } catch {
        return status(503, "Authentication unavailable");
      }
      const now = Date.now();
      for (const [key, until] of tickets) if (until <= now) tickets.delete(key);
      if (tickets.size >= 512)
        return status(429, "Too many pending connections");
      const ticket = crypto.randomUUID();
      tickets.set(ticket, now + 15000);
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
          if (typeof ticket !== "string" || !redeem(ticket)) {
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
        sockets.delete(ws.id);
      },
    });
}
