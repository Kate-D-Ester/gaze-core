import { expect, test } from "bun:test"
import { fitEyeRegion } from "../src/vision/eye-region-fit"

test("keeps a valid eye region unchanged", () => {
  const region = { x: 50, y: 40, width: 200, height: 100 }
  expect(fitEyeRegion(region, 640, 360)).toEqual(region)
})

test("reopens a usable frame region when a saved crop is outside a new camera", () => {
  const result = fitEyeRegion({ x: 1000, y: 500, width: 250, height: 150 }, 640, 360)
  expect(result).toEqual({ x: 32, y: 18, width: 576, height: 324 })
})

test("clips a partially overlapping crop without shrinking to a tiny strip", () => {
  expect(fitEyeRegion({ x: 500, y: 100, width: 200, height: 200 }, 640, 360)).toEqual({ x: 500, y: 100, width: 140, height: 200 })
  expect(fitEyeRegion({ x: 630, y: 100, width: 200, height: 200 }, 640, 360)).toEqual({ x: 32, y: 18, width: 576, height: 324 })
})
