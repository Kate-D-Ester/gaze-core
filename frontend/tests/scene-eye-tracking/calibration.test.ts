import { expect, test } from "bun:test"
import {
  pairObservation,
  inspectReferenceObservation,
  createCollector,
  lockCalibrationPoint,
  CALIBRATION_TARGETS,
  FIVE_POINT_CALIBRATION_TARGETS,
  VALIDATION_TARGETS,
  collectPair,
  fitSceneCalibration,
  inspectSceneCalibration,
  mapSceneGaze,
  validateSceneCalibration,
  fitBinocularSceneGeometry,
  fitAutomaticBinocularSceneGeometry,
  fingertipReferenceDistance,
  projectBinocularSceneGeometry,
  sceneRegion,
} from "../../apps/web/src/features/scene-eye-tracking/calibration"
import type { Vector3 } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import { rotateHeadVector } from "../../apps/web/src/features/eye-tracking/head-tracking/head-geometry"
import type {
  CalibrationPair,
  CalibrationHold,
  HandObservation,
} from "../../apps/web/src/features/scene-eye-tracking/scene.types"
import type { Point } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"

// Earlier fixtures edit hold summaries to describe their synthetic fixation.
// Keep their raw evidence consistent with that synthetic observation.
function validateSummarizedFixture(
  ...args: Parameters<typeof validateSceneCalibration>
) {
  const [calibration, samples, offset] = args
  return validateSceneCalibration(
    calibration,
    samples.map((hold) => ({
      ...hold,
      pairs: hold.pairs.map((pair) => ({
        ...pair,
        feature: hold.feature,
        target: hold.target,
      })),
    })),
    offset
  )
}
function hand(time = 1000, count = 1): HandObservation {
  return {
    scene: { id: 1, timestamp: time, width: 640, height: 480, generation: 1 },
    landmarks: Array.from({ length: count }, () =>
      Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }))
    ),
    worldLandmarks: [],
    handedness: ["Right"],
  }
}
const eye = {
  id: 1,
  timestamp: 990,
  feature: [0.1, 0.2] as [number, number],
  confidence: 0.9,
  valid: true,
}
function pair(id: number, time: number, x = 0.5, y = 0.5): CalibrationPair {
  return {
    eyeId: id,
    sceneId: id,
    eyeTimestamp: time,
    sceneTimestamp: time,
    feature: [x - 0.5, y - 0.5],
    target: [x, y],
    handedness: "Right",
    width: 640,
    height: 480,
  }
}
function holds(quadratic = false): CalibrationHold[] {
  return Array.from({ length: 9 }, (_, i) => {
    const x = [0.15, 0.5, 0.85][i % 3],
      y = [0.15, 0.5, 0.85][Math.floor(i / 3)]
    const feature: [number, number] = [x - 0.5, y - 0.5]
    const target: [number, number] = quadratic
      ? [x + 0.18 * feature[0] * feature[1], y + 0.15 * feature[0] ** 2]
      : [x, y]
    return { region: i, feature, target, pairs: [pair(i + 1, 1000, x, y)] }
  })
}

test("five fixed-distance targets fit gaze from strongly angled side cameras", () => {
  const sample = (target: Point): CalibrationHold => {
    const [x, y] = target
    const slopes = (yaw: number, eyeX: number): Point => {
      const angle = (yaw * Math.PI) / 180
      const cameraX = (x - 0.5) * 840 - eyeX
      const cameraY = (y - 0.5) * 630 - 20
      const cameraZ = 500
      const z = cameraZ * Math.cos(angle) - cameraX * Math.sin(angle)
      return [
        (cameraX * Math.cos(angle) + cameraZ * Math.sin(angle)) / z,
        cameraY / z,
      ]
    }
    return {
      region: sceneRegion(target),
      target,
      feature: slopes(40, 30),
      secondEye: slopes(-25, -30),
      pairs: [],
    }
  }
  const result = inspectSceneCalibration(
    FIVE_POINT_CALIBRATION_TARGETS.map(sample),
    [],
    undefined,
    undefined,
    { fixedDistance: true }
  )
  expect(result.calibration).not.toBeNull()
  for (const target of VALIDATION_TARGETS) {
    const hold = sample(target)
    const point = mapSceneGaze(
      result.calibration!,
      hold.feature,
      hold.secondEye
    )!
    expect(
      Math.hypot((point[0] - target[0]) * 832, (point[1] - target[1]) * 624)
    ).toBeLessThan(8)
  }
})

