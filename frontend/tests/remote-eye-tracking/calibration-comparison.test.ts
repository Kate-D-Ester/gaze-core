import { expect, test } from "bun:test"
import * as calibration from "../../apps/web/src/features/remote-eye-tracking/calibration-comparison"
import {
  CALIBRATION_TARGETS,
  VALIDATION_TARGETS,
  fitPersonalizedCalibration,
  predictRemoteGaze,
} from "../../apps/web/src/features/remote-eye-tracking/calibration"
import type {
  CalibrationSample,
  Point,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"

test("candidate selection protects every target and fixation stability", () => {
  expect(typeof calibration.improvesCalibration).toBe("function")
  const baseline = {
    rms: 0.1,
    targets: [
      { key: "corner", rms: 0.1, jitter: 0.02 },
      { key: "center", rms: 0.1, jitter: 0.02 },
    ],
  }
  const better = {
    rms: 0.06,
    targets: baseline.targets.map((target) => ({
      ...target,
      rms: 0.06,
      jitter: 0.015,
    })),
  }
  expect(calibration.improvesCalibration(better, baseline)).toBe(true)
  expect(
    calibration.improvesCalibration(
      {
        ...better,
        targets: [{ ...better.targets[0]!, rms: 0.2 }, better.targets[1]!],
      },
      baseline
    )
  ).toBe(false)
  expect(
    calibration.improvesCalibration(
      {
        ...better,
        targets: [{ ...better.targets[0]!, jitter: 0.06 }, better.targets[1]!],
      },
      baseline
    )
  ).toBe(false)
  expect(
    calibration.improvesCalibration(
      { ...better, targets: better.targets.slice(1) },
      baseline
    )
  ).toBe(false)
})

const viewport = { width: 1360, height: 529 }

function holds(
  targets: Point[],
  firstTimestamp: number,
  poseShift: Point,
  eyeBias: (targetId: number) => number = () => 0
): CalibrationSample[] {
  return targets.flatMap((target, targetId) =>
    Array.from({ length: 18 }, (_, index) => {
      const [shiftX, shiftY] = poseShift
      const cameraX =
        ((target[0] - 0.5) * 0.8 + 6 * shiftX + eyeBias(targetId)) / 5
      const cameraY = ((target[1] - 0.5) * 0.8 + 6 * shiftY) / 5
      const camera = [cameraX, cameraY, cameraX, cameraY]
      return {
        target,
        targetId,
        observation: {
          source: "camera",
          timestamp: firstTimestamp + (targetId * 18 + index) * 100,
          width: 1600,
          height: 1080,
          featureVersion: "ir-camera-axes-v2",
          feature: [
            ...camera,
            ...camera,
            0,
            0,
            0,
            shiftX,
            shiftY,
            Math.log(0.2),
          ],
          cameraOcularOffsets: camera,
          quality: 0.9,
          reason: null,
          eyes: [],
          faceBox: null,
          basePoint: null,
          method: "Synthetic posture shift",
          processingMs: 0,
          pose: {
            kind: "face",
            yaw: 0,
            pitch: 0,
            roll: 0,
            x: 0.5 + shiftX,
            y: 0.5 + shiftY,
            scale: 0.2,
          },
        },
      }
    })
  )
}

function fixture() {
  const spatial = holds(CALIBRATION_TARGETS, 100, [0, 0])
  const baseline = fitPersonalizedCalibration(
    "ir",
    spatial,
    "binocular-perspective"
  )!
  const refinement = holds(VALIDATION_TARGETS, 20_000, [0.085, -0.05])
  return { baseline, spatial, refinement }
}

test("a post-head refinement improves prediction on whole held-out holds", () => {
  const { baseline, spatial, refinement } = fixture()
  const result = calibration.fitIrPostureRefinement(
    baseline,
    spatial,
    refinement,
    viewport
  )
  expect(result.accepted).toBe(true)
  expect(result.model).not.toBe(baseline)
  expect(result.samples).toHaveLength(252)
  expect(result.candidateScore!.rms).toBeLessThan(
    result.baselineScore!.rms * 0.8
  )
  expect(result.candidateScore?.targets).toHaveLength(5)
  const doubled = calibration.fitIrPostureRefinement(
    baseline,
    spatial,
    refinement,
    { width: viewport.width * 2, height: viewport.height * 2 }
  )
  expect(doubled.accepted).toBe(result.accepted)
  expect(doubled.candidateScore!.rms).toBeCloseTo(
    result.candidateScore!.rms,
    12
  )
  expect(doubled.baselineScore!.rms).toBeCloseTo(result.baselineScore!.rms, 12)
})

test("refinement keeps the newest bounded history for a repeated target", () => {
  const { baseline, spatial, refinement } = fixture()
  const previousCenter = holds([[0.5, 0.5]], 17_000, [0, 0])
  const newCenter = refinement.filter(
    ({ target }) => target.join(",") === "0.5,0.5"
  )
  const result = calibration.fitIrPostureRefinement(
    baseline,
    [...spatial, ...previousCenter],
    refinement,
    viewport
  )
  expect(result.accepted).toBe(true)
  expect(
    result.samples.filter(({ target }) => target.join(",") === "0.5,0.5")
  ).toEqual([...previousCenter, ...newCenter])
  const times = result.samples.map(({ observation }) => observation.timestamp)
  expect(times).toEqual([...times].sort((a, b) => a - b))
  expect(result.samples).toHaveLength(252)
})

test("post-head scoring excludes every sample in the held-out target group", () => {
  const { baseline, spatial } = fixture()
  const refinement = holds(VALIDATION_TARGETS, 20_000, [0.085, -0.05], (id) =>
    id === 1 ? -0.09 : 0
  )
  const fit = calibration.fitIrPostureRefinement(
    baseline,
    spatial,
    refinement,
    viewport
  )
  const held = refinement.filter((sample) => sample.targetId === 1)
  const remaining = refinement.filter((sample) => sample.targetId !== 1)
  const omitted = fitPersonalizedCalibration(
    "ir",
    [...spatial, ...remaining],
    "binocular-perspective"
  )!
  const all = fitPersonalizedCalibration(
    "ir",
    [...spatial, ...refinement],
    "binocular-perspective"
  )!
  const error = (model: typeof baseline) =>
    Math.sqrt(
      held.reduce((sum, { observation, target }) => {
        const point = predictRemoteGaze(model, observation)!
        return (
          sum +
          ((point[0] - target[0]) * viewport.width) ** 2 +
          ((point[1] - target[1]) * viewport.height) ** 2
        )
      }, 0) / held.length
    ) / Math.hypot(viewport.width, viewport.height)
  const score = fit.candidateScore?.targets.find(
    (row) => row.key === held[0]!.target.join(",")
  )
  expect(score?.rms).toBeCloseTo(error(omitted), 12)
  expect(Math.abs(score!.rms - error(all))).toBeGreaterThan(0.005)
})

test("a missing or incompatible hold retains the previous model and original samples", () => {
  const { baseline, spatial, refinement } = fixture()
  for (const bad of [
    refinement.slice(1),
    [refinement[0]!, ...refinement.slice(0, -1)],
    refinement.map((sample, i) =>
      i === 0
        ? {
            ...sample,
            observation: { ...sample.observation, width: 1280 },
          }
        : sample
    ),
  ]) {
    const result = calibration.fitIrPostureRefinement(
      baseline,
      spatial,
      bad,
      viewport
    )
    expect(result.accepted).toBe(false)
    expect(result.samples).toBe(spatial)
    expect(result.model).toBe(baseline)
  }
})

test("redundant stationary holds do not replace an already accurate spatial map", () => {
  const { baseline, spatial } = fixture()
  // Exact camera-plane spatial map for the stationary fixture.
  const stationary = {
    ...baseline,
    featureMean: Array<number>(10).fill(0),
    featureScale: Array<number>(10).fill(1),
    coefficients: [
      [0.5, 1.25, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0.5, 0, 1.25, 0, 0, 0, 0, 0, 0, 0, 0],
    ] as [number[], number[]],
  }
  const result = calibration.fitIrPostureRefinement(
    stationary,
    spatial,
    holds(VALIDATION_TARGETS, 20_000, [0, 0]),
    viewport
  )
  expect(result.accepted).toBe(false)
  expect(result.model).toBe(stationary)
  expect(result.samples).toBe(spatial)
})
