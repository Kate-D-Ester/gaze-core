import { expect, test } from "bun:test"
import {
  signInDestination,
  signInPath,
} from "../../apps/web/src/lib/sign-in-destination"

test("sign-in only preserves tracker paths and the server processing choice", () => {
  for (const value of [
    "//invalid.example",
    "https://invalid.example",
    "/auth",
    "/trial/../auth",
    null,
  ])
    expect(signInDestination(value)).toBe("/dashboard")
  const path = signInPath(
    new URL(
      "https://example.test/trial/remote-eye-tracking?processing=server&token=private"
    )
  )
  expect(decodeURIComponent(path)).toBe(
    "/auth?next=/trial/remote-eye-tracking?processing=server"
  )
})
