import { createAuthMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { deviceAuthorization } from "better-auth/plugins";
import { lt } from "drizzle-orm";
import { db, deviceCode } from "../db";

const clients = new Set([
  "gazecore-desktop",
  "gazecore-android",
  "gazecore-ios",
]);

export const nativeAuthorization = deviceAuthorization({
  expiresIn: "5m",
  interval: "3s",
  verificationUri: new URL(
    "/device",
    process.env.FRONTEND_URL || "http://localhost:4001",
  ).href,
  validateClient: (id) => clients.has(id),
  async onDeviceAuthRequest() {
    await db.delete(deviceCode).where(lt(deviceCode.expiresAt, new Date()));
  },
});

// The device endpoint returns a raw session. Issue the same signed bearer
// header that email sign-in uses without accepting unsigned session tokens.
export const signedDeviceSession = {
  id: "signed-device-session",
  hooks: {
    after: [
      {
        matcher: (ctx: { path?: string }) => ctx.path === "/device/token",
        handler: createAuthMiddleware(async (ctx) => {
          const session = ctx.context.newSession;
          if (session) await setSessionCookie(ctx, session);
        }),
      },
    ],
  },
};