test("calibrates two local eye rays into a scene-camera frame across viewing depths", () => {
  const centers: [Vector3, Vector3] = [
    [-78, 10, -15],
    [-15, 10, -15],
  ]
  const rotations: [Vector3, Vector3] = [
    [0.15, Math.PI - 0.12, 0.2],
    [-0.1, Math.PI + 0.18, 2.8],
  ]
  const sample = (x: number, y: number, z: number): CalibrationPair => {
    const scenePoint: Vector3 = [(x - 0.5) * z, (y - 0.5) * z * 0.75, z]
    const localRay = (center: Vector3, rotation: Vector3) => ({
      origin: [0, 0, 60] as Vector3,
      direction: (
        [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ] as Vector3[]
      ).map((axis) => {
        const rotated = rotateHeadVector(axis, rotation)
        return rotated.reduce(
          (sum, value, i) => sum + value * (scenePoint[i] - center[i]),
          0
        )
      }) as Vector3,
    })
    const first = localRay(centers[0], rotations[0]),
      second = localRay(centers[1], rotations[1])
    const feature = (direction: Vector3): [number, number] => [
      direction[0] / -direction[2],
      direction[1] / -direction[2],
    ]
    return {
      ...pair(1, 1000, x, y),
      feature: feature(first.direction),
      secondEye: feature(second.direction),
      rays: { first, second },
    }
  }
  const samples = [0.15, 0.5, 0.85].flatMap((y, row) =>
    [0.15, 0.5, 0.85].map((x, column) =>
      sample(x, y, (row + column) % 2 ? 900 : 450)
    )
  )
  const sweep = [350, 450, 750, 1000].map((z) => sample(0.5, 0.5, z))
  const model = fitBinocularSceneGeometry([...samples, ...sweep], {
    horizontalFov: (2 * Math.atan(0.5) * 180) / Math.PI,
    firstEye: centers[0],
    secondEye: centers[1],
  })
  expect(model).not.toBeNull()
  const unseen = sample(0.72, 0.31, 1250)
  const automatic = fitAutomaticBinocularSceneGeometry([...samples, ...sweep])
  expect(automatic).not.toBeNull()
  const automaticResult = projectBinocularSceneGeometry(
    automatic!,
    unseen.rays!,
    640,
    480
  )
  expect(automaticResult).not.toBeNull()
  expect(automaticResult!.position[0]).toBeCloseTo(0.72, 2)
  expect(automaticResult!.position[1]).toBeCloseTo(0.31, 2)
  expect(automatic!.horizontalFov).toBeCloseTo(
    (2 * Math.atan(0.5) * 180) / Math.PI,
    0
  )
  const knownFov = (2 * Math.atan(0.5) * 180) / Math.PI
  const automaticWithFov = fitAutomaticBinocularSceneGeometry(
    [...samples, ...sweep],
    knownFov
  )
  expect(automaticWithFov).not.toBeNull()
  expect(automaticWithFov!.horizontalFov).toBeCloseTo(knownFov, 8)
  const noisy = [...samples, ...sweep].map((value, index) => {
    const noise = (direction: Vector3, sign: number): Vector3 => {
      const length = Math.hypot(...direction)
      return [
        direction[0] / length + sign * 0.0005 * Math.sin(index * 1.7),
        direction[1] / length + 0.0005 * Math.cos(index * 0.9),
        direction[2] / length,
      ]
    }
    return {
      ...value,
      rays: {
        first: {
          ...value.rays!.first,
          direction: noise(value.rays!.first.direction, 1),
        },
        second: {
          ...value.rays!.second,
          direction: noise(value.rays!.second.direction, -1),
        },
      },
    }
  })
  const noisyModel = fitAutomaticBinocularSceneGeometry(noisy)
  const noisyResult =
    noisyModel &&
    projectBinocularSceneGeometry(noisyModel, unseen.rays!, 640, 480)
  expect(noisyResult).not.toBeNull()
  expect(
    Math.hypot(noisyResult!.position[0] - 0.72, noisyResult!.position[1] - 0.31)
  ).toBeLessThan(0.03)
  const result = projectBinocularSceneGeometry(model!, unseen.rays!, 640, 480)
  expect(result).not.toBeNull()
  expect(result!.position[0]).toBeCloseTo(0.72, 2)
  expect(result!.position[1]).toBeCloseTo(0.31, 2)
  expect(result!.point[2]).toBeCloseTo(1250, -1)
  expect(result!.vergenceDegrees).toBeGreaterThan(1)
  const referenceSamples = Array.from({ length: 6 }, () =>
    sample(0.5, 0.5, 450)
  )
  const hold = {
    region: 4,
    feature: referenceSamples[0].feature,
    secondEye: referenceSamples[0].secondEye,
    target: [0.5, 0.5] as [number, number],
    pairs: referenceSamples,
  }
  expect(fingertipReferenceDistance(model!, hold)).toBeCloseTo(
    Math.hypot(46.5, -10, 465),
    1
  )
  const invalid = {
    ...hold,
    pairs: referenceSamples.map((pair, index) =>
      index < 4 ? { ...pair, rays: undefined } : pair
    ),
  }
  expect(fingertipReferenceDistance(model!, invalid)).toBeNull()
  const mapped = mapSceneGaze(
    {
      model: "affine",
      coefficients: [
        [0, 0, 0],
        [0, 0, 0],
      ],
      mean: [0, 0],
      scale: [1, 1],
      geometry: model!,
    },
    [0, 0],
    [0, 0],
    unseen.rays,
    640,
    480
  )
  expect(mapped![0]).toBeCloseTo(0.72, 2)
  expect(mapped![1]).toBeCloseTo(0.31, 2)
  expect(
    mapSceneGaze(
      {
        model: "affine",
        coefficients: [
          [0, 0, 0],
          [0, 0, 0],
        ],
        mean: [0, 0],
        scale: [1, 1],
        geometry: model!,
      },
      [0, 0],
      [0, 0]
    )
  ).toBeNull()
  const collected = samples.map((p, i) => ({
    region: i,
    feature: p.feature,
    secondEye: p.secondEye,
    target: p.target,
    pairs: [p],
  }))
  const automaticallyCalibrated = inspectSceneCalibration(
    collected,
    sweep
  ).calibration
  expect(automaticallyCalibrated?.geometry?.assumedEyeSpacingMm).toBe(63)
  const flip = (v: Vector3): Vector3 => [-v[0], v[1], v[2]]
  const mirrored = (p: CalibrationPair): CalibrationPair => ({
    ...p,
    target: [1 - p.target[0], p.target[1]],
    rays: {
      first: {
        origin: flip(p.rays!.first.origin),
        direction: flip(p.rays!.first.direction),
      },
      second: p.rays!.second,
    },
  })
  const mirroredFit = fitBinocularSceneGeometry(
    [...samples, ...sweep].map(mirrored),
    { horizontalFov: knownFov, firstEye: centers[0], secondEye: centers[1] },
    undefined,
    { first: true, second: false, scene: true }
  )
  expect(mirroredFit).not.toBeNull()
  const mirroredGaze = projectBinocularSceneGeometry(
    mirroredFit!,
    mirrored(unseen).rays!,
    unseen.width,
    unseen.height
  )
  expect(mirroredGaze?.position[0]).toBeCloseTo(1 - unseen.target[0], 3)
  expect(mirroredGaze?.position[1]).toBeCloseTo(unseen.target[1], 3)
  const evaluated = inspectSceneCalibration(collected, sweep, {
    horizontalFov: knownFov,
    firstEye: centers[0],
    secondEye: centers[1],
  })
  const calibrated = evaluated.calibration
  expect(calibrated?.geometry).toBeDefined()
  expect(evaluated.rms).toBe(evaluated.calibration!.crossValidationRms)
  expect(Math.max(...evaluated.pointErrors)).toBe(evaluated.maximum!)
  // A poorer fit of the 2D features must not reject independently checked 3D rays.
  const distorted = collected.map((hold, index) => {
    if (index !== 7) return hold
    const feature: Point = [hold.feature[0] + 0.6, hold.feature[1]]
    const secondEye: Point = [hold.secondEye![0] + 0.6, hold.secondEye![1]]
    return {
      ...hold,
      feature,
      secondEye,
      pairs: hold.pairs.map((p) => ({ ...p, feature, secondEye })),
    }
  })
  const fallback = inspectSceneCalibration(distorted)
  expect(fallback.maximum!).toBeGreaterThan(0.05)
  expect(
    inspectSceneCalibration(distorted, sweep, {
      horizontalFov: knownFov,
      firstEye: centers[0],
      secondEye: centers[1],
    }).calibration?.geometry
  ).toBeDefined()
  const actual = mapSceneGaze(
    calibrated!,
    unseen.feature,
    unseen.secondEye,
    unseen.rays,
    unseen.width,
    unseen.height
  )
  expect(actual![0]).toBeCloseTo(unseen.target[0], 2)
  expect(actual![1]).toBeCloseTo(unseen.target[1], 2)
  const corrupted = collected.map((hold, i) =>
    i !== 3
      ? hold
      : {
          ...hold,
          pairs: hold.pairs.map((p) => ({
            ...p,
            rays: {
              ...p.rays!,
              first: { ...p.rays!.first, direction: [1, 1, -1] as Vector3 },
            },
          })),
        }
  )
  const rejected = inspectSceneCalibration(corrupted, sweep, {
    horizontalFov: (2 * Math.atan(0.5) * 180) / Math.PI,
    firstEye: centers[0],
    secondEye: centers[1],
  }).calibration
  expect(rejected?.geometry).toBeUndefined()
  const sameDepth = [0.15, 0.5, 0.85].flatMap((y) =>
    [0.15, 0.5, 0.85].map((x) => sample(x, y, 600))
  )
  expect(
    fitAutomaticBinocularSceneGeometry([...sameDepth, ...sweep])
  ).toBeNull()
})

