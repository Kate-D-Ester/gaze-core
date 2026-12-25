import { test, expect } from "bun:test"
import { BubbleMotion } from "../web/src/features/gaze-bubble/bubble-motion"
test("glides without overshoot and returns to a circle at common display rates", () => {
  for (const hz of [30, 60, 120, 144]) {
    const b = new BubbleMotion()
    b.move(100, 200, 0)
    b.move(1100, 200, 30)
    b.advance(1000 / hz)
    expect(b.stretch).toBeGreaterThan(0)
    for (let i = 0; i < hz; i++) {
      const prev = b.x
      b.advance(1000 / hz)
      expect(b.x).toBeGreaterThanOrEqual(prev)
      expect(b.x).toBeLessThanOrEqual(1100)
      expect(b.y).toBe(200)
    }
    expect(b.x).toBe(1100)
    expect(b.stretch).toBe(0)
  }
})
test("snaps after loss or reduced motion without a false sweep", () => {
  const b = new BubbleMotion()
  b.move(100, 200, 0)
  b.move(550, 490, 500)
  expect(b.x).toBe(550)
  b.move(100, 200, 520, true)
  expect(b.advance(16)).toBe(false)
  expect(b.x).toBe(100)
})

test("desktop stabilization attenuates stationary jitter before animating", async () => {
  const { GazeBubbleProcessor } =
    await import("../web/src/features/gaze-bubble/gaze-bubble")
  const processor = new GazeBubbleProcessor()
  const options = {
    width: 1440,
    height: 900,
    profile: "remote-webcam" as const,
    stabilize: false,
    errorRadiusPx: null,
    verified: true,
  }
  const readings = []
  for (let n = 0; n < 35; n++) {
    const timestamp = n * 55
    const input = 0.5 + (n % 2 === 0 ? 0.004 : -0.004)
    const bubble = processor.update(
      { point: [input, 0.5], timestamp },
      options,
      timestamp
    )!
    if (n > 10) readings.push(bubble.center[0])
    expect(bubble.rawPoint[0]).toBeCloseTo(input, 6)
  }
  expect(Math.max(...readings) - Math.min(...readings)).toBeLessThan(0.008)
  expect(processor.update(null, options, 2000)).toBeNull()
})

test("compensated movement eases jitter but lands long glances immediately at every refresh rate", () => {
  for (const hz of [30, 60, 120, 144]) {
    const m = new BubbleMotion()
    m.move(300, 200, 0, false, true)
    m.move(306, 208, 40, false, true)
    expect(Math.hypot(306 - m.x, 208 - m.y)).toBeLessThanOrEqual(10)
    expect(m.x).toBeLessThan(306)
    m.advance(1000 / hz)
    expect(m.x).toBeGreaterThan(300)
    expect(m.x).toBeLessThan(306)
    for (let i = 0; i < Math.ceil(hz * 0.08); i++) m.advance(1000 / hz)
    expect([m.x, m.y]).toEqual([306, 208])
    m.move(1400, 25, 150, false, true)
    expect([m.x, m.y]).toEqual([1400, 25])
    expect(m.stretch).toBeGreaterThan(0)
    for (let i = 0; i < hz / 2; i++) m.advance(1000 / hz)
    expect(m.stretch).toBe(0)
    expect([m.x, m.y]).toEqual([1400, 25])
  }
})
test("rapid retargeting cannot accumulate delay, and gaps and reduced motion clear the stretch", () => {
  const m = new BubbleMotion()
  m.move(0, 0, 0, false, true)
  for (let i = 1; i <= 80; i++) {
    const x = i * 7,
      y = i % 2 ? 10 : 0
    m.move(x, y, i * 10, false, true)
    expect(Math.hypot(x - m.x, y - m.y)).toBeLessThanOrEqual(12.001)
    m.advance(10)
  }
  m.move(1000, 500, 810, false, true)
  m.move(5, 10, 820, true, true)
  expect([m.x, m.y, m.stretch]).toEqual([5, 10, 0])
  m.move(1000, 500, 840, false, true)
  m.move(15, 25, 1300, false, true)
  expect([m.x, m.y, m.stretch]).toEqual([15, 25, 0])
})
