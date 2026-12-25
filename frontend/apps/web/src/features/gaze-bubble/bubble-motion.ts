// The filter runs in display pixels and never feeds back into the SDK.
export class BubbleMotion {
  x = 0
  y = 0
  stretch = 0
  angle = 0
  private targetX = 0
  private targetY = 0
  private last = -Infinity

  move(x: number, y: number, now: number, reduced = false) {
    if (reduced || now - this.last > 350) {
      this.x = x
      this.y = y
      this.stretch = 0
    }
    this.targetX = x
    this.targetY = y
    this.last = now
  }

  advance(ms: number) {
    const dx = this.targetX - this.x
    const dy = this.targetY - this.y
    const distance = Math.hypot(dx, dy)
    const dt = Math.max(0, Math.min(ms, 64))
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
  move(x: number, y: number, maxScale = Infinity, immediate = false) {
    if (immediate) {
      this.clear()
      this.render(x, y, "")
      return
    }
    this.maxScale = Math.max(1, maxScale)
    const now = performance.now()
    this.motion.move(x, y, now, !!this.reduced?.matches || !this.last)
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
    const s = Math.min(m.stretch, this.maxScale - 1)
    this.render(
      m.x,
      m.y,
      `rotate(${m.angle}rad) scale(${1 + s},${1 - s * 0.38})`
    )
    this.request = moving ? requestAnimationFrame(this.draw) : 0
  }
}