test("scene reference pairing preserves both complete eye rays", () => {
  const rays = {
    first: { origin: [1, 2, 3] as Vector3, direction: [0, 0, -1] as Vector3 },
    second: { origin: [4, 5, 6] as Vector3, direction: [0, 0, -1] as Vector3 },
  }
  const paired = pairObservation(
    [{ ...eye, secondEye: [0, 0], rays }],
    hand(),
    0,
    1000
  )
  expect(paired?.rays).toEqual(rays)
})

test("pairs nearest fresh eye evidence after relative camera delay adjustment", () => {
  expect(
    pairObservation([eye, { ...eye, id: 2, timestamp: 1100 }], hand(), 0, 1100)
      ?.eyeId
  ).toBe(1)
  expect(
    pairObservation([{ ...eye, timestamp: 850 }], hand(), 150, 1100)?.eyeId
  ).toBe(1)
  expect(pairObservation([eye], hand(), NaN, 1100)).toBeNull()
})

test("scene calibration corrects projection from an offset camera at a new depth", () => {
  const samples = [0.45, 1.2].flatMap((depth) =>
    holds().map((hold) => {
      const x = (hold.target[0] - 0.5) * (depth - 0.06) + 0.08
      const y = (hold.target[1] - 0.5) * (depth - 0.06) - 0.04
      return {
        ...hold,
        feature: [(x + 0.032) / depth, y / depth] as [number, number],
        secondEye: [(x - 0.032) / depth, y / depth] as [number, number],
      }
    })
  )
  const calibration = fitSceneCalibration(samples)!
  const depth = 0.75
  const left: [number, number] = [(0.22 + 0.032) / depth, 0.1 / depth]
  const right: [number, number] = [(0.22 - 0.032) / depth, 0.1 / depth]
  const point = mapSceneGaze(calibration, left, right)!
  expect(point[0]).toBeCloseTo(0.703, 2)
  expect(point[1]).toBeCloseTo(0.703, 2)
  expect(mapSceneGaze(calibration, left)).toBeNull()
})

test("scene validation reports angular displacement when the camera field of view is known", () => {
  const calibration = fitSceneCalibration(holds())!
  const points = holds()
    .slice(0, 5)
    .map((hold) => ({
      ...hold,
      pairs: hold.pairs.map((item) => ({
        ...item,
        target: [item.target[0] + 0.01, item.target[1]] as [number, number],
      })),
    }))
  const result = validateSceneCalibration(calibration, points, [0, 0], 90)!
  expect(result.angularRmsDegrees).toBeGreaterThan(0.5)
  expect(result.angularRmsDegrees).toBeLessThan(1.2)
  expect(result.maxAngularDegrees).toBeGreaterThanOrEqual(
    result.angularRmsDegrees!
  )
  expect(
    validateSceneCalibration(calibration, points)?.angularRmsDegrees
  ).toBeUndefined()
})

test("nine paired locations estimate scene gaze between the sampled distances", () => {
  const samples = holds().map((hold, index) => {
    const depth = index % 2 ? 1.2 : 0.45
    const x = (hold.target[0] - 0.5) * (depth - 0.06) + 0.08
    const y = (hold.target[1] - 0.5) * (depth - 0.06) - 0.04
    return {
      ...hold,
      feature: [(x + 0.032) / depth, y / depth] as [number, number],
      secondEye: [(x - 0.032) / depth, y / depth] as [number, number],
    }
  })
  const calibration = fitSceneCalibration(samples)!
  expect(calibration).not.toBeNull()
  for (const depth of [0.65, 0.9]) {
    for (const target of [
      [0.3, 0.3],
      [0.7, 0.7],
      [0.3, 0.7],
      [0.7, 0.3],
    ]) {
      const x = (target[0] - 0.5) * (depth - 0.06) + 0.08
      const y = (target[1] - 0.5) * (depth - 0.06) - 0.04
      const prediction = mapSceneGaze(
        calibration,
        [(x + 0.032) / depth, y / depth],
        [(x - 0.032) / depth, y / depth]
      )!
      expect(
        Math.hypot(prediction[0] - target[0], prediction[1] - target[1])
      ).toBeLessThan(0.03)
    }
  }
})

