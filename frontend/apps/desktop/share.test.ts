import { expect, test } from "bun:test"
import { configurePreview } from "../web/src/features/remote-eye-tracking/preview"
import { Sharing } from "./share"

const grant = {
  keyId: "key-a",
  label: "Reader",
}

test("one stream follows the active calibration and drops pending output after stop", async () => {
  const messages: unknown[] = []
  const received = Promise.withResolvers<void>()
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, server) {
      if (!server.upgrade(req)) return new Response(null, { status: 400 })
    },
    websocket: {
      message(socket, raw) {
        const message = JSON.parse(String(raw))
        if (message.ticket === "ticket-key-a") {
          socket.send(JSON.stringify({ type: "sharing" }))
          return
        }
        messages.push(message)
        if (messages.length === 2) received.resolve()
      },
    },
  })
  configurePreview({
    desktop: true,
    endpoint: server.url.href,
    ticket: async (id) => "ticket-" + id,
  })
  const sharing = new Sharing()
  try {
    const ready = Promise.withResolvers<void>()
    await sharing.start(grant, (value, issue) => {
      if (value) ready.resolve()
      else ready.reject(Error(issue))
    })
    await ready.promise
    const publish = sharing.sink()!
    const send = (x: number) =>
      publish(
        { point: [x, 0.3], timestamp: 100, quality: 0.9 },
        { point: [x, 0.3], desktopPixels: [1920 * (x - 1), 324] }
      )
    send(0.25)
    send(0.5)
    await received.promise
    sharing.stop()
    send(0.75)
    expect(sharing.sink()).toBeUndefined()
    expect(messages).toEqual([
      {
        point: [0.25, 0.3],
        desktopPixels: [-1440, 324],
        timestamp: 100,
        quality: 0.9,
      },
      {
        point: [0.5, 0.3],
        desktopPixels: [-960, 324],
        timestamp: 100,
        quality: 0.9,
      },
    ])
  } finally {
    sharing.stop()
    configurePreview(undefined)
    server.stop(true)
  }
})

test("cancelling a pending authorization cannot reopen sharing", async () => {
  const pending = Promise.withResolvers<string>()
  configurePreview({
    desktop: true,
    endpoint: "http://localhost:4000",
    ticket: () => pending.promise,
  })
  const sharing = new Sharing()
  try {
    let notified = false
    const connecting = sharing.start(grant, () => {
      notified = true
    })
    sharing.stop()
    pending.resolve("cancelled")
    await connecting
    expect(notified).toBe(false)
    expect(sharing.sink()).toBeUndefined()
  } finally {
    sharing.stop()
    configurePreview(undefined)
  }
})
