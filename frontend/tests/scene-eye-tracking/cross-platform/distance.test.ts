import { expect, test } from "bun:test"
import {
  fitWearer,
  projectScene,
  verifyWearer,
} from "../../../../backend/src/scene/solve"
import { loadOpenCv } from "../../../apps/web/src/features/eye-tracking/opencv"
import type { Vector3 } from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import { angle } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import type { SceneFrame } from "../../../apps/web/src/features/scene-rig/scene.types"
import { capture, pixel, scenarios, sceneLens, type Scenario } from "./fixtures"
import { mobileFrames } from "./mobile"
import { calibrationRequest } from "./transport"

const standard = scenarios[0]

test("alternating 25 cm and 5 m keeps one-frame stereo lag out of the cursor", async () => {
  const { cv } = await loadOpenCv()
  const { hardware, sensors, holds } = await capture(cv, standard, [
    [0, 5.25, 350],
    [0, 22.5, 1500],
  ])
  const lens = sceneLens(standard.sceneWidth)
  const wearer = fitWearer(
    hardware,
    holds.map(({ target, frames }) => ({
      pixel: pixel(lens.width, target),
      frames,
      depthMm: target[2],
    }))
  )
  // Each target changes the vergence. One direction of travel leaves a
  // single eye almost stationary. No settling frames are discarded here.
  const targets: Vector3[] = [
    [0, 22, 250],
    [0, 22, 5000],
    [-15, 7.5, 250],
    [250, -250, 5000],
    [15, 7.5, 250],
    [-250, -250, 5000],
  ]
  let seq = 0
  let laggedVisible = 0
  let worstDegrees = 0
  for (const lag of ["left", "right"] as const) {
    let previous: SceneFrame | undefined
    let delayed: SceneFrame | undefined
    for (const target of targets) {
      for (let tick = 0; tick < 6; tick++) {
        const time = 100000 + (++seq * 1000) / 30
        const frame: SceneFrame = {
          seq,
          now: time + 1,
          scene: { time, width: lens.width, height: lens.height },
          left: sensors.left!.read(target, time),
          right: sensors.right!.read(target, time),
        }
        const current = projectScene(hardware, wearer, frame, 0, previous)
        expect(current.pixel).not.toBeNull()
        const mixed = { ...frame, [lag]: previous?.[lag] }
        const checked = projectScene(hardware, wearer, mixed, 0, delayed)
        if (checked.pixel) laggedVisible++
        previous = frame
        delayed = mixed
        if (tick >= 2) expect(checked.pixel).not.toBeNull()
        for (const result of [current, checked]) {
          if (!result.pixel) {
            expect(result.depthMm).toBeNull()
            continue
          }
          const [x, y] = result.pixel
          const bearing: Vector3 = [
            (x - lens.cx) / lens.fx,
            (y - lens.cy) / lens.fy,
            1,
          ]
          const error = angle(bearing, target)
          worstDegrees = Math.max(worstDegrees, error)
          expect(error).toBeLessThan(0.5)
          if (result.depthMm !== null)
            expect(Math.abs(result.depthMm / target[2] - 1)).toBeLessThan(0.2)
        }
      }
    }
  }
  console.info("Rapid fixation changes", {
    synchronousVisible: seq,
    laggedVisible,
    worstDegrees,
  })
}, 60000)

const cases: Scenario[] = [
  standard,
  {
    ...standard,
    name: "right scene, high resolution",
    width: 640,
    sceneWidth: 1280,
    sceneX: 33,
  },
  {
    ...standard,
    name: "left scene, bottom eyes",
    mounts: ["bottom", "bottom"],
    sceneX: -33,
  },
  {
    ...standard,
    name: "nasal eyes, 5 fps",
    mounts: ["nose", "nose"],
    rates: { left: 5, right: 5, scene: 5 },
  },
  {
    ...standard,
    name: "soft focus at high resolution",
    width: 640,
    sceneWidth: 1280,
    lighting: { left: { blur: 1.3 }, right: { blur: 1.3 } },
  },
]