test("nine scene points at one distance do not claim a depth-aware binocular fit", () => {
  const samples = holds().map((hold) => {
    const [x, y] = hold.feature
    return {
      ...hold,
      feature: [x + 0.04, y] as [number, number],
      secondEye: [x - 0.04, y] as [number, number],
    }
  })
  expect(fitSceneCalibration(samples)).toBeNull()
})
test("center sweep samples contribute depth variation to the nine-point scene fit", () => {
  function observation(target: [number, number], depth: number) {
    const x = (target[0] - 0.5) * (depth - 0.06) + 0.08
    const y = (target[1] - 0.5) * (depth - 0.06) - 0.04
    return {
      feature: [(x + 0.032) / depth, y / depth] as [number, number],
      secondEye: [(x - 0.032) / depth, y / depth] as [number, number],
    }
  }
  const samples = holds().map((hold) => ({
    ...hold,
    ...observation(hold.target, 1.2),
  }))
  const sweep = [0.45, 0.55, 0.7, 0.9, 1.05, 1.2].map((depth, index) => ({
    ...pair(index + 1, index * 100, 0.5, 0.5),
    ...observation([0.5, 0.5], depth),
  }))
  expect(inspectSceneCalibration(samples).calibration).toBeNull()
  const calibrated = inspectSceneCalibration(samples, sweep).calibration
  expect(calibrated).not.toBeNull()
  const target: [number, number] = [0.7, 0.3]
  const reading = observation(target, 0.75)
  const prediction = mapSceneGaze(
    calibrated!,
    reading.feature,
    reading.secondEye
  )!
  expect(
    Math.hypot(prediction[0] - target[0], prediction[1] - target[1])
  ).toBeLessThan(0.04)
})
test("rejects stale, low-confidence, invalid, ambiguous and out-of-frame observations", () => {
  expect(pairObservation([eye], hand(), 0, 1300)).toBeNull()
  expect(
    pairObservation([{ ...eye, confidence: 0.69 }], hand(), 0, 1100)
  ).toBeNull()
  expect(
    pairObservation([{ ...eye, valid: false }], hand(), 0, 1100)
  ).toBeNull()
  expect(
    pairObservation([{ ...eye, feature: [NaN, 0] }], hand(), 0, 1100)
  ).toBeNull()
  expect(pairObservation([eye], hand(1000, 2), 0, 1100)).toBeNull()
  const outside = hand()
  outside.landmarks[0][8].x = 1.1
  expect(pairObservation([eye], outside, 0, 1100)).toBeNull()
  expect(
    pairObservation([{ ...eye, timestamp: 800 }], hand(), 0, 1100)
  ).toBeNull()
})
test("settles and collects unique pairs; duplicate frames do not finish a hold", () => {
  const c = createCollector("calibration")
  lockCalibrationPoint(c)
  for (let i = 0; i < 40; i++) collectPair(c, pair(1, 1000))
  expect(c.holds).toHaveLength(0)
  for (let i = 2; i < 30; i++) collectPair(c, pair(i, 1000 + i * 50))
  expect(c.holds).toHaveLength(1)
  for (let i = 30; i < 65; i++) collectPair(c, pair(i, 1000 + i * 50))
  expect(c.holds).toHaveLength(1)
})
test("a steady fingertip and pupil cannot record a location before the user locks it", () => {
  const c = createCollector("calibration")
  for (let id = 1; id <= 40; id++) collectPair(c, pair(id, id * 50))
  expect(c.holds).toHaveLength(0)
  expect(c.pending).toHaveLength(0)
})
test("the lock action stays available during a brief hand miss without recording cached coordinates", () => {
  const c = createCollector("calibration")
  expect(collectPair(c, pair(1, 100)).canLock).toBe(true)
  expect(collectPair(c, null, 150).canLock).toBe(true)
  lockCalibrationPoint(c)
  collectPair(c, null, 200)
  expect(c.holds).toHaveLength(0)
  expect(c.pending).toHaveLength(0)
  expect(collectPair(c, null, 600).canLock).toBe(false)
})
test("a hand target may be anywhere in the highlighted section and saves the measured fingertip position", () => {
  const collector = createCollector("calibration")
  collector.regionTarget = true
  const reference = pair(1, 100, 0.64, 0.55)
  expect(collectPair(collector, reference).canLock).toBe(true)
  lockCalibrationPoint(collector)
  for (let id = 2; id < 35; id++) {
    collectPair(collector, pair(id, id * 50, 0.64, 0.55))
  }
  expect(collector.holds).toHaveLength(1)
  expect(collector.holds[0].target[0]).toBeCloseTo(0.64)
  expect(collector.holds[0].target[1]).toBeCloseTo(0.55)
})
test("a grossly inconsistent calibration location is rejected instead of accepting a loose fit", () => {
  const samples = holds()
  samples[0].target[0] += 0.18
  expect(fitSceneCalibration(samples)).toBeNull()
  expect(inspectSceneCalibration(samples).previewCalibration).toBeDefined()
})
test("bounded collection noise proceeds to independent checks instead of blaming a single point", () => {
  const offsets = [0, 1, -1, 1, -1, 1, -1, 1, -1]
  const samples = CALIBRATION_TARGETS.map(([x, y], index) => ({
    region: Math.floor(y * 3) * 3 + Math.floor(x * 3),
    feature: [x - 0.5, y - 0.5] as [number, number],
    target: [x + offsets[index] * 0.045, y] as [number, number],
    pairs: [pair(index + 1, 1000, x, y)],
  }))
  const result = inspectSceneCalibration(samples)
  expect(result.calibration).not.toBeNull()
  expect(result.retryIndex).toBeNull()
  const calibration = result.calibration!
  expect(calibration.holds).toHaveLength(9)
  expect(calibration.trainingRms).toBeGreaterThan(0.025)
  expect(calibration.maxTrainingError).toBeLessThan(0.05)

  const checks = VALIDATION_TARGETS.map(([x, y], index) => ({
    region: index,
    feature: [x - 0.5, y - 0.5] as [number, number],
    target: [x, y] as [number, number],
    pairs: [pair(100 + index, 2000, x, y)],
  }))
  expect(validateSummarizedFixture(calibration, checks)?.passed).toBe(true)
  const shiftedChecks = checks.map((hold) => ({
    ...hold,
    feature: [hold.feature[0] + 0.08, hold.feature[1]] as [number, number],
  }))
  expect(validateSummarizedFixture(calibration, shiftedChecks)?.passed).toBe(
    false
  )
})
test("validation cannot hide one inaccurate location inside a good average", () => {
  const calibration = fitSceneCalibration(holds())!
  const fresh = holds().slice(0, 5)
  fresh[0].target[0] += 0.055
  expect(validateSummarizedFixture(calibration, fresh)?.passed).toBe(false)
})
test("failed validation diagnoses a constant shift without treating its fitted correction as an independent pass", () => {
  const calibration = fitSceneCalibration(holds())!
  const fresh = holds()
    .slice(0, 5)
    .map((h) => ({
      ...h,
      feature: [h.feature[0] + 0.06, h.feature[1] - 0.04] as [number, number],
    }))
  const result = validateSummarizedFixture(calibration, fresh)!
  expect(result.passed).toBe(false)
  expect(result.points).toHaveLength(5)
  expect(result.points[0].pixelDelta[0]).toBeCloseTo(38.4)
  expect(result.points[0].pixelDelta[1]).toBeCloseTo(-19.2)
  expect(result.suggestedOffset?.[0]).toBeCloseTo(-0.06)
  expect(result.suggestedOffset?.[1]).toBeCloseTo(0.04)
  expect(result.retryIndex).toBeNull()
  const corrected = validateSummarizedFixture(
    calibration,
    fresh,
    result.suggestedOffset!
  )!
  expect(corrected.passed).toBe(true)
  expect(corrected.pixelRms).toBeLessThan(1e-6)
})
test("direction-dependent validation error cannot be disguised as a constant offset", () => {
  const calibration = fitSceneCalibration(holds())!
  const fresh = holds()
    .slice(0, 5)
    .map((h, i) => ({
      ...h,
      feature: [h.feature[0] + (i % 2 ? 0.08 : -0.08), h.feature[1]] as [
        number,
        number,
      ],
    }))
  const result = validateSummarizedFixture(calibration, fresh)!
  expect(result.passed).toBe(false)
  expect(result.suggestedOffset).toBeNull()
  expect(result.retryIndex).toBeNull()
})
test("validation identifies one failed location while retaining per-point evidence", () => {
  const calibration = fitSceneCalibration(holds())!
  const fresh = holds().slice(0, 5)
  fresh[2].feature[0] += 0.14
  const result = validateSummarizedFixture(calibration, fresh)!
  expect(result.passed).toBe(false)
  expect(result.retryIndex).toBe(2)
  expect(result.suggestedOffset).toBeNull()
  expect(result.points[2].pixelError).toBeCloseTo(89.6)
  expect(result.points[2].target).toEqual(fresh[2].target)
})
test("a blink clears an incomplete hold", () => {
  const c = createCollector("calibration")
  lockCalibrationPoint(c)
  for (let id = 1; id <= 12; id++) collectPair(c, pair(id, id * 50))
  collectPair(c, null)
  expect(c.pending).toHaveLength(0)
  expect(c.holds).toHaveLength(0)
})
test("sustained fingertip or gaze movement starts a new hold", () => {
  for (const kind of ["fingertip", "gaze"] as const) {
    const c = createCollector("calibration")
    lockCalibrationPoint(c)
    for (let id = 1; id <= 12; id++) collectPair(c, pair(id, id * 50))
    for (let id = 13; id <= 18; id++)
      collectPair(c, {
        ...pair(id, id * 50),
        ...(kind === "fingertip"
          ? { target: [0.53, 0.5] as [number, number] }
          : { feature: [0.05, 0] as [number, number] }),
      })
    expect(c.pending).toHaveLength(0)
    expect(c.holds).toHaveLength(0)
    for (let id = 19; id <= 45; id++)
      collectPair(c, {
        ...pair(id, id * 50),
        ...(kind === "fingertip"
          ? { target: [0.53, 0.5] as [number, number] }
          : { feature: [0.05, 0] as [number, number] }),
      })
    expect(c.holds).toHaveLength(1)
    expect(c.holds[0].pairs.every((p) => p.sceneId > 18)).toBe(true)
  }
})
test("a brief detector outlier pauses capture and preserves earlier real samples", () => {
  for (const kind of ["fingertip", "gaze", "outside ring"] as const) {
    const c = createCollector("calibration")
    lockCalibrationPoint(c)
    let before = collectPair(c, pair(1, 50))
    for (let id = 2; id <= 12; id++) before = collectPair(c, pair(id, id * 50))
    const outlier = collectPair(c, {
      ...pair(13, 650),
      ...(kind === "gaze"
        ? { feature: [0.05, 0] as [number, number] }
        : {
            target: [kind === "fingertip" ? 0.53 : 0.8, 0.5] as [
              number,
              number,
            ],
          }),
    })
    expect(outlier.status).toBe("paused")
    expect(outlier.progress).toBe(before.progress)
    expect(outlier.samples).toBe(before.samples)
    for (let id = 14; id <= 30; id++) collectPair(c, pair(id, id * 50))
    expect(c.holds).toHaveLength(1)
    expect(c.holds[0].pairs.some((p) => p.sceneId === 13)).toBe(false)
    expect(c.holds[0].pairs.some((p) => p.sceneId === 7)).toBe(true)
  }
})
test("the saved point reports completed progress after its pending samples are cleared", () => {
  const c = createCollector("calibration")
  lockCalibrationPoint(c)
  let result = collectPair(c, pair(1, 50))
  for (let id = 2; id <= 26; id++) result = collectPair(c, pair(id, id * 50))
  expect(result.status).toBe("saved")
  expect(result.progress).toBe(1)
  expect(result.samples).toBe(20)
})
test("a binocular hold shows an unmet stability check and saves promptly once readings stabilize", () => {
  const collector = createCollector("calibration")
  collector.regionTarget = true
  lockCalibrationPoint(collector)

  let result = collectPair(collector, null)
  for (let id = 1; id <= 150; id++) {
    result = collectPair(collector, {
      ...pair(id, id * 50),
      secondEye: [id % 2 ? -0.013 : 0.013, 0],
    })
  }
  expect(collector.holds).toHaveLength(0)
  expect(result.progress).toBeLessThan(0.9)
  expect(result.hint).toContain("steadier")
  for (let id = 151; id <= 176 && !collector.holds.length; id++) {
    collectPair(collector, {
      ...pair(id, id * 50),
      secondEye: [0.013, 0],
    })
  }
  const hold = collector.holds[0]
  expect(hold).toBeDefined()
  expect(hold.pairs.length).toBeGreaterThanOrEqual(20)
  expect(hold.pairs.every((sample) => sample.secondEye?.[0] === 0.013)).toBe(
    true
  )
  expect(
    hold.pairs.at(-1)!.sceneTimestamp - hold.pairs[0].sceneTimestamp
  ).toBeLessThanOrEqual(8000)
})
test.each([
  { source: "eye", interval: 1000 / 30 },
  { source: "fingertip", interval: 75 },
])(
  "a stable binocular hold saves despite recurring measurement outliers (%j)",
  ({ source, interval }) => {
    const collector = createCollector("calibration")
    collector.regionTarget = true
    lockCalibrationPoint(collector)

    for (let id = 1; id <= 100 && !collector.holds.length; id++) {
      const outlier = id % 3 === 0
      const direction = id % 2 ? 1 : -1
      collectPair(collector, {
        ...pair(id, id * interval),
        secondEye: [outlier && source === "eye" ? direction * 0.019 : 0, 0],
        target: [
          0.5 + (outlier && source === "fingertip" ? direction * 0.023 : 0),
          0.5,
        ],
      })
    }
    expect(collector.holds).toHaveLength(1)
    expect(collector.holds[0].pairs.length).toBeGreaterThanOrEqual(20)
    expect(
      collector.holds[0].pairs.every(({ sceneId }) => sceneId % 3 !== 0)
    ).toBe(true)
    expect(collector.holds[0].target).toEqual([0.5, 0.5])
    expect(collector.holds[0].secondEye).toEqual([0, 0])
  }
)
test("handedness classification jitter cannot erase a stationary confirmed fingertip", () => {
  const c = createCollector("calibration")
  lockCalibrationPoint(c)
  for (let id = 1; id <= 35; id++)
    collectPair(c, {
      ...pair(id, id * 50),
      handedness: id % 2 ? "Right" : "Left",
    })
  expect(c.holds).toHaveLength(1)
})
test("the same small angular eye jitter is accepted at the center and at an extreme gaze angle", () => {
  for (const [x, y] of [
    [0, 0],
    [1.2, -1.2],
  ]) {
    const c = createCollector("calibration")
    lockCalibrationPoint(c)
    for (let id = 1; id <= 35; id++) {
      // Rotate the physical gaze ray by +/- 0.4 degrees about its vertical axis.
      // Projecting that ray into slope coordinates exaggerates edge jitter.
      const angle = id % 2 ? 0.007 : -0.007
      const cosine = Math.cos(angle),
        sine = Math.sin(angle)
      collectPair(c, {
        ...pair(id, id * 50),
        feature: [
          (x * cosine - sine) / (x * sine + cosine),
          y / (x * sine + cosine),
        ],
      })
    }
    expect(c.holds).toHaveLength(1)
  }
})
test("a brief missing hand pauses a hold without inserting or counting missing evidence", () => {
  const c = createCollector("calibration")
  lockCalibrationPoint(c)
  for (let id = 1; id <= 12; id++) collectPair(c, pair(id, id * 50))
  const before = c.pending.length
  const progress = collectPair(c, null, 650).progress
  expect(c.pending).toHaveLength(before)
  expect(progress).toBeGreaterThan(0)
  for (let id = 14; id <= 24; id++) collectPair(c, pair(id, id * 50))
  expect(c.holds).toHaveLength(0)
  for (let id = 25; id <= 30; id++) collectPair(c, pair(id, id * 50))
  expect(c.holds).toHaveLength(1)
  expect(c.holds[0].pairs.some((p) => p.sceneId === 13)).toBe(false)
})
test("widely spaced interrupted binocular pairs cannot fill the sample bar", () => {
  const collector = createCollector("calibration")
  collector.binocular = true
  lockCalibrationPoint(collector)
  let result = collectPair(collector, null)
  for (let id = 1; id <= 40; id++) {
    const timestamp = id * 160
    collectPair(collector, null, timestamp - 5)
    result = collectPair(
      collector,
      { ...pair(id, timestamp), secondEye: [-0.08, 0] },
      undefined,
      undefined,
      undefined,
      timestamp
    )
  }
  expect(result.samples).toBeGreaterThan(20)
  expect(result.progress).toBeLessThan(0.25)
  expect(collector.holds).toHaveLength(0)
})
test("long hand loss or sustained returning fingertip movement clears the paused hold", () => {
  for (const resumed of [pair(22, 1100), pair(14, 700, 0.52, 0.52)]) {
    const c = createCollector("calibration")
    lockCalibrationPoint(c)
    for (let id = 1; id <= 12; id++) collectPair(c, pair(id, id * 50))
    collectPair(c, null, 650)
    collectPair(c, resumed)
    if (resumed.sceneId === 14)
      for (let id = 15; id <= 18; id++)
        collectPair(c, pair(id, id * 50, 0.52, 0.52))
    expect(c.pending).toHaveLength(0)
    expect(c.holds).toHaveLength(0)
  }
})
test("calibration requires nine regions; validation requires five distinct regions", () => {
  for (const mode of ["calibration", "validation"] as const) {
    const c = createCollector(mode)
    let id = 0,
      time = 0
    const targets =
      mode === "calibration" ? CALIBRATION_TARGETS : VALIDATION_TARGETS
    const count = targets.length
    for (let region = 0; region < count; region++) {
      lockCalibrationPoint(c)
      for (let i = 0; i < 30; i++)
        collectPair(
          c,
          pair(++id, (time += 50), targets[region][0], targets[region][1])
        )
    }
    expect(c.holds).toHaveLength(count)
    expect(collectPair(c, null).complete).toBe(true)
  }
})
test("fits affine mapping with whole-location held-out error and unclamped output", () => {
  const fit = fitSceneCalibration(holds())!
  expect(fit.model).toBe("affine")
  expect(fit.crossValidationRms).toBeLessThan(1e-8)
  expect(mapSceneGaze(fit, [0.1, -0.2])![0]).toBeCloseTo(0.6, 7)
  expect(mapSceneGaze(fit, [2, 0])![0]).toBeGreaterThan(1)
  expect(mapSceneGaze(fit, [NaN, 0])).toBeNull()
})
test("selects quadratic mapping only when held-out accuracy improves", () => {
  const fit = fitSceneCalibration(holds(true))!
  expect(fit.model).toBe("quadratic")
  expect(fit.crossValidationRms).toBeLessThan(1e-8)
  expect(mapSceneGaze(fit, [0.2, -0.2])![0]).toBeCloseTo(0.7 - 0.0072, 7)
})
test("exact perspective camera mappings fit and generalize to fresh validation points", () => {
  const strength = 1.5
  const samples = holds().map((h) => ({
    ...h,
    feature: [
      (h.target[0] - 0.5) / (1 + strength * (h.target[0] - 0.5)),
      (h.target[1] - 0.5) / (1 + strength * (h.target[0] - 0.5)),
    ] as [number, number],
  }))
  const fit = fitSceneCalibration(samples)
  expect(fit).not.toBeNull()
  expect(fit!.model).toBe("projective")
  expect(fit!.crossValidationRms).toBeLessThan(1e-8)
  const fresh = VALIDATION_TARGETS.map(([x, y], index) => ({
    region: index,
    target: [x, y] as [number, number],
    feature: [
      (x - 0.5) / (1 + strength * (x - 0.5)),
      (y - 0.5) / (1 + strength * (x - 0.5)),
    ] as [number, number],
    pairs: [pair(index + 1, 1000, x, y)],
  }))
  expect(validateSummarizedFixture(fit!, fresh)?.passed).toBe(true)
  expect(validateSummarizedFixture(fit!, fresh)?.normalizedRms).toBeLessThan(
    1e-8
  )
})
test("rejects missing regions, poor scene coverage, collapsed features and corrupt samples", () => {
  expect(fitSceneCalibration(holds().slice(0, 8))).toBeNull()
  expect(
    fitSceneCalibration(holds().map((h) => ({ ...h, feature: [0, 0] })))
  ).toBeNull()
  expect(
    fitSceneCalibration(
      holds().map((h) => ({ ...h, feature: [h.feature[0], h.feature[0]] }))
    )
  ).toBeNull()
  expect(
    fitSceneCalibration(holds().map((h) => ({ ...h, target: [0.5, 0.5] })))
  ).toBeNull()
  const corrupt = holds()
  corrupt[0].feature[0] = Infinity
  expect(fitSceneCalibration(corrupt)).toBeNull()
})
test("a projective horizon or corrupt denominator cannot produce a gaze position", () => {
  const fit = {
    model: "projective" as const,
    mean: [0, 0] as [number, number],
    scale: [1, 1] as [number, number],
    coefficients: [
      [0.5, 1, 0],
      [0.5, 0, 1],
    ] as [number[], number[]],
    denominator: [1, 0] as [number, number],
  }
  expect(mapSceneGaze(fit, [-1, 0])).toBeNull()
  expect(mapSceneGaze(fit, [-2, 0])).toBeNull()
  expect(mapSceneGaze({ ...fit, denominator: [NaN, 0] }, [0, 0])).toBeNull()
  expect(mapSceneGaze({ ...fit, denominator: undefined }, [0, 0])).toBeNull()
})
test("independent validation reports normalized and pixel RMS and failure", () => {
  const fit = fitSceneCalibration(holds())!
  const fresh = holds()
    .slice(0, 5)
    .map((h) => ({
      ...h,
      target: [h.target[0] + 0.02, h.target[1]] as [number, number],
    }))
  const result = validateSummarizedFixture(fit, fresh)!
  expect(result.normalizedRms).toBeCloseTo(0.02, 7)
  expect(result.pixelRms).toBeCloseTo(12.8, 7)
  expect(result.passed).toBe(true)
  expect(
    validateSummarizedFixture(
      fit,
      fresh.map((h) => ({ ...h, target: [h.target[0] + 0.2, h.target[1]] }))
    )!.passed
  ).toBe(false)
})

