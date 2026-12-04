import { expect, test } from "bun:test"
import {
  CALIBRATION_TARGETS,
  fitRemoteCalibration,
  predictRemoteGaze,
  projectRemoteMapping,
  trainRemoteMapping,
} from "../../apps/web/src/features/remote-eye-tracking/calibration"
import type {
  CalibrationSample,
  Point,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"

function sample(
  target: Point,
  targetId: number,
  frame: number
): CalibrationSample {
  return {
    target,
    targetId,
    observation: {
      timestamp: targetId * 10000 + frame * 100,
      width: 640,
      height: 480,
      feature: [...target],
      quality: 0.9,
      reason: null,
      eyes: [],
      faceBox: null,
      basePoint: null,
      pose: {
        kind: "face",
        yaw: 0,
        pitch: 0,
        roll: 0,
        x: 0.5,
        y: 0.5,
        scale: 0.2,
      },
      method: "Synthetic measured ocular features",
      processingMs: 1,
    },
  }
}

function contaminatedSamples(): CalibrationSample[] {
  return CALIBRATION_TARGETS.flatMap((target, targetId) =>
    Array.from({ length: 18 }, (_, frame) => {
      const reading = sample(target, targetId, frame)
      const noise = 0.001 * Math.sin(frame * 2.7 + targetId)
      reading.observation.feature = [target[0] + noise, target[1] - noise]
      if (frame < 2) {
        reading.observation.feature[0] += targetId % 2 === 0 ? 1.2 : -1.2
        reading.observation.feature[1] += targetId % 3 === 0 ? -1 : 1
        reading.observation.quality = 0.46
      }
      return reading
    })
  )
}

test.each(["webcam", "mobile", "ir"] as const)(
  "%s fitting resists contaminated frames without shrinking clean edge response",
  (mode) => {
    const samples = contaminatedSamples()
    const before = JSON.stringify(samples)
    const model = fitRemoteCalibration(mode, samples)
    expect(model).not.toBeNull()
    expect(model!.sampleCount).toBe(samples.length)
    for (const target of [
      [0.02, 0.98],
      [0.98, 0.02],
      [0.5, 0.5],
    ] as Point[]) {
      const predicted = predictRemoteGaze(
        model!,
        sample(target, 0, 20).observation
      )!
      expect(
        Math.hypot(predicted[0] - target[0], predicted[1] - target[1])
      ).toBeLessThan(0.025)
    }
    // Held-out diagnostics include the corrupted frames: fitting must not claim
    // that removing their influence also removed their actual measurement error.
    expect(model!.crossValidationError).toBeGreaterThan(0.2)
    expect(JSON.stringify(samples)).toBe(before)
  }
)

test("repeating a complete target hold cannot dominate robust fitting", () => {
  const samples = contaminatedSamples()
  const repeated = samples.flatMap((reading) =>
    Array.from({ length: reading.targetId === 1 ? 8 : 1 }, () =>
      structuredClone(reading)
    )
  )
  const original = trainRemoteMapping(samples, 0.001)!
  const longer = trainRemoteMapping(repeated, 0.001)!
  for (const target of CALIBRATION_TARGETS) {
    const first = projectRemoteMapping(original, target)
    const second = projectRemoteMapping(longer, target)
    expect(second[0]).toBeCloseTo(first[0], 7)
    expect(second[1]).toBeCloseTo(first[1], 7)
  }
})

test("outlier resistance does not require a detector to correctly lower its quality score", () => {
  const samples = contaminatedSamples()
  for (const reading of samples) {
    reading.observation.quality = 0.9
  }
  const model = trainRemoteMapping(samples, 0.001)!
  for (const target of CALIBRATION_TARGETS) {
    const point = projectRemoteMapping(model, target)
    expect(Math.hypot(point[0] - target[0], point[1] - target[1])).toBeLessThan(
      0.025
    )
  }
})

test("malformed inputs fail safely without mutating readings or solving an invalid system", () => {
  expect(trainRemoteMapping([], 0.001)).toBeNull()
  for (const invalid of [NaN, Infinity, 0, -1]) {
    expect(trainRemoteMapping(contaminatedSamples(), invalid)).toBeNull()
  }
  const malformed = contaminatedSamples()
  malformed[0]!.observation.feature = [NaN, 0.5]
  expect(trainRemoteMapping(malformed, 0.001)).toBeNull()
  malformed[0]!.observation.feature = [0.5]
  expect(trainRemoteMapping(malformed, 0.001)).toBeNull()
})

test("legitimate paired head and ocular changes remain learnable", () => {
  const samples = CALIBRATION_TARGETS.flatMap((target, targetId) =>
    Array.from({ length: 24 }, (_, frame) => {
      const reading = sample(target, targetId, frame)
      const head = 0.2 * Math.sin(frame * 0.6 + targetId)
      reading.observation.feature = [
        target[0] - head,
        target[1] + 0.4 * head,
        head,
      ]
      return reading
    })
  )
  const model = trainRemoteMapping(samples, 0.001)!
  for (const head of [-0.15, 0, 0.15]) {
    const point = projectRemoteMapping(model, [
      0.91 - head,
      0.07 + 0.4 * head,
      head,
    ])
    expect(point[0]).toBeCloseTo(0.91, 3)
    expect(point[1]).toBeCloseTo(0.07, 3)
  }
})
