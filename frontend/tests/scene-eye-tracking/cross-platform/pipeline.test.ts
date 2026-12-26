import { angle } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import { frameSchema } from "../../../../backend/src/scene/input"
import { calibrationRequest } from "./transport"
import { mobileFrames } from "./mobile"
import {
  fitWearer,
  projectScene,
  type Hardware,
} from "../../../../backend/src/scene/solve"
import { expect, test } from "bun:test"
import { loadOpenCv } from "../../../apps/web/src/features/eye-tracking/opencv"
import { detectRigBoard } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision"
import {
  capture,
  scenarios,
  cardPixels,
  targets,
  sensor,
  pixel,
  sceneLens,
} from "./fixtures"

for (const setup of scenarios) {
  test(
    setup.name,
    async () => {
      const { cv } = await loadOpenCv()
      const { holds, sensors, sides } = await capture(cv, setup)
      const errors: number[] = []
      let expected = 0
      let worstCard = 0
      for (const { frames, target, measured } of holds) {
        worstCard = Math.max(
          worstCard,
          Math.hypot(...target.map((x, i) => x - measured[i]))
        )
        for (const side of sides) {
          const { cam } = sensors[side]!
          const axis = cam.eye
            .clone()
            .set(...target)
            .sub(cam.eye)
            .normalize()
          const truth = [
            axis.dot(cam.right),
            axis.dot(cam.down),
            axis.dot(cam.forward),
          ]
          for (const frame of frames) {
            if (
              setup.drop &&
              holds.at(-1)!.frames === frames &&
              frame[side]?.time !== frame.scene.time
            ) {
              continue
            }
            expected++
            const eye = frame[side]
            if (!eye || eye.time !== frame.scene.time) {
              continue
            }
            expect(Math.hypot(...eye.direction)).toBeCloseTo(1, 5)
            const chord = Math.hypot(
              ...truth.map((x, i) => x - eye.direction[i])
            )
            errors.push((360 / Math.PI) * Math.asin(chord / 2))
          }
        }
      }
      const worst = Math.max(...errors)
      console.info(setup.name, {
        rays: errors.length,
        expected,
        rawDegrees: worst,
        cardMm: worstCard,
      })
      expect(worstCard).toBeLessThan(6)
      expect(errors.length / expected).toBeGreaterThanOrEqual(0.95)
      expect(worst).toBeLessThan(5)
      const hardware: Hardware = {
        mode: setup.mode,
        lenses: { scene: sceneLens(setup.sceneWidth) },
        poses: {},
        rmsPx: 0,
      }
      for (const side of sides) {
        const { cam } = sensors[side]!
        hardware.lenses[side] = cam.optics
        hardware.poses[side] = cam.pose
      }
      const live = holds.pop()!
      const training = holds.map(({ measured, frames }) => ({
        frames,
        pixel: pixel(setup.sceneWidth, measured),
        depthMm: setup.mode === "both" ? measured[2] : undefined,
      }))
      const web = await calibrationRequest("web", training)
      const desktop = await calibrationRequest("desktop", training)
      expect(desktop).toEqual(web)
      let seq = 0
      const observations = training.map((hold) => ({
        ...hold,
        frames: mobileFrames(hardware, hold.frames, true).map((frame) => ({
          ...frame,
          seq: ++seq,
        })),
      }))
      const mobile = await calibrationRequest("mobile", observations)
      if (setup.rejection) {
        const dim = setup.rejection === "accuracy"
        const reason = dim ? /Missed 0.5°/ : /Unstable depth/
        expect(() => fitWearer(hardware, web)).toThrow(reason)
        expect(() => fitWearer(hardware, mobile)).toThrow(reason)
        if (dim) {
          console.info("stereo rejected on accuracy")
          return
        }
        console.info("stereo rejected on depth, retesting direction only")
        for (const hold of [...web, ...mobile]) {
          delete hold.depthMm
        }
      }
      const wearer = fitWearer(hardware, web)
      const mobileWearer = fitWearer(hardware, mobile)
      expect(mobileWearer.worstDegrees).toBeCloseTo(wearer.worstDegrees, 6)
      const adapted = mobileFrames(hardware, live.frames, false)
      expect(adapted.length).toBe(setup.drop ? 4 : live.frames.length)
      if (setup.drop) {
        expect(adapted.at(-1)!.scene.time).toBeGreaterThan(
          live.frames[25].scene.time
        )
      }
      for (const f of adapted) {
        expect(projectScene(hardware, mobileWearer, f).pixel).not.toBeNull()
      }
      const first = live.frames[0]
      const stale = projectScene(hardware, wearer, {
        ...first,
        now: first.now + 500,
      })
      expect(stale.pixel).toBeNull()
      expect(stale.reason).toContain("synchronized")
      const missing = projectScene(hardware, wearer, {
        ...first,
        [sides[0]]: undefined,
      })
      expect(missing.pixel).toBeNull()
      expect(missing.reason).toContain("Restore")
      expect(
        frameSchema.safeParse({ ...first, jpeg: "unwanted" }).success
      ).toBe(false)
      const reference = pixel(setup.sceneWidth, live.target)
      const misses: number[] = []
      const angles: number[] = []
      const { cx, cy, fx, fy } = hardware.lenses.scene
      for (const frame of live.frames) {
        if (sides.some((side) => frame.scene.time - frame[side]!.time > 100)) {
          expect(projectScene(hardware, wearer, frame).pixel).toBeNull()
          continue
        }
        const point = projectScene(hardware, wearer, frame)
        if (wearer.depth) {
          expect(
            Math.abs(point.depthMm! - live.target[2]) / live.target[2]
          ).toBeLessThan(0.2)
        } else {
          expect(point.depthMm).toBeNull()
        }
        if (point.pixel) {
          angles.push(
            angle(
              [(point.pixel[0] - cx) / fx, (point.pixel[1] - cy) / fy, 1],
              live.target
            )
          )
          misses.push(
            Math.hypot(
              reference[0] - point.pixel[0],
              reference[1] - point.pixel[1]
            )
          )
        }
      }
      console.info({
        validationDegrees: wearer.worstDegrees,
        live: misses.length,
        total: live.frames.length,
        mobile: adapted.length,
        worstLiveDegrees: Math.max(...angles),
        worstPx: Math.max(...misses),
      })
      expect(Math.max(...angles)).toBeLessThanOrEqual(0.5)
      expect(misses.length).toBe(setup.drop ? 10 : live.frames.length)
      expect(Math.max(...misses)).toBeLessThan(
        sceneLens(setup.sceneWidth).fx * Math.tan(Math.PI / 360)
      )
    },
    90000
  )
}

test("blank scene and noise-only eye cannot calibrate", async () => {
  const { cv } = await loadOpenCv()
  const { image, board } = await cardPixels(cv, 320, targets[0], {
    exposure: 0,
  })
  await expect(detectRigBoard(image, board)).rejects.toThrow()
  expect(() =>
    sensor(
      cv,
      { ...scenarios[0], lighting: { left: { exposure: 0, noise: 4 } } },
      "left"
    )
  ).toThrow("failed sweep")
}, 30000)
