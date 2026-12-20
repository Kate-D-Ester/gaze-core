import type { PreviewOutput } from "@/features/remote-eye-tracking/preview.types"
import { preview } from "@/features/remote-eye-tracking/preview"

export class Sharing {
  private socket?: WebSocket
  private generation = 0
  private ready = false
  stop() {
    this.generation++
    this.ready = false
    this.socket?.close()
    this.socket = undefined
  }
  send(sample: PreviewOutput) {
    const socket = this.socket
    if (
      !this.ready ||
      socket?.readyState !== WebSocket.OPEN ||
      socket.bufferedAmount > 2048
    )
      return
    const point = sample.point?.every((n) => n >= 0 && n <= 1)
      ? sample.point
      : null
    socket.send(JSON.stringify({ ...sample, point }))
  }
  async start(notify: (value: string) => void) {
    this.stop()
    const attempt = this.generation
    const runtime = preview()
    if (!runtime?.ticket || !runtime.endpoint) throw Error("Sign in to share.")
    const ticket = await runtime.ticket().catch((error) => {
      if (attempt === this.generation) throw error
      return null
    })
    if (attempt !== this.generation) return
    const url = new URL("/api/tracking/relay", runtime.endpoint)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    const ws = new WebSocket(url)
    this.socket = ws
    const timeout = setTimeout(() => ws.close(), 12000)
    ws.onopen = () => ws.send(JSON.stringify({ ticket }))
    ws.onmessage = (event) => {
      if (attempt !== this.generation) return
      try {
        const message = JSON.parse(event.data)
        if (message.type !== "sharing" || typeof message.code !== "string") {
          ws.close()
          return
        }
        clearTimeout(timeout)
        this.ready = true
        notify(message.code)
      } catch {
        ws.close()
      }
    }
    ws.onclose = () => {
      clearTimeout(timeout)
      if (attempt === this.generation) {
        this.stop()
        notify("")
      }
    }
  }
}
