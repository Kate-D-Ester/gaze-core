import { sceneRoutes } from "./scene/routes"
import { releaseRoutes } from "./releases"
import { pageAccessRoutes } from "./lib/page-access"
import { trackingRoutes } from "./tracking/routes"
import { openapi } from "@elysia/openapi"
import { Elysia } from "elysia"
import { auth } from "./lib/auth"
import type { AuthOpenApiSchema } from "./app.types"
import { createAuthPlugin } from "./lib/middleware"

function normalizeAuthOpenApiSchema(
  schema: AuthOpenApiSchema
) {
  const authPaths = Object.fromEntries(
    Object.entries(schema.paths ?? {}).map(([path, pathItem]) => [
      path,
      Object.fromEntries(
        Object.entries(pathItem ?? {}).map(([method, operation]) => {
          if (
            !operation ||
            typeof operation !== "object" ||
            Array.isArray(operation)
          ) {
            return [method, operation]
          }

          return [method, { ...operation, tags: ["Auth"] }]
        })
      ),
    ])
  )

  return {
    paths: authPaths,
    components: schema.components,
    tags: [
      {
        name: "Auth",
        description: "Authentication and account management endpoints",
      },
    ],
  }
}

const authOpenApiResponse = await auth.handler(
  new Request(
    new URL(
      `${auth.options.basePath ?? "/api/auth"}/open-api/generate-schema`,
      process.env.BETTER_AUTH_URL || "http://localhost:4000"
    )
  )
)

if (!authOpenApiResponse.ok) {
  throw new Error(
    `Failed to generate Better Auth OpenAPI schema: ${authOpenApiResponse.status}`
  )
}

const authOpenApiSchema = normalizeAuthOpenApiSchema(
  (await authOpenApiResponse.json()) as AuthOpenApiSchema
)

export function createApp() {
  return new Elysia()
    .onAfterHandle(({ request, response, set }) => {
      const url = new URL(request.url)
      let status = 200

      if (response instanceof Response) {
        status = response.status
      } else if (typeof set.status === "number") {
        status = set.status
      }

      console.log(`[REQ] ${request.method} ${url.pathname} -> ${status}`)
    })
    .use(releaseRoutes())
    .use(createAuthPlugin())
    .use(pageAccessRoutes())
    .use(trackingRoutes())
    .use(sceneRoutes())
    .use(
      openapi({
        path: "/swagger",
        specPath: "/swagger/json",
        documentation: {
          info: {
            title: "GazeCore API",
            version: "1.0.0",
            description: "Swagger UI for the GazeCore backend API.",
          },
          paths: authOpenApiSchema.paths,
          components: authOpenApiSchema.components as never,
          tags: [
            { name: "App", description: "Health and root endpoints" },
            ...authOpenApiSchema.tags,
          ],
        },
      })
    )
    .get(
      "/",
      () => ({
        message: "GazeCore Backend API",
        version: "1.0.0",
        status: "running",
      }),
      {
        detail: {
          tags: ["App"],
        },
      }
    )
    .get(
      "/health",
      () => ({
        status: "healthy",
        trackingProtocol: 2,
        timestamp: new Date().toISOString(),
      }),
      {
        detail: {
          tags: ["App"],
        },
      }
    )
}