test("rejects nonfinite scene timing and any corrupt hand joint", () => {
  const corruptTime = hand(NaN)
  expect(pairObservation([eye], corruptTime, 0, 1100)).toBeNull()
  const corruptHand = hand()
  corruptHand.landmarks[0][0].x = NaN
  expect(pairObservation([eye], corruptHand, 0, 1100)).toBeNull()
})

function distortedHolds(
  targets: readonly [number, number][],
  firstId: number
): CalibrationHold[] {
  return targets.map(([u, v], index) => {
    // A stable perspective response plus mild cross-axis lens distortion.
    const x = u - 0.5,
      y = v - 0.5
    const feature: [number, number] = [
      x / (1 + x) + 0.5 * x * y * y,
      y / (1 + x) + 0.5 * y * x * x,
    ]
    const evidence = { ...pair(firstId + index, firstId * 50, u, v), feature }
    return {
      region: Math.floor(v * 3) * 3 + Math.floor(u * 3),
      target: [u, v],
      feature,
      pairs: [evidence],
    }
  })
}
test("stable distorted perspective holds reach fresh checks despite corner extrapolation error", () => {
  const samples = distortedHolds(CALIBRATION_TARGETS, 1)
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = inspectSceneCalibration(samples)
    expect(result.calibration).not.toBeNull()
    expect(result.retryIndex).toBeNull()
    const fit = result.calibration!
    expect(fit.model).toBe("projective")
    expect(fit.trainingRms).toBeLessThan(0.025)
    expect(fit.maxTrainingError).toBeLessThan(0.05)
    expect(fit.crossValidationRms).toBeGreaterThan(0.025)
    expect(fit.maxValidationError).toBeGreaterThan(0.05)
    const validation = validateSummarizedFixture(
      fit,
      distortedHolds(VALIDATION_TARGETS, 100)
    )!
    expect(validation.passed).toBe(true)
    expect(validation.normalizedRms).toBeLessThan(0.01)
    expect(validation.maxNormalizedError).toBeLessThan(0.01)
  }
})
test("training consistency does not bypass a gaze shift in fresh checks", () => {
  const samples = holds()
  samples[0].target[0] += 0.15
  const calibration = fitSceneCalibration(samples)
  expect(calibration).not.toBeNull()
  expect(calibration!.trainingRms).toBeLessThan(0.025)
  const fresh = VALIDATION_TARGETS.map(([x, y], index) => ({
    region: index,
    target: [x, y] as [number, number],
    feature: [x - 0.5 + 0.08, y - 0.5] as [number, number],
    pairs: [pair(100 + index, 2000, x, y)],
  }))
  expect(validateSummarizedFixture(calibration!, fresh)?.passed).toBe(false)
})

