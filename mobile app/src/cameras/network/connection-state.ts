export type StreamStatus =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "stalled"
  | "failed"
  | "stopped"

export type StreamSnapshot = {
  status: StreamStatus
  attempt: number
  lastFrameAt: number | null
  error: string | null
}

const STALE_AFTER_MS = 2500
const MAX_RECONNECT_ATTEMPTS = 5

export class StreamConnectionState {
  private value: StreamSnapshot = {
    status: "idle",
    attempt: 0,
    lastFrameAt: null,
    error: null,
  }

  snapshot(): StreamSnapshot {
    return { ...this.value }
  }

  beginAttempt(): StreamSnapshot {
    this.value = {
      ...this.value,
      status: this.value.attempt === 0 ? "connecting" : "reconnecting",
      error: null,
    }
    return this.snapshot()
  }

  frame(timestamp: number): StreamSnapshot {
    this.value = {
      status: "live",
      attempt: 0,
      lastFrameAt: timestamp,
      error: null,
    }
    return this.snapshot()
  }

  checkFreshness(now: number): StreamSnapshot {
    if (
      this.value.status === "live" &&
      this.value.lastFrameAt !== null &&
      now - this.value.lastFrameAt > STALE_AFTER_MS
    ) {
      this.value = { ...this.value, status: "stalled" }
    }
    return this.snapshot()
  }

  failed(message: string): StreamSnapshot {
    const attempt = this.value.attempt + 1
    this.value = {
      ...this.value,
      attempt,
      status: attempt > MAX_RECONNECT_ATTEMPTS ? "failed" : "reconnecting",
      error: message,
    }
    return this.snapshot()
  }

  stop(): StreamSnapshot {
    this.value = {
      status: "stopped",
      attempt: 0,
      lastFrameAt: null,
      error: null,
    }
    return this.snapshot()
  }

  reconnectDelayMs(): number {
    if (this.value.status !== "reconnecting") return 0
    return Math.min(8000, 500 * 2 ** Math.max(0, this.value.attempt - 1))
  }
}
