import { expect, test } from "bun:test"
import { gradePupilSample, summarizePupilSamples } from "../src/vision/tracker-benchmark"

test("grades pupil locations against labeled visible and absent samples", () => {
  expect(gradePupilSample({ visible: true, x: 50, y: 60, tolerancePx: 5 }, { x: 53, y: 64 })).toBe("correct")
  expect(gradePupilSample({ visible: true, x: 50, y: 60, tolerancePx: 5 }, { x: 56, y: 60 })).toBe("incorrect")
  expect(gradePupilSample({ visible: true, x: 50, y: 60, tolerancePx: 5 }, null)).toBe("missed")
  expect(gradePupilSample({ visible: false }, { x: 12, y: 30 })).toBe("false-positive")
  expect(gradePupilSample({ visible: false }, null)).toBe("correct-absence")
})

test("summarizes all categories without treating missed pupils as correct", () => {
  expect(summarizePupilSamples(["correct", "correct", "incorrect", "missed", "false-positive", "correct-absence"])).toEqual({
    correct: 2, incorrect: 1, missed: 1, falsePositive: 1, correctAbsence: 1, labeled: 6,
  })
})
