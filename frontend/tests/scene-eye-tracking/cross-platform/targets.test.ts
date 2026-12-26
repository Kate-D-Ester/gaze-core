import { expect, test } from "bun:test"
import type {
  SceneHold,
  SceneRig,
} from "../../../apps/web/src/features/scene-rig/scene.types"
import {
  targetOptions,
  sensorPixel,
  previewPixel,
  isValidDepth,
  checkSummary,
  depthDetails,
  moveTarget,
} from "../../../apps/web/src/features/scene-rig/targets"
import * as mobile from "../../../../mobile app/scripts/scene-client-entry"

const rig = { mode: "both", ready: true, depth: true } as SceneRig
const near: SceneHold = { pixel: [319.5, 239.5], frames: [], depthMm: 350 }
const far = { ...near, depthMm: 2000 }

test("the guide opens at placement for setup and at fixation for a saved rig", () => {
  const path = "/calibration/assembly.html"
  for (const mode of ["left", "right", "both"] as const) {
    const base = path + "?mode=" + mode + "&theme=dark"
    expect(mobile.guideLink(path, mode, "dark", false)).toBe(base)
    expect(mobile.guideLink(path, mode, "dark", true)).toBe(
      base + "&view=distance"
    )
  }
})

test("checking a saved rig stays read-only for a single target and a pair", () => {
  expect(mobile.targetOptions).toBe(targetOptions)
  for (const holds of [[near], [near, far]]) {
    expect(targetOptions(rig, holds, false)).toMatchObject({
      checking: true,
      allowDepth: true,
      requireDepth: true,
      canVerify: true,
    })
  }
  expect(targetOptions(rig, [near], true).canVerify).toBe(false)
  expect(targetOptions(rig, [near, far], true)).toMatchObject({
    checking: false,
    canVerify: true,
  })
  expect(targetOptions({ ...rig, ready: false }, [near], false).canVerify).toBe(
    false
  )
  expect(
    targetOptions({ ...rig, mode: "left", depth: false }, [], false).allowDepth
  ).toBe(false)
  expect(
    targetOptions({ ...rig, mode: "right", depth: false }, [], false).allowDepth
  ).toBe(false)
  expect(targetOptions({ ...rig, depth: false }, [], false).allowDepth).toBe(
    false
  )
  expect(
    targetOptions(rig, [{ ...near, depthMm: undefined }], true).allowDepth
  ).toBe(false)
  expect(targetOptions(rig, [], false).requireDepth).toBe(true)
  expect(isValidDepth("", true)).toBe(false)
  expect(isValidDepth("", false)).toBe(true)
  for (const value of ["79", "10001", "Infinity", "0", "foo"])
    expect(isValidDepth(value, true)).toBe(false)
  for (const value of ["80", "345.5", "10000"])
    expect(isValidDepth(value, true)).toBe(true)
  expect(
    checkSummary({ ...rig, worstDegrees: 0.0232, depthRelativeWorst: 0.086 })
  ).toContain("8.6%")
})

test("one eye offers a single optional surface per session and keeps the stereo field separate", () => {
  for (const mode of ["left", "right"] as const) {
    const single = { ...rig, mode, depth: false }
    expect(targetOptions(single, [], false).allowPlane).toBe(false)
    const fresh = targetOptions(single, [], true)
    expect(fresh.allowPlane).toBe(true)
    const hold = mobile.makeTarget(near.pixel, "600", fresh)
    expect(hold.planeMm).toBe(600)
    expect(hold.depthMm).toBeUndefined()
    expect(targetOptions(single, [hold], true).allowPlane).toBe(false)
    const check = targetOptions({ ...single, planeMm: 600 }, [], false)
    expect(check.allowPlane).toBe(true)
    expect(mobile.makeTarget(near.pixel, "", check).planeMm).toBe(600)
    expect(mobile.makeTarget(near.pixel, "250", check).planeMm).toBe(250)
  }
  const stereo = targetOptions(rig, [], false)
  expect(stereo.allowPlane).toBe(false)
  expect(mobile.makeTarget(near.pixel, "350", stereo)).toEqual(near)
})

test("web, desktop and native markers share the centre of each sensor pixel", () => {
  expect(mobile.sensorPixel).toBe(sensorPixel)
  expect(mobile.previewPixel).toBe(previewPixel)
  expect(sensorPixel(180, 360, 640)).toBe(319.5)
  expect(sensorPixel(0, 360, 640)).toBe(0)
  expect(sensorPixel(360, 360, 640)).toBe(639)
  for (const pixel of [0, 0.25, 17.3, 319.5, 638.75, 639]) {
    expect(sensorPixel(previewPixel(pixel, 357, 640), 357, 640)).toBeCloseTo(
      pixel,
      10
    )
  }
})

test("scene target adjustments retain subpixels, follow the preview and stop at the edges", () => {
  const frame = { width: 640, height: 480 }
  expect(moveTarget(undefined, "Enter", frame, false, false)).toEqual([
    319.5, 239.5,
  ])
  expect(moveTarget(near.pixel, "ArrowUp", frame, false, false)).toEqual([
    319.5, 239.25,
  ])
  expect(moveTarget(near.pixel, "ArrowRight", frame, true, true)).toEqual([
    314.5, 239.5,
  ])
  expect(moveTarget([0, 1.25], "ArrowLeft", frame, false, false)).toEqual([
    0, 1.25,
  ])
  expect(moveTarget([5, 478], "ArrowDown", frame, true, true)).toEqual([5, 479])
  expect(moveTarget(near.pixel, "Tab", frame, false, false)).toBeUndefined()
})

test("the shared eye hint distinguishes measured distance from a withheld far estimate", () => {
  const result = {
    ...rig,
    depthChecks: [
      {
        targetMm: 5000,
        medianMm: null,
        reported: 0,
        frames: 8,
        worstDegrees: 0.05,
      },
      {
        targetMm: 350,
        medianMm: 352.3,
        reported: 8,
        frames: 8,
        worstDegrees: 0.04,
      },
    ],
  }
  expect(mobile.depthDetails).toBe(depthDetails)
  expect(depthDetails(rig)).toBe("")
  const hint = depthDetails(result)
  expect(hint).toContain("350 mm → 352 mm")
  expect(hint).toContain("5000 mm → uncertain")
  expect(hint).toContain("8/8")
  expect(hint).toContain("0/8")
  expect(result.depthChecks[0].targetMm).toBe(5000)
})