test("a marker reference pairs with fresh eyes without fabricating a hand", () => {
  const reference = {
    scene: hand().scene,
    position: [0.3, 0.4] as [number, number],
    kind: "marker" as const,
  }
  const result = inspectReferenceObservation([eye], reference, 0, 1100)
  expect(result?.pair?.target).toEqual([0.3, 0.4])
  expect(result?.pair?.eyeId).toBe(1)
  expect(result?.pair?.sceneId).toBe(1)
  expect(result?.issue).toBeNull()
})
test("reference pairing preserves timing, confidence and coordinate safety checks", () => {
  const reference = {
    scene: hand().scene,
    position: [0.3, 0.4] as [number, number],
    kind: "marker" as const,
  }
  for (const value of [
    { ...reference, position: null },
    { ...reference, position: [NaN, 0.4] as [number, number] },
    { ...reference, position: [1.2, 0.4] as [number, number] },
    { ...reference, scene: { ...reference.scene, timestamp: 700 } },
  ]) {
    const result = inspectReferenceObservation([eye], value, 0, 1100)
    expect(result?.pair).toBeNull()
    expect(result?.issue?.canPause).toBe(false)
  }
  expect(
    inspectReferenceObservation([{ ...eye, valid: false }], reference, 0, 1100)
      ?.pair
  ).toBeNull()
  expect(
    inspectReferenceObservation(
      [{ ...eye, confidence: 0.69 }],
      reference,
      0,
      1100
    )?.pair
  ).toBeNull()
  expect(
    inspectReferenceObservation(
      [{ ...eye, timestamp: 800 }],
      reference,
      0,
      1100
    )?.pair
  ).toBeNull()
  expect(
    inspectReferenceObservation([eye], reference, NaN, 1100)?.pair
  ).toBeNull()
})
test("a collector follows an explicit target sequence and completes at its target count", () => {
  const c = createCollector("validation", [
    [0.15, 0.15],
    [0.85, 0.85],
  ])
  let result = collectPair(c, pair(1, 50, 0.15, 0.15))
  expect(result.target).toEqual([0.15, 0.15])
  expect(result.canLock).toBe(true)
  lockCalibrationPoint(c)
  for (let id = 2; id <= 27; id++)
    result = collectPair(c, pair(id, id * 50, 0.15, 0.15))
  expect(result.complete).toBe(false)
  expect(result.target).toEqual([0.85, 0.85])
  lockCalibrationPoint(c)
  for (let id = 28; id <= 53; id++)
    result = collectPair(c, pair(id, id * 50, 0.85, 0.85))
  expect(result.complete).toBe(true)
  expect(result.holds).toHaveLength(2)
})
test("an empty target list permits one manual free-position reference", () => {
  const c = createCollector("calibration", [])
  c.freeTarget = true
  let result = collectPair(c, pair(1, 50, 0.24, 0.72))
  expect(result.complete).toBe(false)
  expect(result.canLock).toBe(true)
  expect(result.target).toBeNull()
  expect(c.holds).toHaveLength(0)
  lockCalibrationPoint(c)
  for (let id = 2; id <= 27; id++)
    result = collectPair(c, pair(id, id * 50, 0.24, 0.72))
  expect(result.complete).toBe(true)
  expect(result.holds).toHaveLength(1)
  expect(result.canLock).toBe(false)
})

