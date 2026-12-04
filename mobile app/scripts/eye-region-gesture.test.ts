import { expect, test } from "bun:test"
import { beginEyeRegionDrag, updateEyeRegionDrag } from "../src/vision/eye-region-gesture"

const viewport = { frameWidth: 640, frameHeight: 480, previewWidth: 320, previewHeight: 240 }
const region = { x: 100, y: 80, width: 200, height: 160 }

test("an ROI drag follows the same finger displacement through repeated updates", () => {
  const drag = beginEyeRegionDrag(region, viewport, { x: 100, y: 80 }, { x: 140, y: 300 })
  const forward = updateEyeRegionDrag(drag, viewport, { x: 165, y: 312 })
  expect(forward).toEqual({ x: 150, y: 104, width: 200, height: 160 })
  expect(updateEyeRegionDrag(drag, viewport, { x: 155, y: 306 })).toEqual({
    x: 130, y: 92, width: 200, height: 160,
  })
  expect(updateEyeRegionDrag(drag, viewport, { x: 165, y: 312 })).toEqual(forward)
})

test("resizing from a corner keeps the opposite corner fixed at the frame boundary", () => {
  const drag = beginEyeRegionDrag(region, viewport, { x: 150, y: 120 }, { x: 190, y: 340 })
  expect(updateEyeRegionDrag(drag, viewport, { x: 500, y: 600 })).toEqual({
    x: 100, y: 80, width: 540, height: 400,
  })
})

test("drawing a new ROI stays inside the camera frame", () => {
  const drag = beginEyeRegionDrag(region, viewport, { x: 302, y: 219 }, { x: 342, y: 419 })
  expect(updateEyeRegionDrag(drag, viewport, { x: 282, y: 369 })).toEqual({
    x: 484, y: 338, width: 120, height: 100,
  })
})

test("a tap or a resized preview cannot replace the committed region", () => {
  const drag = beginEyeRegionDrag(region, viewport, { x: 245, y: 180 }, { x: 285, y: 400 })
  expect(updateEyeRegionDrag(drag, viewport, { x: 285, y: 401 })).toBeNull()
  expect(updateEyeRegionDrag(drag, { ...viewport, previewWidth: 295 }, { x: 310, y: 410 })).toBeNull()
})
