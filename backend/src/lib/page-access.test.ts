import { expect, test } from "bun:test"
import { getFrontendOrigins } from "./frontend-origins"
import { pageAccessRoutes } from "./page-access"

test("page access requires a trusted origin and remains tied to a live verified session", async () => {
  let verified = false
  const api = pageAccessRoutes(
    async () => verified ? "session-1" : null,
    async (id) => verified && id === "session-1",
  )
  const base = "http://localhost/api/page-access"
  const issue = (origin = getFrontendOrigins()[0]!) =>
    api.handle(new Request(base + "/issue", { method: "POST", headers: { origin } }))
  const check = (pass: string) =>
    api.handle(new Request(base + "/check", { headers: { "x-gazecore-page": pass } }))

  expect((await issue()).status).toBe(401)
  verified = true
  expect((await issue("https://untrusted.invalid")).status).toBe(403)
  expect((await check(crypto.randomUUID())).status).toBe(401)
  const res = await issue()
  expect(res.headers.get("cache-control")).toBe("no-store")
  const { pass } = await res.json()
  expect(await (await check(pass)).json()).toEqual({ verified: true })
  verified = false
  expect((await check(pass)).status).toBe(401)
  verified = true
  expect((await check(pass)).status).toBe(401)
  const another = await (await issue()).json()
  const now = Date.now
  try {
    Date.now = () => now() + 16 * 60 * 1000
    expect((await check(another.pass)).status).toBe(401)
  } finally {
    Date.now = now
  }
})
