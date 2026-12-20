import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { auth } from "./auth";
import { validateEmailDomain } from "./email-validator";
import type { EmailRequestBody } from "./middleware.types";
import { clientOrigins } from "./frontend-origins";

async function getNormalizedEmailFromRequest(
  request: Request,
): Promise<string | null> {
  const body = (await request.clone().json()) as EmailRequestBody;
  if (!body.email) {
    return null;
  }

  return body.email.trim().toLowerCase();
}

/**
 * Better Auth Elysia plugin with CORS
 * Provides:
 * - CORS configuration for frontend communication
 * - Auth handler mounting
 * - Email domain validation for sign-up
 * - User/session available in all routes via derive
 */
export const createAuthPlugin = () =>
  new Elysia({ name: "better-auth-plugin" })
    .use(
      cors({
        origin: clientOrigins(),
        credentials: true,
        methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowedHeaders: ["Content-Type", "Authorization"],
        exposeHeaders: ["set-auth-token"],
      }),
    )
    .onBeforeHandle(async ({ request, path, set }) => {
      // Validate email domain on sign-up requests
      if (request.method === "POST" && path === "/api/auth/sign-up/email") {
        try {
          const normalizedEmail = await getNormalizedEmailFromRequest(request);

          if (normalizedEmail) {
            const domainError = await validateEmailDomain(normalizedEmail);
            if (domainError) {
              set.status = 400;
              return { error: { message: domainError } };
            }
          }
        } catch {
          // Reject malformed requests without logging account identifiers.
          set.status = 400;
          return { error: { message: "Invalid sign-up request." } };
        }
      }
    })
    .mount(auth.handler)
    .derive(async ({ request: { headers } }) => {
      /**
       * Get session from request headers
       * Returns user and session if authenticated, null otherwise
       * Available in all routes as { user, session }
       */
      try {
        const sessionData = await auth.api.getSession({ headers });
        return {
          user: sessionData?.user || null,
          session: sessionData?.session || null,
        };
      } catch {
        return {
          user: null,
          session: null,
        };
      }
    });
