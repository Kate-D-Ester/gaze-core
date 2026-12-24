import { expect, test } from "bun:test"
import { createApp } from "./app"

const app = createApp()

test("auth session and health endpoints remain available", async () => {
  const healthResponse = await app.handle(
    new Request("http://localhost/health")
  )
  const health = await healthResponse.json()

  expect(healthResponse.status).toBe(200)
  expect(health.status).toBe("healthy")
  expect(health.trackingProtocol).toBe(2)

  const authResponse = await app.handle(
    new Request("http://localhost/api/auth/get-session")
  )
  expect(authResponse.status).not.toBe(404)
})

test("legacy eye-tracking and profile endpoints are not registered", async () => {
  const legacyResponses = await Promise.all([
    app.handle(
      new Request("http://localhost/api/gaze/test/validate/uuid", {
        method: "POST",
      })
    ),
    app.handle(new Request("http://localhost/api/camera/mjpeg")),
    app.handle(new Request("http://localhost/api/users/me")),
  ])

  expect(legacyResponses.map((response) => response.status)).toEqual([
    404,
    404,
    404,
  ])
})

test("API documentation keeps its public routes and auth schema", async () => {
  const page = await app.handle(new Request("http://localhost/swagger"))
  expect(page.status).toBe(200)
  expect(page.headers.get("content-type")).toContain("text/html")
  const spec = await app.handle(new Request("http://localhost/swagger/json"))
  expect(spec.status).toBe(200)
  const schema = await spec.json()
  expect(schema.info.title).toBe("GazeCore API")
  expect(schema.paths).toHaveProperty("/health")
  expect(Object.keys(schema.paths).some(path => path.endsWith("/get-session"))).toBe(true)
})
