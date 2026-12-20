import { getAuthBaseUrl } from "@/lib/backend-base-url"
import { createAuthClient } from "better-auth/client"

function createClient() {
  return createAuthClient({
    baseURL: getAuthBaseUrl(),
    fetchOptions: { credentials: "include" },
  })
}

let client: ReturnType<typeof createClient> | undefined

// Next can evaluate imports before runtime-config.js has set the backend URL.
export function getAuthClient() {
  return (client ??= createClient())
}
