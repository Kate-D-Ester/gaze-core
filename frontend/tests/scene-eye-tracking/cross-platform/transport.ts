import { expect } from "bun:test"
import { calibrationSchema } from "../../../../backend/src/scene/input"
import { SceneClient } from "../../../apps/web/src/features/scene-rig/scene-client"
import { SceneClient as MobileClient } from "../../../../mobile app/scripts/scene-client-entry"
import type { SceneHold } from "../../../apps/web/src/features/scene-rig/scene.types"

// Intercept only the HTTP boundary. Exercise each caller's real serialization
// and check the backend contract before passing its parsed data to the solver.
export async function calibrationRequest(
  platform: "web" | "desktop" | "mobile",
  holds: SceneHold[]
) {
  const original = globalThis.fetch
  const endpoint = "https://scene.invalid"
  const bearer = platform === "web" ? undefined : "fixture"
  const Client = platform === "mobile" ? MobileClient : SceneClient
  const client = new Client(endpoint, bearer)
  let body: unknown
  try {
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe(endpoint + "/api/scene/rigs/fixture/wearer")
        expect(init?.method).toBe("POST")
        expect(init?.credentials).toBe(bearer ? "omit" : "include")
        expect(new Headers(init?.headers).get("authorization")).toBe(
          bearer ? "Bearer fixture" : null
        )
        body = JSON.parse(String(init?.body))
        return Response.json({ id: "fixture" })
      },
      { preconnect: original.preconnect }
    ) as typeof fetch
    await client.calibrate("fixture", { revision: 1, holds })
    return calibrationSchema.parse(body).holds
  } finally {
    globalThis.fetch = original
  }
}