test("automatic reference capture still requires real stable paired evidence", () => {
  const c = createCollector("calibration", [[0.5, 0.5]])
  c.automatic = true
  for (let id = 1; id <= 5; id++) collectPair(c, pair(id, id * 50, 0.1, 0.1))
  expect(c.holds).toHaveLength(0)
  expect(c.armed).toBe(false)
  for (let id = 6; id <= 31; id++) collectPair(c, pair(id, id * 50))
  expect(c.holds).toHaveLength(1)
  expect(c.holds[0].pairs).toHaveLength(20)
})

test("validation scores raw jitter even when hold summaries are exact", () => {
  const calibration = fitSceneCalibration(holds())!
  const fresh = holds()
    .slice(0, 5)
    .map((hold) => ({
      ...hold,
      pairs: Array.from({ length: 20 }, (_, i) => ({
        ...hold.pairs[0],
        feature: [
          hold.feature[0] + (i % 2 ? 0.09 : -0.09),
          hold.feature[1],
        ] as [number, number],
      })),
    }))
  const result = validateSceneCalibration(calibration, fresh)!
  expect(result.passed).toBe(false)
  expect(result.normalizedRms).toBeCloseTo(0.09)
  expect(result.pixelRms).toBeCloseTo(57.6)
  expect(result.suggestedOffset).toBeNull()
})

test("validation balances targets and uses each raw pair's target and image dimensions", () => {
  const calibration = fitSceneCalibration(holds())!
  const fresh = holds()
    .slice(0, 5)
    .map((hold, index) => ({
      ...hold,
      pairs: Array.from({ length: index === 0 ? 2 : 20 }, () => ({
        ...hold.pairs[0],
        target: [hold.target[0] + (index === 0 ? 0.08 : 0), hold.target[1]] as [
          number,
          number,
        ],
        width: 800,
      })),
    }))
  const result = validateSceneCalibration(calibration, fresh)!
  expect(result.normalizedRms).toBeCloseTo(Math.sqrt(0.08 ** 2 / 5))
  expect(result.pixelRms).toBeCloseTo(Math.sqrt(64 ** 2 / 5))
  expect(result.maxNormalizedError).toBeCloseTo(0.08)
  expect(result.maxPixelError).toBeCloseTo(64)
  expect(result.pairs).toBe(82)
  expect(result.passed).toBe(false)
  fresh[1].pairs[0].width = NaN
  expect(validateSceneCalibration(calibration, fresh)).toBeNull()
})
