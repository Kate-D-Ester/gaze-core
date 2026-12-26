import { expect, test } from "bun:test"
import { eyeExposureGain } from "../../../apps/web/src/features/eye-tracking/eye-exposure"
import { loadOpenCv } from "../../../apps/web/src/features/eye-tracking/opencv"
import { cases, combined, grayscale } from "./cases"
import { simulate } from "./run"

test("automatic gain ignores sparse glints, flat shadows and bright crops", () => {
  const gray = new Uint8Array(1024).fill(16)
  gray[10] = 255
  expect(eyeExposureGain(gray)).toBe(1)
  gray.fill(24, 512)
  expect(eyeExposureGain(gray)).toBe(1)
  gray.fill(34, 512)
  expect(eyeExposureGain(gray)).toBe(4)
  gray.fill(72, 512)
  expect(eyeExposureGain(gray)).toBe(2)
  gray.fill(196, 512)
  expect(eyeExposureGain(gray)).toBe(1)
})
for (const setup of [
  grayscale,
  ...cases.filter(({ name }) => name === "Dim" || name === "Mixed mounts"),
]) {
  test(
    setup.name +
      " pixels produce held-out scene points and clear on signal loss",
    async () => {
      const { cv } = await loadOpenCv()
      const result = simulate(cv, setup)
      expect(result.reason).toBeUndefined()
      expect(result.shown).toBe(30)
      expect(result.pupils).toBe(60)
      expect(result.pupilPx).toBeLessThan(1)
      expect(result.degrees).toBeLessThanOrEqual(0.5)
      expect(result.max).toBeLessThanOrEqual(0.5)
      expect(result.unsafe).toBe(0)
      expect(result.recovered).toBeGreaterThanOrEqual(4)
    },
    90000
  )
}
test("undersampled eye sensors and noise alone cannot validate an eye model", async () => {
  const { cv } = await loadOpenCv()
  for (const setup of [
    { ...grayscale, width: 160 },
    { ...grayscale, light: { exposure: 0, noise: 5 } },
  ]) {
    const result = simulate(cv, setup)
    expect(result.reason).toBeTruthy()
    expect(result.shown).toBeUndefined()
  }
}, 90000)

test("a 240 px eye at 8 FPS must recover and track the unseen points", async () => {
  const { cv } = await loadOpenCv()
  const result = simulate(cv, { ...grayscale, width: 240, fps: 8 })
  expect(result.reason).toBeUndefined()
  expect(result.shown).toBeGreaterThanOrEqual(29)
  expect(result.max).toBeLessThan(0.1)
  expect(result.unsafe).toBe(0)
  expect(result.recovered).toBeGreaterThanOrEqual(4)
}, 90000)

for (const setup of [combined, { ...combined, name: "Noisy hold", seed: 2 }]) {
  test(
    setup.name + " cannot produce a gaze point without a steady hold",
    async () => {
      const { cv } = await loadOpenCv()
      const result = simulate(cv, setup)
      expect(result.reason).toMatch(/^Insufficient synchronized frames/)
      expect(result.shown).toBeUndefined()
    },
    90000
  )
}