for (const [i, setup] of cases.entries()) {
  test(
    "one offset and one independent distance check, " + setup.name,
    async () => {
      const { cv } = await loadOpenCv()
      // Both reference objects project to the same pixel. Use different
      // fixations for all live measurements, without re-locking or refitting.
      const references: Vector3[] = [
        [0, 5.25, 350],
        [0, 22.5, 1500],
      ]
      if (i % 2) references.reverse()
      const live: Vector3[] = [
        [10, -5, 250],
        [-18, 18, 400],
        [45, 18, 600],
        [-95, -60, 1000],
        [100, -75, 2000],
        [-180, 120, 3000],
        [400, -225, 5000],
      ]
      if (setup.lighting.left) live.push([-54, 12, 300], [150, -45, 750])
      const { hardware, holds } = await capture(cv, setup, [
        ...references,
        ...live,
      ])
      const lens = sceneLens(setup.sceneWidth)
      const anchors = holds.slice(0, 2).map(({ target, frames }) => ({
        pixel: pixel(setup.sceneWidth, target),
        depthMm: target[2],
        frames,
      }))
      expect(anchors[0].pixel).toEqual(anchors[1].pixel)
      let seq = 0
      const mobile = anchors.map((h) => ({
        ...h,
        frames: mobileFrames(hardware, h.frames, true).map((frame) => ({
          ...frame,
          seq: ++seq,
        })),
      }))
      const wearer = fitWearer(
        hardware,
        await calibrationRequest("web", anchors)
      )
      const desktop = fitWearer(
        hardware,
        await calibrationRequest("desktop", anchors)
      )
      const native = fitWearer(
        hardware,
        await calibrationRequest("mobile", mobile)
      )
      expect(desktop).toEqual(wearer)
      expect(native.corrections).toEqual(wearer.corrections)
      // Re-check a saved profile at two unseen distances, without allowing
      // the verification API to change the model used by the live stream.
      const saved = structuredClone(wearer)
      const [near, far, distant] = [holds[2], holds[7], holds[8]].map(
        ({ target, frames }) => ({
          frames,
          pixel: pixel(setup.sceneWidth, target),
          depthMm: target[2],
        })
      )
      const verifyAtFiveMetres = () =>
        verifyWearer(hardware, wearer, [near, distant])
      // At low disparity a correct bearing can still have >10% depth RMS.
      // The independent check must catch it and the live UI must omit Z.
      if (setup === standard || setup.rates.scene === 5) {
        expect(verifyAtFiveMetres).toThrow("Target 2. Unstable depth")
        for (const frame of distant.frames) {
          expect(projectScene(hardware, wearer, frame).depthMm).toBeNull()
        }
      } else {
        expect(verifyAtFiveMetres().depthRelativeWorst!).toBeLessThan(0.1)
      }
      const verified = verifyWearer(hardware, wearer, [near, far])
      expect(verified.worstDegrees).toBeLessThan(0.5)
      expect(verified.depthRelativeWorst!).toBeLessThan(0.2)
      expect(wearer).toEqual(saved)
      const errors: number[] = []
      const depths: number[] = []
      for (const { target, frames } of holds.slice(2)) {
        const adapted = mobileFrames(hardware, frames, false)
        expect(adapted.length).toEqual(frames.length)
        for (const [index, frame] of frames.entries()) {
          const result = projectScene(
            hardware,
            wearer,
            frame,
            verified.checkVergenceDegrees
          )
          const phone = projectScene(
            hardware,
            native,
            adapted[index],
            verified.checkVergenceDegrees
          )
          expect(phone.pixel).toEqual(result.pixel)
          expect(phone.depthMm).toEqual(result.depthMm)
          expect(result.pixel).not.toBeNull()
          const [x, y] = result.pixel!
          errors.push(
            angle([(x - lens.cx) / lens.fx, (y - lens.cy) / lens.fy, 1], target)
          )
          if (result.depthMm !== null)
            depths.push(Math.abs(result.depthMm / target[2] - 1))
        }
      }
      const mean = errors.reduce((a, b) => a + b, 0) / errors.length
      console.info(setup.name, {
        n: errors.length,
        mean,
        worst: Math.max(...errors),
        depths: depths.length,
        worstDepth: Math.max(...depths),
      })
      expect(mean).toBeLessThan(0.1)
      expect(Math.max(...errors)).toBeLessThan(0.5)
      expect(depths.length).toBeGreaterThanOrEqual(0.8 * errors.length)
      expect(Math.max(...depths)).toBeLessThan(0.2)
    },
    90000
  )
}
