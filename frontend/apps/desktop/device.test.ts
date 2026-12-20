import { afterEach, expect, test } from "bun:test"
import { googleSignIn } from "./device"

const original = globalThis.fetch
const origin = "https://api.example.com"

afterEach(() => {
  globalThis.fetch = original
})

for (const client of ["desktop", "android", "ios"]) {
  test(
    client + " accepts the signed session only after device approval",
    async () => {
      const steps: string[] = []
      globalThis.fetch = (async (url, options) => {
        expect(options?.credentials).toBe("omit")
        const body = JSON.parse(String(options?.body))
        expect(body.client_id).toBe("gazecore-" + client)
        if (url === origin + "/api/auth/device/code") {
          steps.push("request")
          return Response.json({
            user_code: "A123BC89",
            device_code: "private",
            expires_in: 300,
            interval: 3,
          })
        }
        expect(url).toBe(origin + "/api/auth/device/token")
        expect(body.device_code).toBe("private")
        steps.push("exchange")
        return Response.json({}, { headers: { "set-auth-token": "signed" } })
      }) as typeof fetch
      const result = await googleSignIn(
        origin,
        client,
        new AbortController().signal,
        async (code) => {
          expect(code).toBe("A123BC89")
          steps.push("browser")
        }
      )
      expect(steps).toEqual(["request", "browser", "exchange"])
      expect(result).toBe("signed")
    },
    8000
  )
}

test("a malformed code never reaches the browser", async () => {
  globalThis.fetch = (async () =>
    Response.json({
      user_code: "A123&redirect",
      device_code: "private",
    })) as typeof fetch
  let opened = false
  await expect(
    googleSignIn(origin, "desktop", new AbortController().signal, async () => {
      opened = true
    })
  ).rejects.toThrow("Invalid sign-in request")
  expect(opened).toBe(false)
})

test("cancellation prevents token redemption", async () => {
  const controller = new AbortController()
  let calls = 0
  globalThis.fetch = (async () => {
    calls++
    return Response.json({
      user_code: "A123BC89",
      device_code: "private",
      expires_in: 300,
      interval: 3,
    })
  }) as typeof fetch
  await expect(
    googleSignIn(origin, "android", controller.signal, async () => {
      controller.abort()
    })
  ).rejects.toThrow()
  expect(calls).toBe(1)
}, 8000)

test("background tracking uses Tauri's message fallback on WebKit", async () => {
  const { app } = await Bun.file(
    new URL("./src-tauri/tauri.conf.json", import.meta.url)
  ).json()
  const policy = app.security.csp.split(";").map((s: string) => s.trim())
  const connections = policy.find((s: string) => s.startsWith("connect-src "))
  // WebKit delays custom-protocol requests when the tracker is hidden.
  // See FRAME-PACING.md for the end-to-end replay and upgrade check.
  expect(connections.split(/\s+/)).not.toContain("ipc:")
  expect(app.windows[0].backgroundThrottling).toBe("disabled")
})
