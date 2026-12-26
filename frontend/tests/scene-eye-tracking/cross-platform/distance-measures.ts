import assert from "node:assert/strict"
import {
  fitWearer,
  projectScene,
  verifyWearer,
  type Hardware,
} from "../../../../backend/src/scene/solve"
import type { Vector3 } from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type { CV } from "../../../apps/web/src/features/eye-tracking/opencv.types"
import { angle } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import type { SceneFrame } from "../../../apps/web/src/features/scene-rig/scene.types"
import { capture, sceneLens, type Scenario } from "./fixtures"

const depths = [
  200, 250, 350, 500, 600, 750, 1000, 1500, 2000, 3000, 4100, 5000, 7500, 10000,
]
// x/z and y/z in the scene camera, independent of the two anchor bearings.
const directions = [
  [0, 0],
  [-0.127, -0.08],
  [0.076, -0.036],
  [0.145, 0.08],
  [-0.09, 0.14],
  [-0.18, 0.04],
  [0.19, -0.057],
  [0.015, -0.15],
]

function summary(values: number[]) {
  const shown = values.length
  if (!shown) return { shown, mean: null, worst: null }
  const mean = values.reduce((s, x) => s + x, 0) / shown
  return { shown, mean, worst: Math.max(...values) }
}

// Wearer straight ahead, with the scene lens on the right rim and above
// the bridge. The expected scene pixel moves even along this fixed line.
export async function measureBridgeLine(
  cv: CV,
  setup: Scenario,
  fitted: Hardware
) {
  const zValues = [350, 1500, 250, 5000, 250, 3000, 350, 10000, 250, 2000]
  const targets: Vector3[] = zValues.map((z) => [-(setup.sceneX ?? 0), 22, z])
  const { hardware, holds } = await capture(cv, setup, targets, fitted)
  const lens = { cx: 319.5, cy: 239.5, f: 430 }
  const measurements = holds.map(({ target: [x, y, z], frames }) => ({
    frames,
    depthMm: z,
    pixel: [lens.cx + (lens.f * x) / z, lens.cy + (lens.f * y) / z] as [
      number,
      number,
    ],
  }))
  const wearer = fitWearer(hardware, measurements.slice(0, 2))
  const saved = structuredClone(wearer)
  const checked = verifyWearer(hardware, wearer, [
    measurements[2],
    measurements[5],
  ])
  const results = measurements.slice(2).map(({ frames, depthMm: z }, i) => {
    const errors: number[] = []
    const distances: number[] = []
    for (const frame of frames) {
      const result = projectScene(
        hardware,
        wearer,
        frame,
        checked.checkVergenceDegrees
      )
      if (!result.pixel) continue
      const [x, y] = result.pixel
      errors.push(
        angle(
          [(x - lens.cx) / lens.f, (y - lens.cy) / lens.f, 1],
          targets[i + 2]
        )
      )
      if (result.depthMm !== null)
        distances.push(Math.abs(result.depthMm / z - 1))
    }
    return {
      z,
      total: frames.length,
      angle: summary(errors),
      depth: summary(distances),
    }
  })
  assert.deepEqual(wearer, saved)
  return results
}

export async function measureDistances(
  cv: CV,
  setup: Scenario,
  fitted?: Hardware,
  reference = sceneLens(setup.sceneWidth)
) {
  const stereo = setup.mode === "both"
  const references: Vector3[] = stereo
    ? [
        [0, 5.25, 350],
        [0, 22.5, 1500],
      ]
    : [
        [0, 20, 600],
        [60, -25, 600],
      ]
  const { hardware, holds, sensors, sides } = await capture(
    cv,
    setup,
    references,
    fitted
  )
  const anchors = holds.map(({ target, frames }) => ({
    pixel: [
      reference.cx + (reference.fx * target[0]) / target[2],
      reference.cy + (reference.fy * target[1]) / target[2],
    ] as [number, number],
    frames,
    depthMm: stereo ? target[2] : undefined,
    planeMm: stereo ? undefined : target[2],
  }))
  const wearer = fitWearer(hardware, anchors)
  const saved = structuredClone(wearer)
  // Always score in the independently specified physical pinhole camera.
  const { width, height, cx, cy, fx, fy } = reference
  let seq = 0
  const interval = 1000 / setup.rates.scene
  function read(target: Vector3) {
    const time = 100000 + ++seq * interval
    const frame: SceneFrame = {
      seq,
      now: time + 1,
      scene: { time, width, height },
    }
    for (const side of sides) frame[side] = sensors[side]!.read(target, time)
    return frame
  }
  function onSurface(z: number) {
    if (stereo) return wearer
    // A single eye requires a user-supplied plane. Check each new plane
    // independently on the saved correction before showing a point.
    const check: Vector3 = [0.02 * z, 0.04 * z, z]
    const frames = Array.from({ length: 40 }, () => read(check)).slice(15)
    const { planeMm } = verifyWearer(hardware, wearer, [
      {
        pixel: [cx + 0.02 * fx, cy + 0.04 * fy],
        frames,
        planeMm: z,
      },
    ])
    assert.equal(planeMm, z)
    return { ...wearer, planeMm }
  }
  const results = []
  for (const z of depths) {
    const active = onSurface(z)
    const errors: number[] = []
    const relativeDepth: number[] = []
    let total = 0
    for (const [u, v] of directions) {
      const target: Vector3 = [u * z, v * z, z]
      // Let the detector settle after each jump. Count every one of the
      // next three frames, including lost eyes and withheld estimates.
      for (let tick = 0; tick < 10; tick++) {
        const frame = read(target)
        if (tick < 7) continue
        total++
        const result = projectScene(hardware, active, frame)
        if (!result.pixel) {
          assert.equal(result.depthMm, null)
          continue
        }
        const [x, y] = result.pixel
        errors.push(angle([(x - cx) / fx, (y - cy) / fy, 1], target))
        if (!stereo) assert.equal(result.depthMm, null)
        if (result.depthMm !== null)
          relativeDepth.push(Math.abs(result.depthMm / z - 1))
      }
    }
    results.push({
      z,
      total,
      angle: summary(errors),
      depth: summary(relativeDepth),
    })
  }
  assert.deepEqual(wearer, saved)
  return results
}
