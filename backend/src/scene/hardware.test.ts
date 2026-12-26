import { expect, test } from "bun:test"
import type {
  SceneMode,
  SceneSetup,
  EyeSide,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"
import {
  projectRigPoint,
  type RigView,
} from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision"
import { fitHardware } from "./hardware"

const lens = {
  width: 640,
  height: 480,
  fx: 530,
  fy: 548,
  cx: 317,
  cy: 243,
  distortion: [-0.13, 0.025, 0.001, -0.0015, 0],
}
type XYZ = [number, number, number]
function rotate([x, y, z]: XYZ, pitch: number, yaw: number): XYZ {
  const depth = y * Math.sin(pitch) + z * Math.cos(pitch)
  return [
    x * Math.cos(yaw) + depth * Math.sin(yaw),
    y * Math.cos(pitch) - z * Math.sin(pitch),
    depth * Math.cos(yaw) - x * Math.sin(yaw),
  ]
}
function view(
  square: number,
  position: (x: number, y: number) => XYZ
): RigView {
  const ids = Array.from({ length: 24 }, (_, i) => i)
  const points = ids.map((id) =>
    projectRigPoint(
      lens,
      position(((id % 6) - 2.5) * square, (Math.floor(id / 6) - 1.5) * square)
    )!
  )
  return { width: 640, height: 480, ids, points }
}
function lensViews(square: number) {
  return Array.from({ length: 16 }, (_, i) =>
    view(square, (x, y) => {
      const [u, v, w] = rotate(
        [x, y, 0],
        0.29 * Math.sin(i),
        0.4 * Math.cos(i * 1.3)
      )
      const scale = square / 16
      return [
        u + ((i % 4) - 1.5) * 72 * scale,
        v + (Math.floor(i / 4) - 1.5) * 48 * scale,
        w + 300 * scale,
      ]
    })
  )
}
// The fixture's X and Y axes are reversed in camera coordinates. All cards
// face back down the stem. The eye cameras sit 28 mm behind their cards.
function capture(i: number, centerX: number) {
  const scene = centerX === 0
  const pixels = view(scene ? 16 : 2, (x, y) => {
    const [u, v, w] = rotate(
      [x + centerX, y, scene ? 300 : -32],
      0.08 * Math.sin(i * 1.4),
      0.1 * Math.cos(i)
    )
    return [u - centerX, v, w + (scene ? 0 : 60)]
  })
  return { ...pixels, time: i * 500 + 100 + centerX }
}
function setup(mode: SceneMode): SceneSetup {
  const input: SceneSetup = {
    name: "bench",
    mode,
    squareMm: { scene: 16 },
    views: { scene: lensViews(16) },
    wire: { scene: { hubToHousingMm: 5, housingToTMm: 295, heightMm: 0 } },
    holds: Array.from({ length: 6 }, (_, i) => ({ scene: capture(i, 0) })),
  }
  const eyes: EyeSide[] = mode === "both" ? ["left", "right"] : [mode]
  for (const eye of eyes) {
    const sign = eye === "left" ? -1 : 1
    input.squareMm[eye] = 2
    input.views[eye] = lensViews(2)
    input.wire[eye] = {
      distanceMm: 32 * Math.SQRT2,
      heightMm: 0,
      angleDeg: -sign * 135,
      cameraSide: "swivel",
      edgeDeg: -90,
    }
    input.holds.forEach((hold, i) => {
      hold[eye] = capture(i, sign * 32)
    })
  }
  return input
}
for (const mode of ["both", "left", "right"] as const) {
  test(`fits ${mode} from numeric 7x5 views`, async () => {
    const input = setup(mode)
    if (mode === "both")
      input.holds[0].left!.time = input.holds[0].right!.time - 100
    const result = await fitHardware(input)
    expect(result.mode).toBe(mode)
    expect(result.rmsPx).toBeLessThan(0.01)
    expect(Object.keys(result.lenses).sort()).toEqual(
      Object.keys(input.views).sort()
    )
    for (const eye of ["left", "right"] as const) {
      if (!input.views[eye]) {
        expect(result.poses[eye]).toBeUndefined()
        continue
      }
      expect(result.lenses[eye]!.fx).toBeCloseTo(530, 1)
      const [x, y, z] = result.poses[eye]!.translation
      expect(x).toBeCloseTo(eye === "left" ? -32 : 32, 1)
      expect(y).toBeCloseTo(0, 1)
      expect(z).toBeCloseTo(-60, 1)
    }
  })
}
test("checks even one skewed or repeated hold", async () => {
  const input = setup("both")
  const hold = input.holds[4]
  hold.left!.time = hold.scene.time - 69
  await expect(fitHardware(input)).rejects.toThrow(/100 ms/)
  const repeated = setup("right")
  repeated.holds[4] = repeated.holds[3]
  await expect(fitHardware(repeated)).rejects.toThrow(/increasing/)
})
test("rejects static poses despite fresh timestamps", async () => {
  const input = setup("left")
  for (const hold of input.holds) {
    hold.scene.points = input.holds[0].scene.points
    hold.left!.points = input.holds[0].left!.points
  }
  await expect(fitHardware(input)).rejects.toThrow(/distinct poses/)
})
test("rejects inconsistent resolution and repeated lens views", async () => {
  const input = setup("right")
  input.holds[5].right!.width++
  await expect(fitHardware(input)).rejects.toThrow(/resolution/)
  input.holds[5].right!.width--
  input.views.right = Array(10).fill(input.views.right![0])
  await expect(fitHardware(input)).rejects.toThrow(/distinct board views/)
})

test("rejects incompatible eye and scene poses", async () => {
  const input = setup("left")
  for (const hold of input.holds) {
    hold.left!.points = input.holds[0].left!.points
  }
  await expect(fitHardware(input)).rejects.toThrow(/transforms disagree/)
})
