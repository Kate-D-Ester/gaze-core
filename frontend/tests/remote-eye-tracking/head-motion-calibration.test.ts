import { expect, test } from "bun:test"
import {
  createHeadCalibration,
  finishAdaptiveCapture,
} from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration"
import {
  poseSupported,
  predictRemoteGaze,
  predictRemoteGazeWithoutHeadCorrection,
} from "../../apps/web/src/features/remote-eye-tracking/calibration"
import { isRemoteCalibration } from "../../apps/web/src/features/remote-eye-tracking/calibration-profile-adapter"
import {
  applyRemoteHeadCorrection,
  collectRemoteHeadHold,
  fitRemoteHeadCorrection,
  hasRemoteHeadMotionCoverage,
  REMOTE_HEAD_TARGETS,
} from "../../apps/web/src/features/remote-eye-tracking/head-motion-calibration"
import { RGB_BASE_MODEL_VERSION } from "../../apps/web/src/features/remote-eye-tracking/rgb-model-version"
import type {
  CalibrationSample,
  HeadPose,
  Point,
  RemoteCalibration,
  RemoteObservation,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"

import * as motionCheck from "../../apps/web/src/features/remote-eye-tracking/head-motion-calibration"

test("fixed-target check distinguishes movement error, settled drift and unobserved movement", () => {
  expect(typeof motionCheck.scoreHeadMovementCheck).toBe("function")
  const target: Point = [0.5, 0.5]
  const attempts: CalibrationSample[] = []
  for (let stage = 0; stage < 3; stage++) {
    for (let frame = 0; frame < 10; frame++) {
      const obs = observation(
        [0, 0, 0, 0, 0, 0],
        target,
        stage * 2000 + frame * 100
      )
      obs.pose!.x = stage === 0 ? 0.5 : 0.58
      obs.basePoint = [stage === 0 ? 0.51 : stage === 1 ? 0.65 : 0.55, 0.5]
      if (stage === 1 && frame === 4) obs.reason = "blink"
      attempts.push({ targetId: stage, target, observation: obs })
    }
  }
  const score = (axis: "x" | "yaw", input = attempts) =>
    motionCheck.scoreHeadMovementCheck(
      axis,
      input,
      { width: 1000, height: 800 },
      (obs) => obs.basePoint
    ).targets[0]!
  const lateral = score("x")
  expect(lateral.status).toBe("measured")
  expect(lateral.driftPx).toBeCloseTo(40)
  expect(lateral.moveP95Px).toBeCloseTo(150)
  expect(lateral.heldErrorPx).toBeCloseTo(50)
  expect(lateral.validFraction).toBeCloseTo(29 / 30)
  expect(score("yaw").status).toBe("movement-too-small")
  expect(score("x", attempts.slice(0, 22)).status).toBe("insufficient-data")
  expect(score("x", []).driftPx).toBeNull()
  const blindMove = attempts.map((s) => ({
    ...s,
    observation: {
      ...s.observation,
      reason:
        s.targetId === 1 && s.observation.timestamp % 200
          ? "blink"
          : s.observation.reason,
    },
  }))
  expect(score("x", blindMove).status).toBe("insufficient-data")
  const lateMove = attempts.map((s) => ({
    ...s,
    observation: {
      ...s.observation,
      pose: {
        ...s.observation.pose!,
        x: s.targetId === 1 ? 0.5 : s.observation.pose!.x,
      },
    },
  }))
  expect(score("x", lateMove).status).toBe("motion-missed")
  const rolling = attempts.map((s) => ({
    ...s,
    observation: {
      ...s.observation,
      pose: {
        ...s.observation.pose!,
        roll: s.targetId === 2 && s.observation.timestamp % 200 ? 0.4 : 0,
      },
    },
  }))
  expect(score("x", rolling).status).toBe("unsteady")
  for (const s of attempts.slice(20))
    s.observation.pose!.x += s.observation.timestamp % 200 === 0 ? 0.09 : -0.09
  expect(score("x").status).toBe("unsteady")
})

const reference = [0.1, -0.05, 0.03, 0.5, 0.5, Math.log(0.2)]
const slopes = [
  [0.26, -0.12, 0.13, 0.9, -0.4, 0.18],
  [-0.09, 0.31, -0.15, 0.3, 0.85, -0.2],
]
function calibration(): RemoteCalibration {
  return {
    mode: "webcam",
    inputKind: "base-point",
    spatialBasis: "affine",
    baseModelVersion: RGB_BASE_MODEL_VERSION,
    featureVersion: "synthetic-v1",
    featureMean: [0, 0],
    featureScale: [1, 1],
    coefficients: [
      [0, 1, 0],
      [0, 0, 1],
    ],
    regularization: 0.01,
    crossValidationError: 0,
    poseKind: "face",
    poseSamples: [reference],
    poseBounds: { min: reference, max: reference },
    targetCount: 9,
    sampleCount: 162,
  }
}
function pose(delta: number[]): HeadPose {
  const values = delta.map((value, axis) => value + reference[axis]!)
  return {
    kind: "face",
    yaw: values[0]!,
    pitch: values[1]!,
    roll: values[2]!,
    x: values[3]!,
    y: values[4]!,
    scale: Math.exp(values[5]!),
  }
}
function observation(
  delta: number[],
  target: Point = [0.5, 0.5],
  timestamp = 0,
  noise: Point = [0, 0]
): RemoteObservation {
  const bias = slopes.map((row, axis) =>
    row.reduce(
      (sum, value, column) => sum + value * delta[column]!,
      noise[axis]!
    )
  ) as Point
  return {
    timestamp,
    width: 1280,
    height: 720,
    quality: 0.9,
    reason: null,
    eyes: [],
    faceBox: null,
    method: "synthetic",
    processingMs: 1,
    featureVersion: "synthetic-v1",
    feature: [0, 0],
    baseModelVersion: RGB_BASE_MODEL_VERSION,
    basePoint: [target[0] + bias[0], target[1] + bias[1]],
    pose: pose(delta),
  }
}
function motion(index: number): number[] {
  const phase = (index * Math.PI) / 15
  return [
    0.15 * Math.sin(phase),
    0.12 * Math.cos(phase),
    0.1 * Math.sin(phase * 2 + 0.4),
    0.05 * Math.cos(phase * 2 + 0.9),
    0.04 * Math.sin(phase * 3),
    0.08 * Math.cos(phase * 3 + 0.3),
  ]
}
function samples(deltaAt = motion, noisy = false): CalibrationSample[] {
  return Array.from({ length: 120 }, (_, index) => ({
    target: [0.5, 0.5],
    targetId: 0,
    observation: observation(
      deltaAt(index),
      [0.5, 0.5],
      index * 50,
      noisy
        ? [0.004 * Math.sin(index * 2.7), 0.004 * Math.cos(index * 2.3)]
        : [0, 0]
    ),
  }))
}

const motionTargets = REMOTE_HEAD_TARGETS
function multiTargetMotion(stationary = false): CalibrationSample[] {
  return motionTargets.flatMap((target, targetId) =>
    samples().map((sample, index) => ({
      target,
      targetId,
      observation: observation(
        stationary ? [targetId * 0.08, 0, 0, 0, 0, 0] : motion(index),
        target,
        targetId * 10000 + sample.observation.timestamp
      ),
    }))
  )
}

test("motion collection preserves five fixation labels and permits transitions between holds", () => {
  const input = multiTargetMotion()
  const hold = collectRemoteHeadHold(calibration(), input)
  expect(hold).not.toBeNull()
  expect(hold!.samples).toEqual(input)
  // Transition time is not time spent measuring motion.
  expect(hold!.durationMs).toBe(5 * 5950)
  expect(hold!.observedAxes).toEqual([0, 1, 2, 3, 4, 5])
})

test("close-up IR motion coverage requires translation and scale without unavailable face rotations", () => {
  const closeup = samples().map((sample) => ({
    ...sample,
    observation: {
      ...sample.observation,
      pose: {
        ...sample.observation.pose!,
        kind: "eye-reference" as const,
        yaw: null,
        pitch: null,
        roll: null,
      },
    },
  }))
  expect(hasRemoteHeadMotionCoverage(closeup)).toBe(true)
  expect(
    hasRemoteHeadMotionCoverage(
      closeup.map((sample) => ({
        ...sample,
        observation: {
          ...sample.observation,
          pose: { ...sample.observation.pose, scale: 0.2 },
        },
      }))
    )
  ).toBe(false)
})

test("high-FPS motion captures retain all five holds with bounded fitting and persistence", () => {
  const input = motionTargets.flatMap((target, targetId) =>
    Array.from({ length: 1201 }, (_, index) => ({
      target,
      targetId,
      observation: observation(
        motion(index / 10),
        target,
        targetId * 15000 + index * 10
      ),
    }))
  )
  const hold = collectRemoteHeadHold(calibration(), input)
  expect(hold).not.toBeNull()
  expect(hold!.samples.length).toBe(600)
  expect(hold!.durationMs).toBe(60000)
  expect(new Set(hold!.samples.map((sample) => sample.targetId)).size).toBe(5)
  const fitted = fitRemoteHeadCorrection(calibration(), input)
  expect(fitted).not.toBeNull()
  expect(isRemoteCalibration(fitted)).toBe(true)
})

test("a retry cannot replace a bad old correction with a fit worse than the uncorrected spatial baseline", () => {
  const original = fitRemoteHeadCorrection(calibration(), samples())!
  const previouslyWrong = {
    ...original,
    headCorrection: {
      ...original.headCorrection!,
      coefficients: original.headCorrection!.coefficients.map((row) =>
        row.map((value) => -2 * value)
      ) as [number[], number[]],
    },
  }
  const input = samples().map((sample) => ({
    ...sample,
    observation: { ...sample.observation, basePoint: [0.53, 0.5] as Point },
  }))
  expect(fitRemoteHeadCorrection(previouslyWrong, input)).toBeNull()
})

test("each moving fixation must be complete; static pose differences between targets are not motion evidence", () => {
  const input = multiTargetMotion()
  expect(collectRemoteHeadHold(calibration(), input.slice(0, -120))).toBeNull()
  expect(collectRemoteHeadHold(calibration(), input.slice(0, -90))).toBeNull()
  expect(
    collectRemoteHeadHold(calibration(), multiTargetMotion(true))
  ).toBeNull()
  const interrupted = input.map((sample, index) => ({
    ...sample,
    observation: {
      ...sample.observation,
      timestamp: sample.observation.timestamp + (index >= 60 ? 1000 : 0),
    },
  }))
  expect(collectRemoteHeadHold(calibration(), interrupted)).toBeNull()
  const interleaved = Array.from({ length: 120 }, (_, frame) =>
    motionTargets.map((_, targetId) => {
      const sample = input[targetId * 120 + frame]!
      return {
        ...sample,
        observation: {
          ...sample.observation,
          timestamp: frame * 250 + targetId * 50,
        },
      }
    })
  ).flat()
  expect(collectRemoteHeadHold(calibration(), interleaved)).toBeNull()
})

test("residual compensation learns motion at every fixation without replacing their gaze labels", () => {
  const fitted = fitRemoteHeadCorrection(calibration(), multiTargetMotion())
  expect(fitted).not.toBeNull()
  for (const target of motionTargets) {
    const predicted = predictRemoteGaze(
      fitted!,
      observation(motion(7.3), target)
    )!
    expect(
      Math.hypot(predicted[0] - target[0], predicted[1] - target[1])
    ).toBeLessThan(0.003)
  }
})

test("webcam compensation preserves eye-only excursions while depth and roll move fixed edge targets", () => {
  const frozen = calibration()
  // A camera measuring eye direction at a fixed assumed distance sees a scaled,
  // rotated display when the observer moves in depth and rolls their head.
  function camera(target: Point, roll: number, logScale: number, time = 0) {
    const frame = observation([0, 0, roll, 0, 0, logScale], target, time)
    const x = target[0] - 0.5,
      y = target[1] - 0.5
    frame.basePoint = [
      0.5 + Math.exp(logScale) * (x * Math.cos(roll) - y * Math.sin(roll)),
      0.5 + Math.exp(logScale) * (y * Math.cos(roll) + x * Math.sin(roll)),
    ]
    return frame
  }
  const training = motionTargets.flatMap((target, targetId) =>
    Array.from({ length: 120 }, (_, i) => ({
      target,
      targetId,
      observation: camera(
        target,
        0.18 * Math.sin(i / 9),
        0.14 * Math.cos(i / 13),
        targetId * 10000 + i * 50
      ),
    }))
  )
  const fitted = fitRemoteHeadCorrection(frozen, training)
  expect(fitted).not.toBeNull()
  const saved = JSON.parse(JSON.stringify(fitted))
  expect(isRemoteCalibration(saved)).toBe(true)
  const edge: Point = [0.86, 0.17]
  const other: Point = [0.21, 0.79]
  // Unseen fixation locations and a new path through the captured pose range.
  for (let i = 0; i < 40; i++) {
    const roll = 0.14 * Math.cos(i / 8),
      depth = 0.1 * Math.sin(i / 6)
    const p = predictRemoteGaze(saved, camera(edge, roll, depth))!
    const q = predictRemoteGaze(saved, camera(other, roll, depth))!
    expect(Math.hypot(p[0] - edge[0], p[1] - edge[1])).toBeLessThan(0.025)
    expect(
      Math.hypot(
        p[0] - q[0] - (edge[0] - other[0]),
        p[1] - q[1] - (edge[1] - other[1])
      )
    ).toBeLessThan(0.04)
  }
  expect(predictRemoteGaze(saved, camera(edge, 0, 0))).toEqual(
    predictRemoteGaze(frozen, camera(edge, 0, 0))
  )
  expect(fitRemoteHeadCorrection(saved, training)).toBeNull()
  for (const gradient of [
    [],
    [[1]],
    Array.from({ length: 4 }, () => [0, 0, Infinity, 0, 0, 0]),
    Array.from({ length: 4 }, () => [3, 0, 0, 0, 0, 0]),
  ]) {
    expect(
      isRemoteCalibration({
        ...saved,
        headCorrection: { ...saved.headCorrection, screenGradient: gradient },
      })
    ).toBe(false)
  }

  // A loaded joint model has its spatial coefficients but no original grid frames.
  const legacyJoint: RemoteCalibration = {
    ...frozen,
    inputKind: undefined,
    baseModelVersion: undefined,
    spatialBasis: undefined,
    motionFit: {
      version: "joint-motion-v1",
      spatialRms: 0.015,
      motionRms: 0.02,
      baselineMotionRms: 0.05,
      observedAxes: [2, 5],
      sampleCount: 600,
      durationMs: 60000,
    },
  }
  expect(isRemoteCalibration(legacyJoint)).toBe(true)
  const complete = motionTargets.flatMap((target, targetId) =>
    Array.from({ length: 121 }, (_, i) => {
      const obs = camera(
        target,
        0.18 * Math.sin(i / 9),
        0.14 * Math.cos(i / 13),
        targetId * 20000 + i * 100
      )
      obs.feature = obs.basePoint
      obs.pose!.yaw = 0.12 * Math.sin(i / 5)
      obs.pose!.pitch = 0.1 * Math.cos(i / 8)
      obs.pose!.x += 0.04 * Math.sin(i / 11)
      obs.pose!.y += 0.03 * Math.cos(i / 6)
      return { target, targetId, observation: obs }
    })
  )
  const run = finishAdaptiveCapture(
    createHeadCalibration(legacyJoint, []),
    complete,
    { width: 1440, height: 900 }
  )
  expect(run.result!.headCorrectionUpdated).toBe(true)
  expect(run.result!.model.motionFit).toEqual(legacyJoint.motionFit)
  expect(
    isRemoteCalibration(JSON.parse(JSON.stringify(run.result!.model)))
  ).toBe(true)
})

test("different fixation offsets cannot be mistaken for head-motion slopes", () => {
  const input = multiTargetMotion().map((sample, index) => {
    const group = sample.targetId as number
    const delta = motion(index % 120)
    delta[0]! += (group - 2) * 0.12
    return {
      ...sample,
      observation: observation(
        delta,
        sample.target,
        sample.observation.timestamp,
        [(group - 2) * 0.025, 0]
      ),
    }
  })
  const fitted = fitRemoteHeadCorrection(calibration(), input)
  expect(fitted).not.toBeNull()
  const target: Point = [0.23, 0.79]
  const predicted = predictRemoteGaze(
    fitted!,
    observation(motion(7.3), target)
  )!
  expect(
    Math.hypot(predicted[0] - target[0], predicted[1] - target[1])
  ).toBeLessThan(0.003)
})

test("learned six-axis residual improves fixed-target motion and unseen targets without shifting neutral gaze", () => {
  const model = calibration()
  const input = samples()
  const before = JSON.stringify({ model, input })
  const fitted = fitRemoteHeadCorrection(model, input)!
  expect(fitted).not.toBeNull()
  expect(fitted.headCorrection!.observedAxes).toEqual([0, 1, 2, 3, 4, 5])
  expect(fitted.headCorrection!.correctedRms).toBeLessThan(
    fitted.headCorrection!.baselineRms * 0.1
  )
  expect(fitted.coefficients).toEqual(model.coefficients)
  expect(fitted.poseSamples).toEqual(model.poseSamples)
  expect(JSON.stringify({ model, input })).toBe(before)
  const neutral = observation([0, 0, 0, 0, 0, 0], [0.23, 0.79])
  expect(predictRemoteGaze(fitted, neutral)).toEqual(
    predictRemoteGaze(model, neutral)
  )
  for (const target of [
    [0.12, 0.87],
    [0.87, 0.16],
    [0.5, 0.5],
  ] as Point[]) {
    const obs = observation(motion(7.3), target)
    const spatial = predictRemoteGazeWithoutHeadCorrection(fitted, obs)!
    const corrected = predictRemoteGaze(fitted, obs)!
    expect(
      Math.hypot(corrected[0] - target[0], corrected[1] - target[1])
    ).toBeLessThan(0.003)
    expect(
      Math.hypot(spatial[0] - target[0], spatial[1] - target[1])
    ).toBeGreaterThan(0.03)
  }
  expect(isRemoteCalibration(JSON.parse(JSON.stringify(fitted)))).toBe(true)
  const featureResidual = {
    ...fitted,
    inputKind: undefined,
    spatialBasis: undefined,
    baseModelVersion: undefined,
  }
  expect(isRemoteCalibration(featureResidual)).toBe(true)
})
for (const axis of [0, 2, 3, 4, 5]) {
  test(`head residual learns only observed axis ${axis}`, () => {
    const input = samples((index) => {
      const delta = [0, 0, 0, 0, 0, 0]
      delta[axis] =
        (axis === 3 || axis === 4 ? 0.06 : 0.2) *
        Math.sin((index * Math.PI) / 15)
      return delta
    })
    const fitted = fitRemoteHeadCorrection(calibration(), input)!
    expect(fitted).not.toBeNull()
    expect(fitted.headCorrection!.observedAxes).toEqual([axis])
    expect(
      fitted.headCorrection!.coefficients.every((row) =>
        row.every((value, index) => index === axis || value === 0)
      )
    ).toBe(true)
    expect(fitted.headCorrection!.correctedRms).toBeLessThan(0.002)
  })
}

test("regularization handles noisy correlated head axes on held-out motion", () => {
  const deltaAt = (index: number): number[] => {
    const yaw = 0.18 * Math.sin((index * Math.PI) / 15)
    return [yaw, 0, 0, 0.4 * yaw + 0.001 * Math.cos(index * 2.4), 0, 0]
  }
  const fitted = fitRemoteHeadCorrection(calibration(), samples(deltaAt, true))!
  expect(fitted).not.toBeNull()
  expect(fitted.headCorrection!.observedAxes).toEqual([0, 3])
  expect(fitted.headCorrection!.correctedRms).toBeLessThan(0.007)
  const target: Point = [0.24, 0.76]
  const predicted = predictRemoteGaze(
    fitted,
    observation(deltaAt(10.2), target)
  )!
  expect(
    Math.hypot(predicted[0] - target[0], predicted[1] - target[1])
  ).toBeLessThan(0.005)
})

test("nearly collinear head motion does not learn independent slopes from tracking noise", () => {
  const input = samples((index) => {
    const yaw = 0.18 * Math.sin((index * Math.PI) / 15)
    return [yaw, 0, 0, 0.4 * yaw + 0.001 * Math.cos(index * 2.4), 0, 0]
  }, true)
  const fitted = fitRemoteHeadCorrection(calibration(), input)!
  expect(fitted).not.toBeNull()
  const head = fitted.headCorrection!
  // Standardized yaw and image-X have equal variance and almost the same
  // motion trajectory. Their difference contains detector noise, not a second
  // independently observed head movement.
  for (const row of head.coefficients) {
    expect(row[0]).toBeCloseTo(row[3]!, 8)
  }
  const unsupported: HeadPose = {
    kind: "face",
    yaw: reference[0]! + 0.5 * head.scale[0]!,
    pitch: reference[1]!,
    roll: reference[2]!,
    x: reference[3]! - 0.5 * head.scale[3]!,
    y: reference[4]!,
    scale: Math.exp(reference[5]!),
  }
  const point = applyRemoteHeadCorrection(head, unsupported, [0.24, 0.76])!
  expect(point[0]).toBeCloseTo(0.24, 8)
  expect(point[1]).toBeCloseTo(0.76, 8)
})

test("nuisance center offset cannot shift the neutral spatial mapping", () => {
  const fitted = fitRemoteHeadCorrection(
    calibration(),
    samples().map((sample) => ({
      ...sample,
      observation: {
        ...sample.observation,
        basePoint: [
          sample.observation.basePoint![0] + 0.007,
          sample.observation.basePoint![1] - 0.004,
        ],
      },
    }))
  )!
  expect(fitted).not.toBeNull()
  const neutral = observation(
    [0, 0, 0, 0, 0, 0],
    [0.5, 0.5],
    0,
    [0.007, -0.004]
  )
  expect(predictRemoteGaze(fitted, neutral)).toEqual(
    predictRemoteGazeWithoutHeadCorrection(fitted, neutral)
  )
  expect(predictRemoteGaze(fitted, neutral)).toEqual([0.507, 0.496])
})

test("head fit rejects stationary, tiny motion, constant bias, nonsense, and harmful temporal relations", () => {
  expect(
    fitRemoteHeadCorrection(
      calibration(),
      samples(() => [0, 0, 0, 0, 0, 0])
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      calibration(),
      samples(() => [0.001, 0, 0, 0, 0, 0])
    )
  ).toBeNull()
  const constant = samples().map((sample) => ({
    ...sample,
    observation: { ...sample.observation, basePoint: [0.59, 0.54] as Point },
  }))
  expect(fitRemoteHeadCorrection(calibration(), constant)).toBeNull()
  const nonsense = samples().map((sample, index) => ({
    ...sample,
    observation: {
      ...sample.observation,
      basePoint: [
        0.5 + 0.1 * Math.sin(index * 2.73),
        0.5 + 0.1 * Math.cos(index * 2.47),
      ] as Point,
    },
  }))
  expect(fitRemoteHeadCorrection(calibration(), nonsense)).toBeNull()
  const harmful = samples((index) => [
    0.18 * Math.sin((index * Math.PI) / 15),
    0,
    0,
    0,
    0,
    0,
  ]).map((sample, index) => ({
    ...sample,
    observation: {
      ...sample.observation,
      basePoint: [
        0.5 + (index < 90 ? 1 : -1) * (sample.observation.basePoint![0] - 0.5),
        0.5,
      ] as Point,
    },
  }))
  expect(fitRemoteHeadCorrection(calibration(), harmful)).toBeNull()
})

test("head fit needs same known center, unique observations, continuous time and compatible valid detections", () => {
  const model = calibration()
  const input = samples()
  expect(fitRemoteHeadCorrection(model, input.slice(0, 40))).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample) => ({
        ...sample,
        observation: { ...sample.observation, timestamp: 100 },
      }))
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample) => ({ ...sample, target: [0.6, 0.5] }))
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample) => ({
        ...sample,
        observation: {
          ...sample.observation,
          timestamp: sample.observation.timestamp / 10,
        },
      }))
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample, index) => ({
        ...sample,
        observation: {
          ...sample.observation,
          timestamp: sample.observation.timestamp + (index >= 60 ? 1000 : 0),
        },
      }))
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample) => ({
        ...sample,
        observation: { ...sample.observation, baseModelVersion: "wrong" },
      }))
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample, index) => ({
        ...sample,
        observation: {
          ...sample.observation,
          reason: index < 30 ? "lost eyes" : null,
        },
      }))
    )
  ).toBeNull()
  expect(
    fitRemoteHeadCorrection(
      model,
      input.map((sample) => ({
        ...sample,
        observation: { ...sample.observation, source: "video" },
      }))
    )
  ).toBeNull()
})

