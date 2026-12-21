import { expect, test } from "bun:test"
import { NextRequest } from "../../apps/web/node_modules/next/server"
import { config, proxy } from "../../apps/web/src/proxy"

const url =
  "http://localhost:4078/trial/remote-eye-tracking?processing=server&discard=1"

test("dashboard and every tracking workspace require sign-in", async () => {
  expect(config.matcher).toEqual(["/dashboard/:path*", "/trial/:path*"])
  const response = await proxy(new NextRequest(url))
  expect(response.status).toBe(307)
  const target = new URL(response.headers.get("location")!)
  expect(target.pathname).toBe("/auth")
  expect(target.searchParams.get("next")).toBe(
    "/trial/remote-eye-tracking?processing=server"
  )
  expect(response.headers.get("cache-control")).toContain("no-store")
})

test("only a verified backend session unlocks a workspace", async () => {
  const original = globalThis.fetch
  const request = new NextRequest(url)
  request.cookies.set("better-auth.session_token", "test")
  request.cookies.set("unrelated", "private")
  let forwarded: string | null = null
  let result: unknown = null
  try {
    globalThis.fetch = (async (_url, init) => {
      forwarded = new Headers(init?.headers).get("cookie")
      return Response.json(result)
    }) as typeof fetch
    expect((await proxy(request)).status).toBe(307)
    expect(forwarded).toBe("better-auth.session_token=test")
    const session = { userId: "one" }
    result = { session, user: { id: "one", emailVerified: false } }
    expect((await proxy(request)).status).toBe(307)
    result = { session, user: { id: "two", emailVerified: true } }
    expect((await proxy(request)).status).toBe(307)
    result = { session, user: { id: "one", emailVerified: true } }
    expect((await proxy(request)).status).toBe(200)
    globalThis.fetch = (async () => {
      throw new Error("offline")
    }) as typeof fetch
    expect((await proxy(request)).status).toBe(503)
  } finally {
    globalThis.fetch = original
  }
})

test("a separate API host checks the page pass without receiving website cookies", async () => {
  const original = globalThis.fetch
  const pass = crypto.randomUUID()
  const request = new NextRequest(url)
  request.cookies.set("gazecore.page", pass)
  request.cookies.set("unrelated", "private")
  let sent = new Headers()
  let status = 200
  try {
    globalThis.fetch = (async (_url, init) => {
      sent = new Headers(init?.headers)
      return Response.json({ verified: true }, { status })
    }) as typeof fetch
    expect((await proxy(request)).status).toBe(200)
    expect(sent.get("cookie")).toBeNull()
    expect(sent.get("x-gazecore-page")).toBe(pass)
    status = 401
    expect((await proxy(request)).status).toBe(307)
    status = 500
    expect((await proxy(request)).status).toBe(503)
  } finally {
    globalThis.fetch = original
  }
})
