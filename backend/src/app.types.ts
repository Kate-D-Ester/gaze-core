import type { openAPI } from "better-auth/plugins"

export type AuthOpenApiSchema = Awaited<
  ReturnType<ReturnType<typeof openAPI>["endpoints"]["generateOpenAPISchema"]>
>