test("learned pose coverage excludes rejected frames and capped output remains visible beyond coverage", () => {
  const model = calibration()
  const input = samples().map((sample, index) =>
    index === 30
      ? {
          ...sample,
          observation: {
            ...sample.observation,
            pose: pose([2, 0, 0, 0, 0, 0]),
            reason: "lost eyes",
          },
        }
      : sample
  )
  const fitted = fitRemoteHeadCorrection(model, input)!
  expect(fitted).not.toBeNull()
  expect(fitted.headCorrection!.sampleCount).toBe(119)
  expect(fitted.headCorrection!.poseBounds.max[0]).toBeLessThan(0.3)
  const observed = observation(motion(7))
  expect(poseSupported(model, observed.pose)).toBe(false)
  expect(poseSupported(fitted, observed.pose)).toBe(true)
  const far = observation([2, 0, 0, 0.7, 0, 1])
  expect(poseSupported(fitted, far.pose)).toBe(false)
  const raw = predictRemoteGazeWithoutHeadCorrection(fitted, far)!
  const corrected = predictRemoteGaze(fitted, far)!
  expect(corrected.every(Number.isFinite)).toBe(true)
  expect(
    Math.hypot(corrected[0] - raw[0], corrected[1] - raw[1])
  ).toBeLessThanOrEqual(0.251)
  const neighbour = predictRemoteGaze(
    fitted,
    observation([2.00001, 0, 0, 0.70001, 0, 1.00001])
  )!
  expect(
    Math.hypot(neighbour[0] - corrected[0], neighbour[1] - corrected[1])
  ).toBeLessThan(0.0001)
})

