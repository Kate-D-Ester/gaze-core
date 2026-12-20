import { expect, test } from "bun:test"
import { webcamGeometryPoint } from "../../apps/web/src/features/remote-eye-tracking/face-perspective"
import * as adaptiveFlow from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration"
import { REMOTE_HEAD_TARGETS } from "../../apps/web/src/features/remote-eye-tracking/head-motion-calibration"
import { fitBasePointCalibration } from "../../apps/web/src/features/remote-eye-tracking/base-point-calibration"
import {
  adaptiveCalibrationTargets,
  createAdaptiveCalibration,
  createHeadCalibration,
  finishAdaptiveCapture,
} from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration"
import {
  CALIBRATION_TARGETS,
  poseSupported,
  predictRemoteGaze,
  WebcamPrediction,
} from "../../apps/web/src/features/remote-eye-tracking/calibration"
import type {
  CalibrationSample,
  Point,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import { isRemoteCalibration } from "../../apps/web/src/features/remote-eye-tracking/calibration-profile-adapter"
import {
  readCalibrationProfiles,
  saveCalibrationProfile,
} from "../../apps/web/src/features/tracking-calibration/calibration-profiles"
import type { CalibrationProfile } from "../../apps/web/src/features/tracking-calibration/calibration-profiles.types"

const personal: Point[] = [
  [0.5, 0.5],
  [0.04, 0.04],
  [0.5, 0.04],
  [0.96, 0.04],
  [0.96, 0.5],
  [0.96, 0.96],
  [0.5, 0.96],
  [0.04, 0.96],
  [0.04, 0.5],
]
const viewport = { width: 1200, height: 800 }

test("five webcam dots complete an accurate affine setup without a head pass", () => {
  let state = createAdaptiveCalibration("webcam", false, false, true)
  const targets = adaptiveCalibrationTargets(state)
  expect(targets).toHaveLength(5)
  state = finishAdaptiveCapture(state, capture(targets), viewport)
  expect(state.result?.model).toMatchObject({
    inputKind: "base-point",
    spatialBasis: "affine",
    targetCount: 5,
  })
  expect(state.result?.accuracyVerified).toBe(false)
  expect(isRemoteCalibration(state.result!.model)).toBe(true)
})

test("a failed webcam fit reports persistent clipping from the captured face boxes", () => {
  const setup = createAdaptiveCalibration("webcam", false, false, true)
  const samples = capture(setup.setupTargets)
  const box = { x: 100, y: 100, width: 250, height: 400 }
  for (const { observation } of samples) observation.faceBox = box
  expect(finishAdaptiveCapture(setup, samples, viewport).phase).toBe("complete")

  for (const { observation } of samples) observation.basePoint = [0.5, 0.5]
  const failed = finishAdaptiveCapture(setup, samples, viewport)
  expect(failed.failure?.fitIssue).toBe("insufficient-response")
  expect(failed.failure?.faceClipped).toBe(true)
  expect(failed.result).toBeNull()

  for (const { observation } of samples.slice(1)) observation.faceBox = null
  expect(
    finishAdaptiveCapture(setup, samples, viewport).failure?.faceClipped
  ).not.toBe(true)
})

function geometricSample(target: Point, yaw: number, index: number) {
  const reading = capture([target])[index]!
  const observation = reading.observation
  observation.pose = {
    kind: "face",
    yaw,
    pitch: 0,
    roll: 0,
    x: 0.5,
    y: 0.5,
    scale: 0.12,
  }
  const direction: [number, number, number] = [Math.sin(yaw), 0, Math.cos(yaw)]
  const ocular: Point = [
    ((target[0] - 0.5) * 0.12) / Math.cos(yaw) ** 2 - 0.16 * Math.tan(yaw),
    ((target[1] - 0.5) * 0.12) / Math.cos(yaw) ** 2,
  ]
  const view = {
    source: "iris-landmarks" as const,
    origin: [0, 0] as Point,
    center: [0, 0] as Point,
    eyeWidth: 50,
    camera: ocular,
    local: ocular,
  }
  observation.vectors = {
    coordinateSpace: "camera-image-x-right-y-down-z-toward-camera",
    face: { origin: [0, 0], direction },
    leftEye: { ...view, side: "left" },
    rightEye: { ...view, side: "right" },
  }
  observation.basePoint = [target[0] + yaw * 0.85, target[1]]
  return reading
}

test("phone projection preserves camera bearing across rotated frame dimensions", () => {
  const sample = geometricSample([0.8, 0.2], 0.15, 0).observation
  const project = (width: number, height: number) =>
    webcamGeometryPoint(
      {
        ...sample,
        width,
        height,
        pose: { ...sample.pose!, x: 0.5 + 72 / width, y: 0.5 - 48 / height },
      },
      "mobile"
    )!
  const portrait = project(720, 1280)
  const landscape = project(1280, 720)
  expect(portrait[0]).toBeCloseTo(landscape[0], 8)
  expect(portrait[1]).toBeCloseTo(landscape[1], 8)
})

test.each(["webcam", "mobile"] as const)(
  "%s uses the calibrated eye that is still visible during a turn",
  (mode) => {
    const setup = createAdaptiveCalibration(mode, false, false, true)
    const samples = setup.setupTargets.flatMap((target) =>
      Array.from({ length: 18 }, (_, i) => geometricSample(target, 0, i))
    )
    const model = finishAdaptiveCapture(setup, samples, viewport).result!.model
    const saved = JSON.parse(JSON.stringify(model))
    expect(isRemoteCalibration(saved)).toBe(true)
    for (const side of ["leftEye", "rightEye"] as const) {
      const opposite = side === "leftEye" ? "rightEye" : "leftEye"
      for (const target of [
        [0.5, 0.5],
        [0.18, 0.76],
      ] as Point[]) {
        const o = geometricSample(target, 0.35, 0).observation
        o.vectors![opposite] = null
        o.feature = null
        o.basePoint = null
        o.singleRgbEye = side
        const point = predictRemoteGaze(saved, o)!
        expect(point[0]).toBeCloseTo(target[0], 5)
        expect(point[1]).toBeCloseTo(target[1], 5)
        expect(predictRemoteGaze(saved, { ...o, reason: "blink" })).toBeNull()
        expect(
          predictRemoteGaze({ ...saved, webcamSingleEye: undefined }, o)
        ).toBeNull()
      }
    }
    expect(
      isRemoteCalibration({
        ...saved,
        webcamSingleEye: { leftEye: { axis: "horizontal" } },
      })
    ).toBe(false)
  }
)

test("a change in viewing distance projects the angular readout back to the same screen point", () => {
  const state = createAdaptiveCalibration("webcam", false, false, true)
  const samples = capture(state.setupTargets)
  for (const { observation, target } of samples) {
    observation.webcamDirection = [0.5 - target[0], target[1] - 0.5]
  }
  const model = finishAdaptiveCapture(state, samples, viewport).result!.model
  const target: Point = [0.75, 0.78]
  const adjusted = capture([target])[0]!.observation
  // 20% closer requires a wider angle to keep looking at the same dot.
  adjusted.pose!.scale *= 1.2
  adjusted.webcamDirection = [-0.25 * 1.2, 0.28 * 1.2]
  const moved = predictRemoteGaze(model, adjusted)!
  expect(Math.abs(moved[0] - target[0])).toBeLessThan(0.02)
  expect(Math.abs(moved[1] - target[1])).toBeLessThan(0.02)
})

test("a short single-eye handoff corrects the change of estimator while still tracking a real glance", () => {
  const setup = createAdaptiveCalibration("webcam", false, false, true)
  const samples = setup.setupTargets.flatMap((target) =>
    Array.from({ length: 18 }, (_, i) => geometricSample(target, 0, i))
  )
  const model = finishAdaptiveCapture(setup, samples, viewport).result!.model
  const mapping = model.webcamSingleEye!.rightEye!
  mapping.coefficients[0]![0]! += 0.1
  const tracker = new WebcamPrediction(model)
  const binocular = {
    ...geometricSample([0.5, 0.5], 0, 0).observation,
    timestamp: 1000,
  }
  expect(tracker.predict(binocular)![0]).toBeCloseTo(0.5)
  const one = (x: number, timestamp: number) => {
    const obs = geometricSample([x, 0.5], 0, 0).observation
    return {
      ...obs,
      timestamp,
      singleRgbEye: "rightEye" as const,
      vectors: { ...obs.vectors!, leftEye: null },
    }
  }
  expect(predictRemoteGaze(model, one(0.5, 1034))![0]).toBeCloseTo(0.6)
  expect(tracker.predict(one(0.5, 1034))![0]).toBeCloseTo(0.5)
  expect(tracker.predict(one(0.68, 1068))![0]).toBeGreaterThan(0.66)
  expect(tracker.predict(one(0.68, 2000))![0]).toBeCloseTo(0.78)
})

test.each(["webcam", "mobile"] as const)(
  "%s uses five stationary dots for geometric compensation without motion labels",
  (mode) => {
    const state = createAdaptiveCalibration(mode, false, false, true)
    expect(state.setupTargets).toHaveLength(5)
    const recorded = state.setupTargets.flatMap((target) =>
      Array.from({ length: 18 }, (_, index) =>
        geometricSample(target, 0, index)
      )
    )
    const result = finishAdaptiveCapture(state, recorded, viewport).result!
    expect(result.model.webcamGeometry).toBeDefined()
    expect(isRemoteCalibration(result.model)).toBe(true)
    expect(result.headSamples).toEqual([])
    const model = result.model
    const look = (point: Point, yaw: number) =>
      predictRemoteGaze(model, geometricSample(point, yaw, 0).observation)!
    expect(look([0.53, 0.61], 0)[0]).toBeCloseTo(0.53, 6)
    expect(look([0.53, 0.61], 0.2)[0] - 0.53).toBeLessThan(0.11)
    expect(look([0.8, 0.61], 0.2)[0] - look([0.25, 0.61], 0.2)[0]).toBeCloseTo(
      0.55,
      3
    )
    const moved = geometricSample([0.53, 0.61], 0.2, 0).observation
    expect(poseSupported(model, moved.pose)).toBe(true)
    expect(poseSupported(model, moved.pose, "validation")).toBe(false)
    expect(predictRemoteGaze(model, { ...moved, vectors: undefined })).toEqual(
      predictRemoteGaze({ ...model, webcamGeometry: undefined }, moved)
    )
    expect(predictRemoteGaze(model, { ...moved, reason: "blink" })).toBeNull()
    expect(
      isRemoteCalibration({
        ...model,
        webcamGeometry: { ...model.webcamGeometry, version: "unknown" },
      })
    ).toBe(false)
  }
)

function paired(target: Point, frame = 0) {
  const sample = geometricSample(target, 0, frame)
  sample.observation.webcamDirection = [target[0] - 0.5, target[1] - 0.5]
  return sample
}

test.each(["webcam", "mobile"] as const)(
  "%s balances opposing pitch errors without suppressing a vertical glance",
  (mode) => {
    const setup = createAdaptiveCalibration(mode, false, false, true)
    const samples = setup.setupTargets.flatMap((target) =>
      Array.from({ length: 18 }, (_, frame) => paired(target, frame))
    )
    const model = finishAdaptiveCapture(setup, samples, viewport).result!.model
    expect(model.webcamPitch?.[1]).toBeCloseTo(1, 5)
    const legacy = { ...model, webcamPitch: undefined }
    expect(isRemoteCalibration(legacy)).toBe(true)
    expect(isRemoteCalibration(JSON.parse(JSON.stringify(model)))).toBe(true)
    for (const gain of [-1, 0, 100, NaN]) {
      expect(isRemoteCalibration({ ...model, webcamPitch: [0, gain] })).toBe(
        false
      )
    }
    for (const sign of [-1, 1]) {
      for (const targetY of [0.35, 0.65]) {
        const reading = paired([0.5, targetY + sign * 0.2]).observation
        reading.pose!.pitch = sign * 0.15
        reading.basePoint = [0.5, targetY - sign * 0.1]
        reading.webcamDirection = [0, reading.basePoint[1] - 0.5]
        expect(predictRemoteGaze(model, reading)![1]).toBeCloseTo(targetY, 5)
        expect(
          Math.abs(predictRemoteGaze(legacy, reading)![1] - targetY)
        ).toBeGreaterThan(0.04)
        reading.pose!.roll = 0.3
        expect(predictRemoteGaze(model, reading)).toEqual(
          predictRemoteGaze(legacy, reading)
        )
        reading.pose!.roll = 0
        reading.pose!.pitch = 0
        expect(predictRemoteGaze(model, reading)).toEqual(
          predictRemoteGaze(legacy, reading)
        )
      }
    }
    const biased = paired([0.72, 0.5]).observation
    biased.basePoint = [0.5, 0.5]
    expect(predictRemoteGaze(model, biased)![0]).toBeCloseTo(0.72, 5)
    const missing = { ...biased, webcamDirection: undefined }
    biased.webcamDirection = [NaN, 0]
    expect(predictRemoteGaze(model, biased)).toEqual(
      predictRemoteGaze(model, missing)
    )
    const turned = paired([0.5, 0.5]).observation
    turned.pose!.roll = 0.4
    turned.webcamDirection = [0.3, -0.3]
    const estimate = predictRemoteGaze(model, turned)!
    expect(Math.hypot(estimate[0] - 0.5, estimate[1] - 0.5)).toBeLessThan(0.17)
    for (const { observation } of samples) {
      observation.vectors!.rightEye!.camera[1] = 0
      observation.vectors!.leftEye!.camera[1] = 0
    }
    const collapsed = finishAdaptiveCapture(setup, samples, viewport).result!
      .model
    expect(collapsed.webcamGeometry?.axis).toBe("horizontal")
    expect(collapsed.webcamPitch).toBeUndefined()
  }
)

test.each(["webcam", "mobile"] as const)(
  "%s corrects vertical overshoot while preserving the measured edges and fallback",
  (mode) => {
    const setup = createAdaptiveCalibration(mode, false, false, true)
    const training = setup.setupTargets.flatMap((target) =>
      Array.from({ length: 18 }, (_, i) => paired(target, i))
    )
    const result = finishAdaptiveCapture(setup, training, viewport).result!
    const model = result.model
    expect(model.webcamFixations).toHaveLength(5)
    expect(result.headSamples).toEqual([])
    const baseline = { ...model, webcamFixations: undefined }
    const conflicting = paired([0.04, 0.2]).observation
    conflicting.webcamDirection = [-0.46, 0.46]
    expect(predictRemoteGaze(model, conflicting)).toEqual(
      predictRemoteGaze(baseline, conflicting)
    )
    for (const target of setup.setupTargets) {
      const point = predictRemoteGaze(model, paired(target).observation)!
      expect(point[0]).toBeCloseTo(target[0], 6)
      expect(point[1]).toBeCloseTo(target[1], 6)
    }
    for (const y of [0.12, 0.88]) {
      const reading = paired([0.12, y]).observation
      expect(predictRemoteGaze(model, reading)![1]).toBeCloseTo(y, 6)
      reading.basePoint![1] += y < 0.5 ? -0.08 : 0.08
      const corrected = predictRemoteGaze(model, reading)!
      const previous = predictRemoteGaze(baseline, reading)!
      expect(Math.abs(corrected[1] - y)).toBeLessThan(Math.abs(previous[1] - y))
      expect(corrected[0]).toBeCloseTo(previous[0], 6)
      const missing = { ...reading, webcamDirection: undefined }
      expect(predictRemoteGaze(model, missing)).toEqual(
        predictRemoteGaze(baseline, missing)
      )
      const turned = { ...reading, pose: { ...reading.pose!, pitch: 0.25 } }
      expect(predictRemoteGaze(model, turned)).toEqual(
        predictRemoteGaze(baseline, turned)
      )
    }
    const midpoint = paired([0.5, 0.04]).observation
    midpoint.basePoint![1] -= 0.05
    expect(predictRemoteGaze(model, midpoint)).toEqual(
      predictRemoteGaze(baseline, midpoint)
    )
    expect(isRemoteCalibration(JSON.parse(JSON.stringify(model)))).toBe(true)
    expect(isRemoteCalibration(baseline)).toBe(true)
    const anchors = model.webcamFixations!
    // Math.hypot may round differently when another JS engine restores a model.
    function withRadiusScale(scale: number) {
      return {
        ...model,
        webcamFixations: anchors.map((a) => ({
          ...a,
          radius: a.radius * scale,
        })),
      }
    }
    expect(isRemoteCalibration(withRadiusScale(1 + Number.EPSILON))).toBe(true)
    expect(isRemoteCalibration(withRadiusScale(1.001))).toBe(false)
    expect(
      isRemoteCalibration({ ...model, webcamFixations: anchors.slice(1) })
    ).toBe(false)
    expect(
      isRemoteCalibration({
        ...model,
        webcamFixations: anchors.map((a) => ({ ...a, radius: -1 })),
      })
    ).toBe(false)
    expect(isRemoteCalibration({ ...model, webcamGeometry: undefined })).toBe(
      false
    )
  }
)

test("a weak five-dot webcam fit only retries the original setup dots", () => {
  const setup = createAdaptiveCalibration("webcam", false, false, true)
  const targets = adaptiveCalibrationTargets(setup)
  const samples = capture(targets)
  for (const sample of samples.filter((row) => row.targetId === 1)) {
    sample.observation.basePoint![0] += 0.6
  }
  const result = finishAdaptiveCapture(setup, samples, viewport)
  if (result.failure) {
    expect(
      adaptiveCalibrationTargets(result).every((target) =>
        targets.includes(target)
      )
    ).toBe(true)
  } else {
    expect(result.result?.model.targetCount).toBe(5)
  }
  expect(result.training).toEqual(samples)
})

test("five-dot webcam setup recovers when cross-axis terms exaggerate corner errors", () => {
  const setup = createAdaptiveCalibration("webcam", false, false, true)
  const samples = capture(setup.setupTargets)
  const centers: Point[] = [
    [0.48, 0.3],
    [0.08, 0.15],
    [0.83, 0.08],
    [0.19, 0.6],
    [0.74, 0.69],
  ]
  for (const s of samples) s.observation.basePoint = centers[s.targetId]!
  const result = finishAdaptiveCapture(setup, samples, viewport).result
  expect(result?.model.targetCount).toBe(5)
  expect(result!.model.coefficients[0]![2]).toBe(0)
  expect(result!.model.coefficients[1]![1]).toBe(0)
  expect(isRemoteCalibration(result!.model)).toBe(true)
  expect(result!.accuracyVerified).toBe(false)
  expect(result!.headSamples).toEqual([])
  // The median of each hold stays identical, but the individual frames disagree.
  for (const [i, s] of samples.entries()) {
    const [x, y] = centers[s.targetId]!
    s.observation.basePoint = [x + (i % 2 ? 0.3 : -0.3), y]
  }
  expect(finishAdaptiveCapture(setup, samples, viewport).result).toBeNull()
})

test("a weak corner retry keeps supported dots and finishes with the original five target IDs", () => {
  const setup = createAdaptiveCalibration("webcam", false, false, true)
  const samples = capture(setup.setupTargets)
  const centers: Point[] = [
    [0.35, 0.43],
    [0.04, 0.27],
    [0.82, 0.08],
    [0.13, 0.74],
    [0.53, 0.71],
  ]
  for (const s of samples) s.observation.basePoint = centers[s.targetId]!
  const failed = finishAdaptiveCapture(setup, samples, viewport)
  expect(failed.result).toBeNull()
  const retry = adaptiveFlow.retryAdaptiveCalibration(failed)
  expect(retry.setupTargets).toEqual([
    setup.setupTargets[1]!,
    setup.setupTargets[2]!,
    setup.setupTargets[4]!,
  ])
  const fresh = capture(retry.setupTargets, 100000)
  for (const s of fresh) {
    s.observation.basePoint = [
      0.35 + (s.target[0] - 0.5) * 0.5,
      0.43 + (s.target[1] - 0.5) * 0.65,
    ]
  }
  const done = finishAdaptiveCapture(retry, fresh, viewport)
  expect(done.result?.model.targetCount).toBe(5)
  expect(done.training).toHaveLength(90)
  for (const s of done.training)
    expect(s.target).toEqual(setup.setupTargets[s.targetId]!)
})

test("a collapsed vertical signal preserves verified horizontal gaze and leaves vertical gaze to appearance", () => {
  const state = createAdaptiveCalibration("webcam", false, false, true)
  const samples = capture(state.setupTargets)
  for (const { observation, target } of samples) {
    observation.webcamDirection = [0.5 - target[0], 0]
  }
  const result = finishAdaptiveCapture(state, samples, viewport).result!
  expect(result.model.webcamDirection?.axis).toBe("horizontal")
  expect(result.headSamples).toEqual([])
  expect(isRemoteCalibration(JSON.parse(JSON.stringify(result.model)))).toBe(
    true
  )
  const observation = {
    ...samples[0]!.observation,
    basePoint: [0.8, 0.75] as Point,
    webcamDirection: [0, 1] as Point,
  }
  const baseline = predictRemoteGaze(result.model, {
    ...observation,
    webcamDirection: undefined,
  })!
  const estimate = predictRemoteGaze(result.model, observation)!
  expect(estimate[0]).toBeLessThan(baseline[0] - 0.05)
  expect(estimate[1]).toBe(baseline[1])
  for (const { observation } of samples) observation.webcamDirection = [0, 0]
  expect(
    finishAdaptiveCapture(state, samples, viewport).result!.model
      .webcamDirection
  ).toBeUndefined()
})

test("five dots calibrate the gaze direction readout without requiring movement", () => {
  const state = createAdaptiveCalibration("webcam", false, false, true)
  const samples = capture(state.setupTargets)
  for (const { observation, target } of samples) {
    observation.webcamDirection = [0.5 - target[0], target[1] - 0.5]
  }
  const result = finishAdaptiveCapture(state, samples, viewport).result!
  expect(result.model.webcamDirection).toBeDefined()
  expect(result.headSamples).toEqual([])
  expect(isRemoteCalibration(JSON.parse(JSON.stringify(result.model)))).toBe(
    true
  )
  const moved = {
    ...samples[0]!.observation,
    basePoint: [0.8, 0.5] as Point,
    webcamDirection: [0, 0] as Point,
    pose: { ...samples[0]!.observation.pose!, yaw: 0.27 },
  }
  const combined = predictRemoteGaze(result.model, moved)!
  const fallback = predictRemoteGaze(result.model, {
    ...moved,
    webcamDirection: undefined,
  })!
  expect(Math.abs(combined[0] - 0.5)).toBeLessThan(
    Math.abs(fallback[0] - 0.5) * 0.4
  )
  const glance = predictRemoteGaze(result.model, {
    ...moved,
    basePoint: [0.96, 0.5],
    webcamDirection: [-0.3, 0],
  })!
  expect(glance[0] - combined[0]).toBeGreaterThan(0.2)

  // The angular estimate alone still carries a screen offset when the eye
  // origin translates. The same pose adjustment must preserve a real glance.
  const translated = {
    ...moved,
    webcamDirection: [-0.07, 0] as Point,
    pose: { ...moved.pose, x: moved.pose.x + 0.1 },
  }
  const centered = predictRemoteGaze(result.model, translated)!
  const angleOnly = predictRemoteGaze(result.model, {
    ...translated,
    pose: moved.pose,
  })!
  expect(centered[0]).toBeLessThan(angleOnly[0] - 0.04)
  const translatedGlance = predictRemoteGaze(result.model, {
    ...translated,
    basePoint: [0.96, 0.5],
    webcamDirection: [-0.37, 0],
  })!
  expect(translatedGlance[0] - centered[0]).toBeGreaterThan(0.2)

  const lowerHead = {
    ...moved,
    webcamDirection: [0, -0.07] as Point,
    pose: { ...moved.pose, y: moved.pose.y + 0.1 },
  }
  const lower = predictRemoteGaze(result.model, lowerHead)!
  const sameDirection = predictRemoteGaze(result.model, {
    ...lowerHead,
    pose: moved.pose,
  })!
  expect(lower[1]).toBeGreaterThan(sameDirection[1] + 0.025)
  expect(lower[0]).toBeCloseTo(sameDirection[0], 8)
  const actualGlance = predictRemoteGaze(result.model, {
    ...lowerHead,
    basePoint: [0.8, 0.85],
    webcamDirection: [0, 0.28],
  })!
  expect(actualGlance[1] - lower[1]).toBeGreaterThan(0.25)

  const modelWithGeometry = {
    ...result.model,
    webcamGeometry: {
      version: "webcam-geometry-v1" as const,
      coefficients: [
        [0.67, 0, 0],
        [0.5, 0, 0],
      ] as [number[], number[]],
      featureMean: [0, 0],
      featureScale: [1, 1],
    },
  }
  const eye = {
    source: "iris-landmarks" as const,
    origin: [0, 0] as Point,
    center: [0, 0] as Point,
    camera: [0, 0] as Point,
    local: [0, 0] as Point,
    eyeWidth: 50,
  }
  const competing = {
    ...translated,
    basePoint: [0.1, 0.5] as Point,
    webcamDirection: [-0.17, 0] as Point,
    vectors: {
      coordinateSpace: "camera-image-x-right-y-down-z-toward-camera" as const,
      face: {
        origin: [0, 0] as Point,
        direction: [0, 0, 1] as [number, number, number],
      },
      leftEye: { ...eye, side: "left" as const },
      rightEye: { ...eye, side: "right" as const },
    },
  }
  const neutralPosition = predictRemoteGaze(modelWithGeometry, {
    ...competing,
    pose: moved.pose,
  })
  expect(predictRemoteGaze(modelWithGeometry, competing)).toEqual(
    neutralPosition
  )
  // The head and eyes turn toward the same target. Three independent screen
  // estimates agree before the extra eye-origin translation is applied.
  for (const target of [
    [0.22, 0.72],
    [0.5, 0.5],
    [0.78, 0.28],
  ] as Point[]) {
    const [x, y] = target
    const reading = {
      ...competing,
      basePoint: [(x - 0.03) / 1.1, (y + 0.02) / 0.9] as Point,
      webcamDirection: [0.5 - x, y - 0.5] as Point,
      pose: { ...competing.pose, yaw: x - 0.5, x: x < 0.5 ? 0.4 : 0.6, y: 0.6 },
    }
    const mapping = {
      ...modelWithGeometry,
      webcamGeometry: {
        ...modelWithGeometry.webcamGeometry,
        coefficients: [
          [x, 0, 0],
          [y, 0, 0],
        ] as [number[], number[]],
      },
    }
    const estimate = predictRemoteGaze(mapping, reading)!
    expect(estimate[0]).toBeCloseTo(x, 5)
    expect(estimate[1]).toBeCloseTo(y, 5)
  }
})
function irPostureCapture(
  targets: Point[],
  start: number,
  shifted = false
): CalibrationSample[] {
  return capture(targets, start).map((sample) => {
    const x = (sample.target[0] - 0.5) * 0.2 + (shifted ? 0.04 : 0)
    const y = (sample.target[1] - 0.5) * 0.2
    return {
      ...sample,
      observation: {
        ...sample.observation,
        baseModelVersion: undefined,
        featureVersion: "ir-camera-axes-v2",
        feature: [
          x,
          y,
          x,
          y,
          x,
          y,
          x,
          y,
          0,
          0,
          0,
          shifted ? 0.04 : 0,
          0,
          Math.log(0.2),
        ],
        cameraOcularOffsets: [x, y, x, y],
        pose: { ...sample.observation.pose!, x: shifted ? 0.54 : 0.5 },
      },
    }
  })
}

test("full-face IR can collect post-head targets without calling them independent validation", () => {
  const setup = irPostureCapture(personal, 0)
  let state = finishAdaptiveCapture(
    createAdaptiveCalibration("ir", true, true),
    setup,
    viewport
  )
  expect(state.phase).toBe("head")
  const head = irPostureCapture([[0.5, 0.5]], 100000, true)
  state = finishAdaptiveCapture(state, head, viewport)
  expect(state.phase).toBe("refinement")
  expect(state.result).toBeNull()
  expect(adaptiveCalibrationTargets(state)).toEqual([
    [0.12, 0.12],
    [0.88, 0.12],
    [0.88, 0.88],
    [0.12, 0.88],
    [0.5, 0.5],
  ])
  const refinement = irPostureCapture(
    adaptiveCalibrationTargets(state),
    200000,
    true
  )
  state = finishAdaptiveCapture(state, refinement, viewport)
  expect(state.phase).toBe("complete")
  expect(state.result!.refinement?.accepted).toBe(true)
  expect(state.result!.refinement?.samples).toHaveLength(90)
  expect(state.result!.samples).toHaveLength(252)
  expect(state.result!.headSamples).toEqual(head)
  expect(state.result!.accuracyVerified).toBe(false)
  expect(state.result!.validation).toBeNull()
  expect(isRemoteCalibration(state.result!.model)).toBe(true)
  const point = predictRemoteGaze(
    state.result!.model,
    irPostureCapture([[0.3, 0.7]], 300000, true)[0]!.observation
  )!
  expect(Math.hypot(point[0] - 0.3, point[1] - 0.7)).toBeLessThan(0.03)
})

test("IR refinement retries missing targets and keeps its completed post-head holds", () => {
  let state = finishAdaptiveCapture(
    createAdaptiveCalibration("ir", true, true),
    irPostureCapture(personal, 0),
    viewport
  )
  state = finishAdaptiveCapture(
    state,
    irPostureCapture([[0.5, 0.5]], 100000),
    viewport
  )
  const targets = adaptiveCalibrationTargets(state)
  state = finishAdaptiveCapture(
    state,
    irPostureCapture(targets.slice(0, 4), 200000),
    viewport
  )
  expect(state.phase).toBe("failed")
  expect(state.failure?.targets).toEqual([[0.5, 0.5]])
  state = adaptiveFlow.retryAdaptiveCalibration(state)
  expect(state.phase).toBe("refinement")
  state = finishAdaptiveCapture(
    state,
    irPostureCapture([[0.5, 0.5]], 300000),
    viewport
  )
  expect(state.phase).toBe("complete")
  expect(state.result!.refinement?.samples).toHaveLength(90)
  expect(state.result!.refinement?.accepted).toBe(false)
  expect(state.result!.samples).toHaveLength(162)
  expect(state.result!.accuracyVerified).toBe(false)
})

test("an IR head retry without a compatible original grid skips refinement", () => {
  const spatial = irPostureCapture(personal, 0)
  const { candidate } = finishAdaptiveCapture(
    createAdaptiveCalibration("ir", true, true),
    spatial,
    viewport
  )
  expect(candidate?.inputKind).toBe("binocular-perspective")
  const head = irPostureCapture([[0.5, 0.5]], 100000)
  const incompatible = spatial.map((sample, index) =>
    index === 1
      ? {
          ...sample,
          observation: { ...sample.observation, width: 1280 },
        }
      : sample
  )
  for (const samples of [[], spatial.slice(1), incompatible]) {
    const state = finishAdaptiveCapture(
      createHeadCalibration(candidate!, samples, true),
      head,
      viewport
    )
    expect(state.phase).toBe("complete")
    expect(state.result?.model).toBe(candidate)
    expect(state.result?.samples).toBe(samples)
    expect(state.result?.refinement).toBeUndefined()
  }
})

function capture(targets: Point[], start = 0): CalibrationSample[] {
  return targets.flatMap((target, targetId) =>
    Array.from({ length: 18 }, (_, frame) => ({
      target,
      targetId,
      observation: {
        timestamp: start + targetId * 10000 + frame * 100,
        width: 640,
        height: 480,
        quality: 0.9,
        reason: null,
        feature: [(target[0] - 0.5) / 0.5, (target[1] - 0.5) / 0.5, 0],
        basePoint: [
          (target[0] - 0.03) / 1.1,
          (target[1] + 0.02) / 0.9,
        ] as Point,
        baseModelVersion: "blazegaze-v1",
        pose: {
          kind: "face" as const,
          yaw: 0,
          pitch: 0,
          roll: 0,
          x: 0.5,
          y: 0.5,
          scale: 0.2,
        },
        eyes: [],
        faceBox: null,
        method: "Independent affine estimator fixture",
        processingMs: 1,
      },
    }))
  )
}

test.each(["webcam", "mobile"] as const)(
  "one nine-point fit reaches preview without silently adding checks: %s",
  (mode) => {
    const state = finishAdaptiveCapture(
      createAdaptiveCalibration(mode, false),
      capture(personal),
      viewport
    )
    expect(state.phase).toBe("complete")
    expect(state.result?.model.targetCount).toBe(9)
    expect(state.result?.samples).toHaveLength(162)
    expect(state.result?.validation).toBeNull()
    expect(state.result?.accuracyVerified).toBe(false)
    expect(
      adaptiveCalibrationTargets(createAdaptiveCalibration(mode, false))
    ).toEqual(CALIBRATION_TARGETS)
    const point = predictRemoteGaze(
      state.result!.model,
      capture([[0.02, 0.98]])[0]!.observation
    )!
    expect(point[0]).toBeCloseTo(0.02, 5)
    expect(point[1]).toBeCloseTo(0.98, 5)
  }
)

test("missing setup readings retry only the incomplete location and keep eight holds", () => {
  const setup = capture(personal)
  setup.forEach((sample) => {
    if (sample.targetId === 3) sample.observation.basePoint = null
  })
  let state = finishAdaptiveCapture(
    createAdaptiveCalibration("webcam", false),
    setup,
    viewport
  )
  expect(state.failure?.fitIssue).toBe("missing-readings")
  expect(adaptiveCalibrationTargets(state)).toEqual([[0.96, 0.04]])
  state = adaptiveFlow.retryAdaptiveCalibration(state)
  state = finishAdaptiveCapture(
    state,
    capture([[0.96, 0.04]], 100000),
    viewport
  )
  expect(state.phase).toBe("complete")
  expect(state.training).toHaveLength(162)
  expect(state.result?.accuracyVerified).toBe(false)
})

test("head collection is separate from the spatial fit and a failed hold preserves the fitted map", () => {
  let state = finishAdaptiveCapture(
    createAdaptiveCalibration("webcam", true),
    capture(personal),
    viewport
  )
  expect(state.phase).toBe("head")
  const spatial = state.candidate
  expect(adaptiveCalibrationTargets(state)).toEqual(REMOTE_HEAD_TARGETS)
  state = finishAdaptiveCapture(state, capture([[0.5, 0.5]], 100000), viewport)
  expect(state.phase).toBe("complete")
  expect(state.result?.model).toBe(spatial)
  expect(state.result?.validation).toBeNull()
  expect(state.result?.accuracyVerified).toBe(false)
  expect(state.result?.headSamples).toEqual(capture([[0.5, 0.5]], 100000))
  expect(state.result?.headCorrectionUpdated).toBe(false)
})

test("a head-only retry reuses the full-screen model and preserves it when motion is missing", () => {
  const training = capture(personal)
  const model = fitBasePointCalibration("mobile", training)!
  const initial = createHeadCalibration(model, training)
  expect(initial.mode).toBe("mobile")
  expect(initial.phase).toBe("head")
  expect(adaptiveCalibrationTargets(initial)).toEqual(REMOTE_HEAD_TARGETS)
  const collected = capture([[0.5, 0.5]], 100000)
  const rejected = structuredClone(collected[0]!)
  rejected.observation.timestamp = 103000
  rejected.observation.reason = "face-not-found"
  rejected.observation.feature = null
  const attempts = [...collected, rejected]
  const completed = finishAdaptiveCapture(
    initial,
    collected,
    viewport,
    attempts
  )
  expect(completed.result!.model).toBe(model)
  expect(completed.result!.samples).toBe(training)
  expect(completed.result!.headSamples).toEqual(attempts)
  expect(completed.result!.headSamples).not.toBe(attempts)
  expect(completed.result!.headCorrectionUpdated).toBe(false)
  expect(completed.result!.headMovementLearned).toBe(false)
})

test("a successful head-only retry changes only motion correction; a later failed retry keeps it", () => {
  const training = capture(personal)
  const model = fitBasePointCalibration("webcam", training)!
  const motion: CalibrationSample[] = REMOTE_HEAD_TARGETS.flatMap(
    (target, targetId) =>
      Array.from({ length: 121 }, (_, index) => {
        const sample = structuredClone(
          capture([target], 100000 + targetId * 20000)[0]!
        )
        const phase = (index * Math.PI) / 15
        const yaw = 0.15 * Math.sin(phase)
        sample.targetId = targetId
        sample.observation.timestamp += index * 100
        sample.observation.pose = {
          kind: "face",
          yaw,
          pitch: 0.1 * Math.cos(phase),
          roll: 0.08 * Math.sin(phase * 2),
          x: 0.5 + 0.04 * Math.cos(phase * 2),
          y: 0.5 + 0.04 * Math.sin(phase * 3),
          scale: 0.2 * Math.exp(0.08 * Math.cos(phase * 3)),
        }
        sample.observation.basePoint![0] -= (0.25 * yaw) / 1.1
        return sample
      })
  )
  for (const incomplete of [
    motion.filter((sample) => sample.targetId === 0),
    motion.filter((sample) => sample.targetId !== 4),
    motion.map((sample) => ({
      ...sample,
      observation: {
        ...sample.observation,
        pose: { ...sample.observation.pose!, scale: 0.2 },
      },
    })),
  ]) {
    const rejected = finishAdaptiveCapture(
      createHeadCalibration(model, training),
      incomplete,
      viewport
    )
    expect(rejected.result!.headCorrectionUpdated).toBe(false)
    expect(rejected.result!.model).toBe(model)
  }
  const completed = finishAdaptiveCapture(
    createHeadCalibration(model, training),
    motion,
    viewport
  )
  const learned = completed.result!.model
  expect(completed.result!.headCorrectionUpdated).toBe(true)
  expect(completed.result!.headMovementLearned).toBe(true)
  expect(learned.headCorrection).toBeDefined()
  expect(learned.coefficients).toEqual(model.coefficients)
  expect(learned.sampleCount).toBe(162)
  expect(completed.result!.samples).toBe(training)
  expect(completed.result!.accuracyVerified).toBe(false)
  const retried = finishAdaptiveCapture(
    createHeadCalibration(learned, training),
    capture([[0.5, 0.5]], 200000),
    viewport
  )
  expect(retried.result!.model).toBe(learned)
  expect(retried.result!.headMovementLearned).toBe(true)
  expect(retried.result!.headCorrectionUpdated).toBe(false)
})

test("invalid fits never become a preview or an automatic retry loop", () => {
  const setup = capture(personal)
  setup.forEach((sample) => {
    sample.observation.basePoint = [0.5, 0.5]
  })
  let state = finishAdaptiveCapture(
    createAdaptiveCalibration("webcam", true),
    setup,
    viewport
  )
  expect(state.phase).toBe("failed")
  expect(state.failure?.fitIssue).toBe("insufficient-response")
  expect(state.result).toBeNull()
  expect(finishAdaptiveCapture(state, capture(personal), viewport)).toBe(state)
  state = adaptiveFlow.retryAdaptiveCalibration(state)
  state = finishAdaptiveCapture(state, capture(personal, 100000), viewport)
  expect(state.phase).toBe("head")
  expect(state.training).toHaveLength(162)
})

test("IR uses the same nine-target flow without requiring an RGB neural network output", () => {
  const setup = capture(personal)
  setup.forEach((sample) => {
    sample.observation.basePoint = null
    sample.observation.baseModelVersion = undefined
  })
  const state = finishAdaptiveCapture(
    createAdaptiveCalibration("ir", false),
    setup,
    viewport
  )
  expect(state.phase).toBe("complete")
  expect(state.result?.model.mode).toBe("ir")
  expect(state.result?.model.targetCount).toBe(9)
  expect(state.result?.accuracyVerified).toBe(false)
})

test("legacy feature estimators keep working without RGB base predictions", () => {
  const setup = capture(personal)
  setup.forEach((sample) => {
    sample.observation.basePoint = null
    sample.observation.baseModelVersion = undefined
  })
  const state = finishAdaptiveCapture(
    createAdaptiveCalibration("webcam", false),
    setup,
    viewport
  )
  expect(state.phase).toBe("complete")
  expect(state.result?.model.inputKind).toBeUndefined()
})

test("saved spatial models preserve their version and strict profile validation", () => {
  const model = fitBasePointCalibration("mobile", capture(personal))!
  expect(isRemoteCalibration(model)).toBe(true)
  expect(isRemoteCalibration({ ...model, baseModelVersion: "unknown" })).toBe(
    false
  )
  const wrongVersion = capture([[0.3, 0.7]])[0]!.observation
  wrongVersion.baseModelVersion = "unknown"
  expect(predictRemoteGaze(model, wrongVersion)).toBeNull()
  let stored: string | null = null
  const storage = {
    getItem: () => stored,
    setItem: (_key: string, value: string) => {
      stored = value
    },
  }
  const profile: CalibrationProfile = {
    id: "trial",
    name: "Phone",
    updatedAt: "2026-10-08T00:00:00Z",
    context: {
      version: 1,
      tracker: "mobile",
      featureVersion: model.featureVersion!,
      cameraIdentity: "a".repeat(64),
      width: 640,
      height: 480,
      inputTransform: "0:false:false",
      outputSpace: "screen",
      screenAspect: 1.5,
      setupKey: "rgb",
      geometryId: null,
    },
    offset: [0, 0],
    payload: { kind: "remote", model },
  }
  saveCalibrationProfile(profile, storage)
  expect(readCalibrationProfiles(storage).profiles[0]?.payload).toEqual(
    profile.payload
  )
  const before = stored
  expect(() =>
    saveCalibrationProfile(
      {
        ...profile,
        payload: {
          kind: "remote",
          model: { ...model, baseModelVersion: "unknown" },
        },
      },
      storage
    )
  ).toThrow("invalid")
  expect(stored).toBe(before)
})
