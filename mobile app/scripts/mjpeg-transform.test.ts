import { expect, test } from "bun:test"
import { defaultMjpegTransform, nextMjpegTransform } from "../src/cameras/mjpeg-transform"

test("rotations wrap and opposite actions cancel", () => {
  const right = nextMjpegTransform(defaultMjpegTransform, "clockwise")
  expect(right.rotation).toBe(90)
  expect(nextMjpegTransform(right, "counterclockwise")).toEqual(defaultMjpegTransform)
  expect(nextMjpegTransform(defaultMjpegTransform, "counterclockwise").rotation).toBe(270)
})

test("horizontal and vertical flips toggle independently", () => {
  const horizontal = nextMjpegTransform(defaultMjpegTransform, "horizontal")
  expect(horizontal).toEqual({ rotation: 0, flipX: true, flipY: false })
  expect(nextMjpegTransform(horizontal, "vertical")).toEqual({ rotation: 0, flipX: true, flipY: true })
  expect(nextMjpegTransform(horizontal, "horizontal")).toEqual(defaultMjpegTransform)
})
