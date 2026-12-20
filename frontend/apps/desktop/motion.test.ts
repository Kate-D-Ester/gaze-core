import { test, expect } from "bun:test"
import { BubbleMotion } from "./motion"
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