test("live output retains real observation/model guards after removing pose coverage suppression", () => {
  const model = calibration()
  const outside = observation([0.5, 0, 0, 0, 0, 0])
  expect(poseSupported(model, outside.pose)).toBe(false)
  expect(predictRemoteGaze(model, outside)).not.toBeNull()
  for (const invalid of [
    { ...outside, reason: "lost eyes" },
    { ...outside, quality: 0.2 },
    { ...outside, pose: null },
    { ...outside, feature: [NaN] },
    { ...outside, featureVersion: "wrong" },
    { ...outside, baseModelVersion: "wrong" },
    { ...outside, pose: { ...outside.pose!, kind: "eye-reference" as const } },
    { ...outside, pose: { ...outside.pose!, scale: 0 } },
  ]) {
    expect(predictRemoteGaze(model, invalid)).toBeNull()
  }
})

test("an identical head hold cannot replace an effective correction or invalidate its accuracy check", () => {
  const fitted = fitRemoteHeadCorrection(calibration(), samples())!
  expect(fitRemoteHeadCorrection(fitted, samples())).toBeNull()
})

test("bounding coupled head motion preserves cancellation instead of inventing drift", () => {
  const fitted = fitRemoteHeadCorrection(calibration(), samples())!
  const correction = {
    ...fitted.headCorrection!,
    reference: [0, 0, 0, 0.5, 0.5, Math.log(0.2)],
    scale: [1, 1, 1, 1, 1, 1],
    observedAxes: [0, 3],
    poseBounds: {
      min: [-0.1, 0, 0, 0.3, 0.5, Math.log(0.2)],
      max: [0.1, 0, 0, 0.7, 0.5, Math.log(0.2)],
    },
    coefficients: [
      [0.5, 0, 0, -0.5, 0, 0],
      [0, 0, 0, 0, 0, 0],
    ] as [number[], number[]],
  }
  const currentPose: HeadPose = {
    kind: "face",
    yaw: 0.3,
    pitch: 0,
    roll: 0,
    x: 0.8,
    y: 0.5,
    scale: 0.2,
  }
  const point = applyRemoteHeadCorrection(correction, currentPose, [0.2, 0.8])!
  expect(point[0]).toBeCloseTo(0.2, 9)
  expect(point[1]).toBeCloseTo(0.8, 9)
})

