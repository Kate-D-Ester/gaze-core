import type { PreviewOutput } from "@/features/remote-eye-tracking/preview.types"
import { preview } from "@/features/remote-eye-tracking/preview"
export type Grant = {
  keyId: string
  label: string
  connecting?: boolean
}
type Coordinates = {
  point: PreviewOutput["point"]
  desktopPixels: PreviewOutput["point"]
}

export class Sharing {
  private socket?: WebSocket
  private generation = 0
  private publish?: (sample: PreviewOutput, coords: Coordinates) => void
  // Capture the destination before native conversion. An in-flight sample
  // must never be delivered to a key selected later.
  sink() {
    return this.publish
  }
  stop() {
    this.generation++
    this.publish = undefined
    this.socket?.close()
    this.socket = undefined
  }
  async start(
    grant: Grant,
    notify: (value: Grant | null, issue?: string) => void
  ) {
    this.stop()
    const attempt = this.generation
    const runtime = preview()
    if (!runtime?.desktop || !grant.keyId) throw Error("Choose a key")
    const ticket = await runtime.ticket(grant.keyId).catch((error) => {
      if (attempt === this.generation) throw error
      return null
    })
    if (attempt !== this.generation || !ticket) return
    const url = new URL("/api/tracking/relay", runtime.endpoint)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    const ws = new WebSocket(url)
    this.socket = ws
    const timeout = setTimeout(() => ws.close(), 12000)
    let last = 0
    const heartbeat = setInterval(() => {
      if (
        this.socket === ws &&
        this.publish &&
        performance.now() - last > 15000 &&
        ws.readyState === WebSocket.OPEN
      )
        ws.send(
          JSON.stringify({
            point: null,
            quality: 0,
            timestamp: performance.now(),
          })
        )
    }, 20000)
    ws.onopen = () => ws.send(JSON.stringify({ ticket }))
    ws.onmessage = ({ data }) => {
      if (attempt !== this.generation) return
      try {
        if (JSON.parse(data).type !== "sharing") {
          ws.close()
          return
        }
      } catch {
        ws.close()
        return
      }
      clearTimeout(timeout)
      this.publish = (sample, { point, desktopPixels }) => {
        if (
          this.socket !== ws ||
          ws.readyState !== WebSocket.OPEN ||
          ws.bufferedAmount > 2048
        )
          return
        const valid = point?.every((x) => x >= 0 && x <= 1)
        last = performance.now()
        ws.send(
          JSON.stringify({
            point: valid ? point : null,
            desktopPixels: valid ? desktopPixels : null,
            timestamp: sample.timestamp,
            quality: valid ? sample.quality : 0,
          })
        )
      }
      notify(grant)
    }
    ws.onclose = ({ code }) => {
      clearInterval(heartbeat)
      clearTimeout(timeout)
      if (attempt !== this.generation) return
      this.stop()
      notify(
        null,
        code === 4409
          ? "This key is already receiving another stream."
          : "SDK sharing ended. Check your connection and API key."
      )
    }
  }
}
