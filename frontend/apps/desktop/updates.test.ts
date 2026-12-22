import { expect, mock, test } from "bun:test"

test("updates check on startup and every 15 minutes, and defer installation while tracking", async () => {
  const events: string[] = []
  const downloaded = Promise.withResolvers<void>()
  const installed = Promise.withResolvers<void>()
  const { setInterval, clearInterval } = globalThis
  let tick: (() => Promise<void>) | undefined
  let interval = 0
  let cleared = false
  const timer = setInterval(() => {}, 60000)
  globalThis.setInterval = ((fn: () => Promise<void>, ms: number) => {
    tick = fn
    interval = ms
    return timer
  }) as unknown as typeof setInterval
  globalThis.clearInterval = ((id: typeof timer) => {
    cleared = id === timer
    clearInterval(id)
  }) as typeof clearInterval
  const check = mock(async () => ({
    version: "1.0.1",
    rawJson: { channel: process.env.VITE_CHANNEL || "preview" },
    download: async () => {
      downloaded.resolve()
    },
    install: async () => {
      events.push("install")
    },
    close: async () => {},
  }))
  mock.module("@tauri-apps/plugin-updater", () => ({ check }))
  mock.module("@tauri-apps/plugin-process", () => ({
    relaunch: async () => {
      events.push("restart")
      installed.resolve()
    },
  }))
  try {
    const { startUpdates, trackingBusy } = await import("./updates")
    trackingBusy(true)
    const stop = startUpdates((message) => events.push(message))
    await downloaded.promise
    await tick!()
    expect(interval).toBe(900000)
    expect(check).toHaveBeenCalledTimes(1)
    expect(events).toContain("Update ready · will restart when tracking stops")
    expect(events).not.toContain("install")
    trackingBusy(false)
    await installed.promise
    expect(events.slice(-2)).toEqual(["install", "restart"])
    stop()
    expect(cleared).toBe(true)
  } finally {
    globalThis.setInterval = setInterval
    globalThis.clearInterval = clearInterval
    clearInterval(timer)
    mock.restore()
  }
})
