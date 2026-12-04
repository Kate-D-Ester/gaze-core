/** Keep at most one frame in the WebView; replace the waiting frame with the newest. */
export class LatestEyeFrame<T extends { frameId: number }> {
  private ready = false
  private inFlight: number | null = null
  private latest: T | null = null

  constructor(private readonly send: (frame: T) => void) {}

  setReady(ready: boolean) {
    this.ready = ready
    if (!ready) this.reset()
    else this.flush()
  }

  offer(frame: T) {
    this.latest = frame
    this.flush()
  }

  complete(frameId: number) {
    if (this.inFlight !== frameId) return
    this.inFlight = null
    this.flush()
  }

  reset() {
    this.inFlight = null
    this.latest = null
  }

  private flush() {
    if (!this.ready || this.inFlight !== null || !this.latest) return
    const frame = this.latest
    this.latest = null
    this.inFlight = frame.frameId
    this.send(frame)
  }
}
