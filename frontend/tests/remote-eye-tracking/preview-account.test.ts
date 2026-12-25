import { expect, test } from "bun:test"
import {
  accountStorage,
  accountKey,
} from "../../apps/web/src/features/remote-eye-tracking/account-storage"
import {
  trackingAccount,
  livePreviewLifetime,
} from "../../apps/web/src/features/remote-eye-tracking/preview"

test("sign-in uses the verified account rather than a local credential", async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = (async () =>
      Response.json({ account: { id: "own", label: "Ada" } })) as typeof fetch
    expect(await trackingAccount("http://localhost", "opaque")).toEqual({
      id: "own",
      label: "Ada",
    })
    globalThis.fetch = (async () =>
      Response.json({ account: { label: "unverified" } })) as typeof fetch
    await expect(
      trackingAccount("http://localhost", "opaque")
    ).rejects.toThrow()
  } finally {
    globalThis.fetch = original
  }
})
test("local account data stays separate across sign-out, sign-in and legacy records", () => {
  const data = new Map([["profile", "unowned"]])
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
  const a = accountStorage("alice", storage)
  expect(a.getItem("profile")).toBeNull()
  a.setItem("profile", "desk")
  accountStorage("bob", storage).setItem("profile", "laptop")
  expect(accountStorage("alice", storage).getItem("profile")).toBe("desk")
  expect(accountStorage("bob", storage).getItem("profile")).toBe("laptop")
  expect(data.get("profile")).toBe("unowned")
  expect(accountKey("camera", "alice")).not.toBe(accountKey("camera", "bob"))
  expect(accountKey("camera")).toBe("camera")
})
test("at 4 FPS a valid prediction lasts until the next result while delayed frames have a hard expiry", () => {
  expect(livePreviewLifetime(250)).toBeGreaterThan(500)
  expect(livePreviewLifetime(20)).toBe(350)
  expect(livePreviewLifetime(2000)).toBeLessThanOrEqual(750)
  expect(livePreviewLifetime(30, 420)).toBe(570)
  expect(livePreviewLifetime(30, 950)).toBe(750)
  expect(livePreviewLifetime(undefined)).toBe(350)
})
