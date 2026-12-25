// The filter runs in display pixels and never feeds back into the SDK.
export class BubbleMotion {
  x = 0
  y = 0
  stretch = 0
  angle = 0
  private targetX = 0
  private targetY = 0
  private last = -Infinity
  private stabilized = false
  private remaining = 0

  move(x: number, y: number, now: number, reduced = false, stabilized = false) {
    if (reduced || now - this.last > 350 || stabilized !== this.stabilized) {
      this.x = x
      this.y = y
      this.stretch = 0
      this.remaining = 0
    } else if (stabilized && (x !== this.targetX || y !== this.targetY)) {
      // Ease only the last few display pixels. A saccade lands immediately
      // and animates the ring shape without dragging the cursor behind it.
      const dx = x - this.x
      const dy = y - this.y
      const distance = Math.hypot(dx, dy)
      const lag = Math.min(12, distance) * Math.max(0, 1 - distance / 80)
      const fraction = distance > 0 ? lag / distance : 0
      this.x = x - dx * fraction
      this.y = y - dy * fraction
      this.remaining = lag > 0 ? 64 : 0
      const stretch = Math.min(0.24, (distance - 12) / 450)
      if (stretch > 0 && stretch >= this.stretch) {
        this.angle = Math.atan2(dy, dx)
        this.stretch = stretch
      }
    }
    this.stabilized = stabilized
    this.targetX = x
    this.targetY = y
    this.last = now
  }

  transform(maxScale: number) {
    const stretch = Math.min(this.stretch, maxScale - 1)
    // At maximum diameter the ring can still contract across the movement.
    const squash = this.stabilized ? this.stretch : stretch
    return `rotate(${this.angle}rad) scale(${1 + stretch},${1 - squash * 0.38})`
  }

  advance(ms: number) {
    const dx = this.targetX - this.x
    const dy = this.targetY - this.y
    const dt = Math.max(0, Math.min(ms, 64))
    if (this.stabilized) {
      // Quadratic ease-out with a fixed finish time across refresh rates.
      const left = Math.max(0, this.remaining - dt)
      const fraction = this.remaining > 0 ? (left / this.remaining) ** 2 : 0
      this.x = this.targetX - dx * fraction
      this.y = this.targetY - dy * fraction
      this.remaining = left
      this.stretch *= Math.exp(-dt / 60)
      if (this.stretch < 0.002) {
        this.stretch = 0
      }
      return left > 0 || this.stretch > 0
    }
    const distance = Math.hypot(dx, dy)
    const response = 1 - Math.exp(-dt / (distance > 65 ? 22 : 42))
    this.x += dx * response
    this.y += dy * response
    if (distance > 3) {
      this.angle = Math.atan2(dy, dx)
    }
    const desired = Math.min(0.42, distance / 550)
    this.stretch +=
      (desired - this.stretch) *
      (1 - Math.exp(-dt / (desired > this.stretch ? 28 : 80)))
    if (distance < 0.18 && this.stretch < 0.002) {
      this.x = this.targetX
      this.y = this.targetY
      this.stretch = 0
      return false
    }
    return true
  }
}

// Keep animation on the display clock, independent of camera and React updates.
export class BubbleAnimator {
  private motion = new BubbleMotion()
  private last = 0
  private request = 0
  private maxScale = Infinity
  private reduced =
    typeof matchMedia === "function"
      ? matchMedia("(prefers-reduced-motion: reduce)")
      : null
  constructor(
    private render: (x: number, y: number, transform: string) => void
  ) {}
  clear() {
    if (this.request) {
      cancelAnimationFrame(this.request)
    }
    this.request = 0
    this.last = 0
  }
  move(x: number, y: number, maxScale = Infinity, stabilized = false) {
    this.maxScale = Math.max(1, maxScale)
    const now = performance.now()
    if (stabilized && this.request) {
      this.motion.advance(now - this.last)
      this.last = now
    }
    this.motion.move(
      x,
      y,
      now,
      !!this.reduced?.matches || !this.last,
      stabilized
    )
    // Rebase the visual offset before the browser paints a new target.
    if (this.request) {
      cancelAnimationFrame(this.request)
    } else {
      this.last = now
    }
    this.draw(now)
  }
  private draw = (now: number) => {
    const m = this.motion
    const moving = m.advance(now - this.last)
    this.last = now
    this.render(m.x, m.y, m.transform(this.maxScale))
    this.request = moving ? requestAnimationFrame(this.draw) : 0
  }
}
