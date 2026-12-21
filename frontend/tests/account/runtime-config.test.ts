import { resolve } from "node:path"
import { afterEach, expect, test } from "bun:test"
import { GET } from "../../apps/web/src/app/runtime-config.js/route"

const original = process.env.GAZECORE_BACKEND_URL
const privateMarker = process.env.AUTH_PRIVATE_TEST_MARKER
const originalLegacy = process.env.VITE_GAZECORE_BACKEND_URL
const originalPublic = process.env.NEXT_PUBLIC_GAZECORE_BACKEND_URL
afterEach(() => {
  if (originalLegacy === undefined) {
    delete process.env.VITE_GAZECORE_BACKEND_URL
  } else {
    process.env.VITE_GAZECORE_BACKEND_URL = originalLegacy
  }
  if (originalPublic === undefined) {
    delete process.env.NEXT_PUBLIC_GAZECORE_BACKEND_URL
  } else {
    process.env.NEXT_PUBLIC_GAZECORE_BACKEND_URL = originalPublic
  }
  if (original === undefined) {
    delete process.env.GAZECORE_BACKEND_URL
  } else {
    process.env.GAZECORE_BACKEND_URL = original
  }
  if (privateMarker === undefined) {
    delete process.env.AUTH_PRIVATE_TEST_MARKER
  } else {
    process.env.AUTH_PRIVATE_TEST_MARKER = privateMarker
  }
})

test("runtime configuration exposes only the public backend base URL", async () => {
  process.env.GAZECORE_BACKEND_URL = "https://auth.example.test/"
  process.env.AUTH_PRIVATE_TEST_MARKER = "private-test-marker"
  const response = GET()
  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toBe("no-store")
  const script = await response.text()
  expect(script).toContain('"backendBaseUrl":"https://auth.example.test"')
  expect(script).not.toContain("private-test-marker")
})

test("credentials, token queries and script URLs cannot enter the public configuration", async () => {
  for (const url of [
    "https://name:pass@example.test",
    "https://example.test/?token=example",
    "javascript:alert(1)",
    "not-a-url",
  ]) {
    process.env.GAZECORE_BACKEND_URL = url
    const response = GET()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain(url)
  }
})


test("legacy runtime configuration takes precedence over the public build fallback", async () => {
  delete process.env.GAZECORE_BACKEND_URL
  process.env.VITE_GAZECORE_BACKEND_URL = "https://legacy-runtime.example.test"
  process.env.NEXT_PUBLIC_GAZECORE_BACKEND_URL = "https://build-fallback.example.test"
  const script = await GET().text()
  expect(script).toContain("https://legacy-runtime.example.test")
  expect(script).not.toContain("https://build-fallback.example.test")
})

test("auth and API keys read the runtime URL after module loading", () => {
  // Run in a fresh process because auth-actions tests mock the auth client.
  const result = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      `
        import { getAuthClient } from "./src/lib/auth-client"
        import { listApiKeys } from "./src/lib/api-key-client"
        globalThis.window = {
          __GAZECORE_CONFIG__: { backendBaseUrl: "https://runtime.example.test" },
        }
        globalThis.fetch = async url => {
          console.log(String(url))
          return Response.json({})
        }
        await getAuthClient().getSession()
        await listApiKeys()
      `,
    ],
    { cwd: resolve(import.meta.dir, "../../apps/web") }
  )
  expect(result.exitCode).toBe(0)
  expect(result.stdout.toString().trim().split("\n")).toEqual([
    "https://runtime.example.test/api/auth/get-session",
    "https://runtime.example.test/api/auth/api-key/list",
  ])
})

test("cached Vite documents upgrade once, preserving destinations and fragments", async () => {
  process.env.GAZECORE_BACKEND_URL = "https://api.example.test"
  const script = await GET().text()
  const run = new Function("window", "document", "location", script)
  const href = "https://web.example.test/auth?next=%2Fdashboard#camera"
  const replacements: string[] = []
  const location = { href, replace: (url: string) => replacements.push(url) }
  const root = { hidden: false }
  const legacy = {
    getElementById: (name: string) => name === "root" ? root : null,
    querySelector: (selector: string) =>
      selector === 'script[type="module"][src="/runtime-config.js"]',
  }
  run({}, legacy, location)
  expect(root.hidden).toBe(true)
  expect(replacements).toEqual([
    "https://web.example.test/auth?next=%2Fdashboard&__gc_upgrade=1#camera",
  ])
  run({}, legacy, { ...location, href: replacements[0] })
  run({}, { ...legacy, getElementById: () => null }, location)
  run({}, { ...legacy, querySelector: () => null }, location)
  expect(replacements).toHaveLength(1)
})