test("a partial-axis retry cannot discard a working six-axis correction", () => {
  const fitted = fitRemoteHeadCorrection(calibration(), samples())!
  const yawOnly = samples((index) => [
    0.2 * Math.sin((index * Math.PI) / 15),
    0,
    0,
    0,
    0,
    0,
  ])
  expect(fitRemoteHeadCorrection(fitted, yawOnly)).toBeNull()
})

test("profile validation strictly checks spatial basis and learned head correction", () => {
  const fitted = fitRemoteHeadCorrection(calibration(), samples())!
  expect(isRemoteCalibration(fitted)).toBe(true)
  expect(
    isRemoteCalibration({
      ...calibration(),
      spatialBasis: undefined,
      headCorrection: undefined,
    })
  ).toBe(true)
  expect(
    isRemoteCalibration({
      ...calibration(),
      featureMean: [0.3, 0.4],
      featureScale: [0.2, 0.1],
    })
  ).toBe(true)
  const quadratic = {
    ...calibration(),
    spatialBasis: "quadratic",
    coefficients: [
      [0, 1, 0, 0.1, 0, 0],
      [0, 0, 1, 0, 0, 0.1],
    ],
  }
  expect(isRemoteCalibration(quadratic)).toBe(true)
  for (const malformed of [
    {
      ...quadratic,
      coefficients: [
        [0, 1, 0],
        [0, 0, 1],
      ],
    },
    { ...calibration(), spatialBasis: "cubic" },
    { ...calibration(), featureScale: [0, 1] },
    {
      ...calibration(),
      poseBounds: { min: [1, 1, 1, 1, 1, 1], max: [0, 0, 0, 0, 0, 0] },
    },
    { ...fitted, headCorrection: null },
    ...[
      { reference: [0] },
      { reference: [NaN, 0, 0, 0, 0, 0] },
      { scale: [0, 1, 1, 1, 1, 1] },
      { coefficients: [[0], [0]] },
      { observedAxes: [0, 0] },
      { observedAxes: [-1] },
      { observedAxes: [] },
      { poseSamples: [] },
      { sampleCount: 1 },
      { durationMs: 100 },
      { maxCorrection: Infinity },
      { maxCorrection: 2 },
      { correctedRms: fitted.headCorrection!.baselineRms },
      { unknown: true },
    ].map((changes) => ({
      ...fitted,
      headCorrection: { ...fitted.headCorrection, ...changes },
    })),
  ]) {
    expect(isRemoteCalibration(malformed)).toBe(false)
  }
  const oneAxis = fitRemoteHeadCorrection(
    calibration(),
    samples((index) => [0.2 * Math.sin((index * Math.PI) / 15), 0, 0, 0, 0, 0])
  )!
  expect(
    isRemoteCalibration({
      ...oneAxis,
      headCorrection: {
        ...oneAxis.headCorrection,
        coefficients: [
          [0.1, 0.2, 0, 0, 0, 0],
          [0.1, 0, 0, 0, 0, 0],
        ],
      },
    })
  ).toBe(false)
})
