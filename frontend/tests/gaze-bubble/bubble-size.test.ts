import { expect, test } from "bun:test"
import {
  fitSize,
  measuredSize,
  normalizeMaximum,
} from "../../apps/web/src/features/gaze-bubble/bubble-size"

test("automatic sizing preserves the original error rule, minimum, fallback and ceiling", () => {
  expect(measuredSize(null)).toEqual({ diameter: 28, maximum: 300 })
  expect(measuredSize(1).diameter).toBe(20)
  expect(measuredSize(12).diameter).toBe(24)
  expect(measuredSize(137).diameter).toBe(274)
  expect(measuredSize(230).diameter).toBe(300)
  expect(measuredSize(Infinity).diameter).toBe(300)
})
test("the user changes only the ceiling, never the underlying estimate", () => {
  expect(measuredSize(137, 100).diameter).toBe(100)
  expect(measuredSize(137, 450).diameter).toBe(274)
  expect(measuredSize(188, 450).diameter).toBe(376)
  expect(measuredSize(12, 450).diameter).toBe(24)
  expect(measuredSize(null, 450).diameter).toBe(28)
  expect(measuredSize(Infinity, 40).diameter).toBe(40)
  expect(fitSize(measuredSize(137, 450), 500, 180)).toEqual({
    diameter: 90,
    maximum: 90,
  })
  expect(fitSize(measuredSize(25.125), 1440, 900).diameter).toBe(50.25)
})
test("invalid stored limits fall back safely", () => {
  expect(normalizeMaximum(NaN)).toBe(300)
  expect(normalizeMaximum(null)).toBe(300)
  expect(normalizeMaximum(-1)).toBe(20)
  expect(normalizeMaximum(1e7)).toBe(500)
})
