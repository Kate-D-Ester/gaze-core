import type { PreviewOutput } from "@/features/remote-eye-tracking/preview.types"
import { preview } from "@/features/remote-eye-tracking/preview"

export class Sharing {
  private socket?: WebSocket
  private generation = 0
  stop() {
    this.generation++
    this.socket?.close()
    this.socket = undefined
  }
  send(sample: PreviewOutput) {
    const socket = this.socket
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 2048)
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
    const ticket = await runtime.ticket()
    if (attempt !== this.generation) return
    const url = new URL("/api/tracking/relay", runtime.endpoint)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    const ws = new WebSocket(url)
    this.socket = ws
    ws.onopen = () => ws.send(JSON.stringify({ ticket }))
    ws.onmessage = (event) => {
      if (attempt !== this.generation) return
      const message = JSON.parse(event.data)
      if (message.type !== "sharing") return
      notify(message.code)
    }
    ws.onclose = () => {
      if (attempt === this.generation) {
        this.stop()
        notify("")
      }
    }
  }
}
