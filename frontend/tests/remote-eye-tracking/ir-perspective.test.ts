import { expect, test } from "bun:test"
import {
  createAdaptiveCalibration,
  createHeadCalibration,
  finishAdaptiveCapture,
} from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration"
import {
  CALIBRATION_TARGETS,
  fitPersonalizedCalibration,
  predictRemoteGaze,
} from "../../apps/web/src/features/remote-eye-tracking/calibration"
import { isRemoteCalibration } from "../../apps/web/src/features/remote-eye-tracking/calibration-profile-adapter"
import {
  collectRemoteHeadHold,
  REMOTE_HEAD_TARGETS,
} from "../../apps/web/src/features/remote-eye-tracking/head-motion-calibration"
import { fitJointRemoteMotion } from "../../apps/web/src/features/remote-eye-tracking/joint-motion-calibration"
import {
  IR_PERSPECTIVE_MIN_SCALES,
  irPerspectiveFeatures,
  transformIrEyeSpheres,
  inferIrSphereTarget,
  fitIrSphereModel,
  buildIrRigidFrame,
  projectIrEyeSpheres,
} from "../../apps/web/src/features/remote-eye-tracking/ir-perspective"
import type {
  IrRigidFrame,
  IrSphereModel,
  IrSphereSample,
  IrSphereCalibrationDiagnostic,
} from "../../apps/web/src/features/remote-eye-tracking/ir-face-features.types"
import { rotateHeadVector } from "../../apps/web/src/features/eye-tracking/head-tracking/head-geometry"
import { measureEyeMovement } from "../../apps/web/src/features/remote-eye-tracking/tracking-vectors"
import type {
  CalibrationSample,
  Point,
  RemoteObservation,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import type { RgbFaceGeometry } from "../../apps/web/src/features/remote-eye-tracking/rgb-features.types"

const sphereModel: IrSphereModel = {
  version: "ir-rigid-spheres-v2",
  center: [0.12, 2.7, 2.4],
  separation: 6.35,
  radii: [1.18, 1.22],
  visualOffsets: [
    [0.06, -0.025],
    [-0.05, -0.02],
  ],
  screenCenter: [0.8, 6, 1.4],
  screenRotation: [0.03, -0.04, 0.02],
  screenWidth: 45,
  screenAspect: 1.6,
}

function rigidFrame(yaw = 0, pitch = 0, roll = 0): IrRigidFrame {
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw)
  const cp = Math.cos(pitch),
    sp = Math.sin(pitch)
  const cr = Math.cos(roll),
    sr = Math.sin(roll)
  return {
    rotation: [
      [cr * cy, cr * sy * sp - sr * cp, cr * sy * cp + sr * sp],
      [sr * cy, sr * sy * sp + cr * cp, sr * sy * cp - cr * sp],
      [-sy, cy * sp, cy * cp],
    ],
    translation: [1.3, -2.2, -45],
    intrinsics: { fx: 590, fy: 590, cx: 640, cy: 360 },
  }
}

// Independent forward fixture: gaze at one shared screen point, apply each
// eye's personal visual-to-optical rotation, then project its pupil to pixels.
function spherePixels(target: Point, frame: IrRigidFrame) {
  const apply = (r: number[][], p: number[]) =>
    r.map((row) => row.reduce((n, v, i) => n + v * p[i]!, 0))
  const screenR = rigidFrame(
    sphereModel.screenRotation[1],
    sphereModel.screenRotation[0],
    sphereModel.screenRotation[2]
  ).rotation
  const surface = apply(screenR, [
    -(target[0] - 0.5) * sphereModel.screenWidth,
    (-(target[1] - 0.5) * sphereModel.screenWidth) / sphereModel.screenAspect,
    0,
  ]).map((v, i) => v + sphereModel.screenCenter[i]!)
  return [0, 1].map((eye) => {
    const local = [...sphereModel.center]
    local[0]! += (eye === 0 ? -0.5 : 0.5) * sphereModel.separation
    const origin = apply(frame.rotation, local).map(
      (v, i) => v + frame.translation[i]!
    )
    const delta = surface.map((v, i) => v - origin[i]!)
    const length = Math.hypot(...delta)
    const direction = delta.map((v) => v / length)
    const head = frame.rotation[0]!.map((_, j) =>
      frame.rotation.reduce((n, row, i) => n + row[j]! * direction[i]!, 0)
    )
    const [yaw, pitch] = sphereModel.visualOffsets[eye]!
    const opticalR = rigidFrame(yaw, pitch).rotation
    const optical = apply(frame.rotation, apply(opticalR, head))
    const pupil = origin.map(
      (v, i) => v + sphereModel.radii[eye]! * optical[i]!
    )
    const k = frame.intrinsics
    return {
      center: [
        k.cx + (k.fx * pupil[0]!) / -pupil[2]!,
        k.cy - (k.fy * pupil[1]!) / -pupil[2]!,
      ] as Point,
      confidence: 0.99,
    }
  }) as [
    { center: Point; confidence: number },
    { center: Point; confidence: number },
  ]
}

test("one rigid head transform preserves eye separation and radii under combined movement", () => {
  const original = structuredClone(sphereModel)
  for (const yaw of [-0.7, 0, 0.7])
    for (const pitch of [-0.35, 0.35])
      for (const roll of [-0.3, 0.3]) {
        const frame = rigidFrame(yaw, pitch, roll)
        const spheres = transformIrEyeSpheres(sphereModel, frame)
        expect(spheres).not.toBeNull()
        expect(
          Math.hypot(
            ...spheres![0].center.map((v, i) => v - spheres![1].center[i]!)
          )
        ).toBeCloseTo(sphereModel.separation, 10)
        expect(spheres!.map((s) => s.radius)).toEqual(sphereModel.radii)
      }
  expect(sphereModel).toEqual(original)
})

test("a head scale, shear or reflection cannot change the calibrated eye-center distance", () => {
  for (const rotation of [
    [
      [1.01, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [1, 0.1, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  ]) {
    expect(
      transformIrEyeSpheres(sphereModel, { ...rigidFrame(), rotation })
    ).toBeNull()
  }
})

test("native rotation roundoff cannot stretch the fixed eye baseline", () => {
  const frame = rigidFrame(0.3, -0.2, 0.1)
  frame.rotation.forEach((row) => {
    row[0]! *= 1.00002
  })
  const spheres = transformIrEyeSpheres(sphereModel, frame)
  expect(spheres).not.toBeNull()
  expect(
    Math.hypot(...spheres![0].center.map((v, i) => v - spheres![1].center[i]!))
  ).toBeCloseTo(sphereModel.separation, 12)
})

test("projected sphere silhouettes are tangent to the calibrated globes off axis", () => {
  const frame = rigidFrame(0.3, -0.2, 0.1)
  frame.translation = [3, -4, -35]
  const spheres = transformIrEyeSpheres(sphereModel, frame)!
  const projected = projectIrEyeSpheres(sphereModel, frame)
  expect(projected).not.toBeNull()
  projected!.forEach((projection, eye) =>
    projection.outline.forEach((point) => {
      const k = frame.intrinsics,
        ray = [(point[0] - k.cx) / k.fx, -(point[1] - k.cy) / k.fy, -1],
        center = spheres[eye]!.center
      const dot = ray.reduce((sum, v, i) => sum + v * center[i]!, 0)
      const distanceSquared =
        center.reduce((sum, v) => sum + v * v, 0) -
        (dot * dot) / ray.reduce((sum, v) => sum + v * v, 0)
      expect(distanceSquared).toBeCloseTo(spheres[eye]!.radius ** 2, 8)
    })
  )
  expect(
    projectIrEyeSpheres(sphereModel, { ...frame, translation: [0, 0, -1] })
  ).toBeNull()
})

test("binocular sphere inference recovers a common target through head rotation and translation", () => {
  for (const target of [
    [0.1, 0.1],
    [0.9, 0.1],
    [0.9, 0.9],
    [0.1, 0.9],
    [0.5, 0.5],
  ] as Point[])
    for (const yaw of [-0.5, 0, 0.5]) {
      const frame = rigidFrame(yaw, 0.15, -0.12)
      frame.translation[0] += yaw * 4
      frame.translation[2] += yaw * 8
      const prediction = inferIrSphereTarget(
        sphereModel,
        frame,
        spherePixels(target, frame)
      )
      expect(prediction).not.toBeNull()
      expect(
        Math.hypot(
          prediction!.point[0] - target[0],
          prediction!.point[1] - target[1]
        )
      ).toBeLessThan(0.0001)
      expect(prediction!.eyesUsed).toBe(2)
    }
})

test("the stronger eye can constrain gaze without inventing a measured pupil in the missing eye", () => {
  const frame = rigidFrame(0.2, -0.1, 0.1),
    target: Point = [0.8, 0.3]
  const pupils = spherePixels(target, frame)
  const before = structuredClone(pupils)
  const prediction = inferIrSphereTarget(sphereModel, frame, [pupils[0], null])
  expect(prediction).not.toBeNull()
  expect(prediction!.eyesUsed).toBe(1)
  expect(
    Math.hypot(
      prediction!.point[0] - target[0],
      prediction!.point[1] - target[1]
    )
  ).toBeLessThan(0.0001)
  expect(pupils).toEqual(before)
  expect(inferIrSphereTarget(sphereModel, frame, [null, null])).toBeNull()
})

function sphereTraining(stationary = false): IrSphereSample[] {
  return CALIBRATION_TARGETS.flatMap((target, targetId) =>
    Array.from({ length: 6 }, (_, index) => {
      const frame = stationary
        ? rigidFrame()
        : rigidFrame(
            0.35 * Math.sin(index * 1.7 + targetId),
            0.25 * Math.cos(index * 2.1 + targetId),
            0.15 * Math.sin(index + targetId)
          )
      if (!stationary) {
        frame.translation = [
          2 * Math.cos(index + targetId),
          -1 + 2 * Math.sin(index * 2 + targetId),
          -40 + 5 * Math.sin(index * 1.5 + targetId),
        ]
      }
      return { frame, pupils: spherePixels(target, frame), target }
    })
  )
}

function sphereReading(
  target: Point,
  index: number,
  frame = rigidFrame()
): RemoteObservation {
  const yaw = Math.asin(-frame.rotation[2]![0]!),
    pitch = Math.atan2(frame.rotation[2]![1]!, frame.rotation[2]![2]!)
  const observation = reading(target, index)
  observation.cameraOcularOffsets = [
    (0.5 - target[0]) * 0.12 + yaw * 0.12,
    (target[1] - 0.5) * 0.08 + pitch * 0.1,
    (0.5 - target[0]) * 0.12 + yaw * 0.12,
    (target[1] - 0.5) * 0.08 + pitch * 0.1,
  ]
  observation.pose = {
    ...observation.pose!,
    yaw,
    pitch,
    roll: Math.atan2(frame.rotation[1]![0]!, frame.rotation[0]![0]!),
    scale: (0.22 * 45) / -frame.translation[2],
    x: 0.5 + frame.translation[0] * 0.01,
    y: 0.5 - frame.translation[1] * 0.01,
  }
  observation.binocularGeometry = {
    version: "ir-rigid-head-v2",
    headConfidence: 0.94,
    frame,
    pupils: spherePixels(target, frame),
  }
  return observation
}

function sphereGrid(): CalibrationSample[] {
  return CALIBRATION_TARGETS.flatMap((target, targetId) =>
    Array.from({ length: 12 }, (_, i) => ({
      target,
      targetId,
      observation: sphereReading(target, targetId * 12 + i),
    }))
  )
}

function sphereMotion(
  target: Point,
  targetId: number,
  length = 120
): CalibrationSample[] {
  return Array.from({ length }, (_, i) => {
    const frame = rigidFrame(
      0.35 * Math.sin(i * 0.37),
      0.25 * Math.cos(i * 0.43),
      0.12 * Math.sin(i * 0.51)
    )
    frame.translation = [
      2 * Math.cos(i * 0.27),
      -1 + 2 * Math.sin(i * 0.39),
      -45 + 4 * Math.sin(i * 0.33),
    ]
    const observation = sphereReading(target, 200 + targetId * 200 + i, frame)
    observation.timestamp = 20000 + targetId * 24000 + i * 120
    return {
      target,
      targetId,
      observation,
    }
  })
}

test("the existing head-calibration pass activates and serializes a validated rigid binocular model", () => {
  const grid = sphereGrid()
  const baseline = fitPersonalizedCalibration(
    "ir",
    grid,
    "binocular-perspective"
  )!
  expect(baseline).not.toBeNull()
  const head = sphereMotion([0.5, 0.5], 0)
  let diagnostic: IrSphereCalibrationDiagnostic | null = null
  const fitted = fitJointRemoteMotion(
    baseline,
    grid,
    head,
    sphereModel.screenAspect,
    (value) => {
      diagnostic = value
    }
  )
  expect(fitted?.sphereModel).toBeDefined()
  expect(diagnostic).toMatchObject({ status: "accepted", stage: "final-fit" })
  const restored = JSON.parse(JSON.stringify(fitted))
  expect(isRemoteCalibration(restored)).toBe(true)
  const frozen = structuredClone(restored.sphereModel)
  for (const yaw of [-0.3, 0.3])
    for (const target of [
      [0.2, 0.3],
      [0.8, 0.7],
    ] as Point[]) {
      const observation = sphereReading(
        target,
        500,
        rigidFrame(yaw, -0.18, 0.1)
      )
      const point = predictRemoteGaze(restored, observation)
      expect(point).not.toBeNull()
      expect(
        Math.hypot(point![0] - target[0], point![1] - target[1])
      ).toBeLessThan(0.015)
      expect(
        predictRemoteGaze(restored, {
          ...observation,
          binocularGeometry: undefined,
        })
      ).toBeNull()
      expect(
        predictRemoteGaze(restored, { ...observation, source: "video" })
      ).toBeNull()
      const oldReference = structuredClone(observation)
      Object.assign(oldReference.binocularGeometry!, {
        version: "ir-rigid-head-v1",
      })
      expect(predictRemoteGaze(restored, oldReference)).toBeNull()
      const partial = structuredClone(observation)
      partial.binocularGeometry!.pupils[1] = null
      partial.feature = null
      partial.featureVersion = undefined
      partial.reason = "Pupil not clear. Move closer or adjust IR lighting."
      partial.quality = 0
      const monocular = predictRemoteGaze(restored, partial)
      expect(monocular).not.toBeNull()
      expect(
        Math.hypot(monocular![0] - target[0], monocular![1] - target[1])
      ).toBeLessThan(0.015)
      partial.binocularGeometry!.headConfidence = 0
      expect(predictRemoteGaze(restored, partial)).toBeNull()
      const invalid = structuredClone(observation)
      invalid.binocularGeometry!.frame.rotation[0]![0]! *= 1.1
      expect(predictRemoteGaze(restored, invalid)).toBeNull()
    }
  expect(restored.sphereModel).toEqual(frozen)
  for (const invalid of [
    { ...frozen, separation: -1 },
    { ...frozen, radii: [9, 9] },
    { ...frozen, screenWidth: NaN },
    { ...frozen, version: "old" },
    { ...frozen, version: "ir-rigid-spheres-v1" },
    { ...frozen, unknown: 1 },
  ]) {
    expect(isRemoteCalibration({ ...restored, sphereModel: invalid })).toBe(
      false
    )
  }
  const oldHead = REMOTE_HEAD_TARGETS.flatMap((target, targetId) =>
    sphereMotion(target, targetId)
  )
  for (const sample of oldHead) {
    Object.assign(sample.observation.binocularGeometry!, {
      version: "ir-rigid-head-v1",
    })
  }
  const rejected = finishAdaptiveCapture(
    createHeadCalibration(baseline, grid),
    oldHead,
    { width: 1600, height: 1000 }
  )
  expect(rejected.phase).toBe("complete")
  expect(rejected.result?.model.sphereModel).toBeUndefined()
  expect(rejected.result?.sphereDiagnostic).toMatchObject({
    status: "head-reference-unavailable",
  })
})

test("a five-target hold can activate spheres and measures motion error across all targets", () => {
  const grid = sphereGrid()
  const baseline = fitPersonalizedCalibration(
    "ir",
    grid,
    "binocular-perspective"
  )!
  const holds = REMOTE_HEAD_TARGETS.map((target, targetId) =>
    sphereMotion(target, targetId, 104 + 4 * targetId)
  )
  for (const sample of holds.slice(1).flat()) {
    const [x, y] = sample.target
    const geometry = sample.observation.binocularGeometry!
    geometry.pupils = spherePixels([x + 0.01, y], geometry.frame)
  }
  const motion = holds.flat()
  const completed = finishAdaptiveCapture(
    createHeadCalibration(baseline, grid),
    motion,
    { width: 1600, height: 1000 }
  )
  const fitted = completed.result?.model
  expect(fitted?.sphereModel).toBeDefined()
  expect(completed.result?.sphereDiagnostic).toMatchObject({
    status: "accepted",
    stage: "final-fit",
  })
  expect(fitted!.motionFit?.sampleCount).toBe(motion.length)
  expect(fitted!.motionFit!.motionRms).toBeCloseTo(Math.sqrt(4 / 5) * 0.01, 4)
  const baselineError = holds.reduce((sum, hold) => {
    const squared = hold.reduce((total, sample) => {
      const prediction = predictRemoteGaze(baseline, sample.observation)!
      return (
        total +
        (prediction[0] - sample.target[0]) ** 2 +
        (prediction[1] - sample.target[1]) ** 2
      )
    }, 0)
    return sum + squared / hold.length
  }, 0)
  expect(fitted!.motionFit?.baselineMotionRms).toBeCloseTo(
    Math.sqrt(baselineError / holds.length),
    9
  )
})

test("sphere fitting rejects a peripheral block that harms gaze while the center remains accurate", () => {
  const grid = sphereGrid()
  const baseline = fitPersonalizedCalibration(
    "ir",
    grid,
    "binocular-perspective"
  )!
  const motion = REMOTE_HEAD_TARGETS.flatMap((target, targetId) => {
    const hold = sphereMotion(target, targetId)
    if (targetId !== 1) {
      return hold
    }
    return hold.map((sample, index) => {
      if (index < 30 || index >= 60) {
        return sample
      }
      // A brief steady pose matches the baseline's training data, while
      // a biased pupil measurement affects only the sphere prediction.
      const observation = sphereReading(target, index)
      observation.timestamp = sample.observation.timestamp
      const geometry = observation.binocularGeometry!
      geometry.pupils = spherePixels(
        [target[0] + 0.015, target[1]],
        geometry.frame
      )
      const prediction = predictRemoteGaze(baseline, observation)!
      expect(
        Math.hypot(prediction[0] - target[0], prediction[1] - target[1])
      ).toBeLessThan(0.002)
      return { ...sample, observation }
    })
  })
  const diagnostics: IrSphereCalibrationDiagnostic[] = []
  const fitted = fitJointRemoteMotion(
    baseline,
    grid,
    motion,
    sphereModel.screenAspect,
    (diagnostic) => diagnostics.push(diagnostic)
  )
  expect(fitted?.sphereModel).toBeUndefined()
  expect(diagnostics.at(-1)).toMatchObject({
    status: "motion-validation",
    stage: "motion-fold",
  })
  expect(diagnostics.at(-1)!.motionScreenRms).toBeCloseTo(0.015, 3)
})

test("a five-target retry retains an existing accurate sphere model", () => {
  const grid = sphereGrid()
  const baseline = fitPersonalizedCalibration(
    "ir",
    grid,
    "binocular-perspective"
  )!
  const previous = { ...baseline, sphereModel }
  const motion = REMOTE_HEAD_TARGETS.flatMap((target, targetId) =>
    sphereMotion(target, targetId)
  )
  const completed = finishAdaptiveCapture(
    createHeadCalibration(previous, grid),
    motion,
    { width: 1600, height: 1000 }
  )
  expect(completed.result?.sphereDiagnostic).toMatchObject({
    status: "no-motion-improvement",
  })
  expect(completed.result?.model).toBe(previous)
  expect(completed.result?.headCorrectionUpdated).toBe(false)
})

test("calibration learns fixed spherical geometry from targets and head motion without manual distances", () => {
  const model = fitIrSphereModel(sphereTraining(), sphereModel.screenAspect)
  expect(model).not.toBeNull()
  for (const target of [
    [0.18, 0.25],
    [0.82, 0.72],
    [0.5, 0.5],
  ] as Point[])
    for (const yaw of [-0.4, 0.4]) {
      const frame = rigidFrame(yaw, -0.2, 0.1)
      frame.translation = [-1.5, 1.3, -42]
      const prediction = inferIrSphereTarget(
        model!,
        frame,
        spherePixels(target, frame)
      )
      expect(prediction).not.toBeNull()
      expect(
        Math.hypot(
          prediction!.point[0] - target[0],
          prediction!.point[1] - target[1]
        )
      ).toBeLessThan(0.01)
    }
})

test("a stationary head reports why spherical calibration cannot activate", () => {
  let diagnostic: IrSphereCalibrationDiagnostic | null = null
  expect(
    fitIrSphereModel(
      sphereTraining(true),
      sphereModel.screenAspect,
      [],
      (value) => {
        diagnostic = value
      }
    )
  ).toBeNull()
  expect(diagnostic).toMatchObject({ status: "insufficient-motion" })
})

test("subpixel measurement noise remains bounded on unseen gaze locations and head poses", () => {
  const samples = sphereTraining()
  samples.forEach((sample, index) =>
    sample.pupils.forEach((pupil, eye) => {
      pupil.center[0] += 0.1 * Math.sin(index * 1.73 + eye)
      pupil.center[1] += 0.1 * Math.cos(index * 2.31 + eye)
    })
  )
  const model = fitIrSphereModel(samples, sphereModel.screenAspect)
  expect(model).not.toBeNull()
  for (const target of [
    [0.18, 0.25],
    [0.82, 0.72],
    [0.5, 0.5],
  ] as Point[])
    for (const yaw of [-0.3, 0.3]) {
      const frame = rigidFrame(yaw, -0.18, 0.1)
      const point = inferIrSphereTarget(
        model!,
        frame,
        spherePixels(target, frame)
      )?.point
      expect(point).toBeDefined()
      expect(
        Math.hypot(point![0] - target[0], point![1] - target[1])
      ).toBeLessThan(0.025)
    }
})

test("small pose noise and pupil noise cannot masquerade as a geometric calibration", () => {
  const samples = sphereTraining(true)
  samples.forEach((sample, i) => {
    sample.frame = rigidFrame(
      0.001 * Math.sin(i),
      0.001 * Math.cos(i),
      0.001 * Math.sin(i * 2)
    )
    sample.pupils = spherePixels(sample.target, sample.frame)
    sample.pupils.forEach((pupil, eye) => {
      pupil.center[0] += 0.2 * Math.sin(i * 1.7 + eye)
      pupil.center[1] += 0.2 * Math.cos(i * 1.3 + eye)
    })
  })
  expect(fitIrSphereModel(samples, sphereModel.screenAspect)).toBeNull()
})

test("an unlabeled fixed fixation can identify geometry while its screen position stays unknown", () => {
  const known = sphereTraining(true).filter(
    (s) => s.target[0] !== 0.5 || s.target[1] !== 0.5
  )
  const unknownTarget: Point = [0.35, 0.8]
  const hold = sphereTraining().map((s) => ({
    frame: s.frame,
    pupils: spherePixels(unknownTarget, s.frame),
  }))
  const fitted = fitIrSphereModel(known, sphereModel.screenAspect, hold)
  expect(fitted).not.toBeNull()
  const frame = rigidFrame(0.25, -0.2, 0.13)
  const prediction = inferIrSphereTarget(
    fitted!,
    frame,
    spherePixels([0.5, 0.5], frame)
  )
  expect(prediction).not.toBeNull()
  expect(
    Math.hypot(prediction!.point[0] - 0.5, prediction!.point[1] - 0.5)
  ).toBeLessThan(0.01)
})

test("a geometric fit must explain head-hold frames omitted from its optimization subset", () => {
  const grid = sphereTraining(true)
  const hold = Array.from({ length: 120 }, (_, i) => {
    const frame = rigidFrame(
      0.35 * Math.sin(i * 0.37),
      0.25 * Math.cos(i * 0.43),
      0.12 * Math.sin(i * 0.51)
    )
    return {
      frame,
      pupils: spherePixels(i % 10 === 0 ? [0.5, 0.5] : [0.1, 0.9], frame),
    }
  })
  expect(fitIrSphereModel(grid, sphereModel.screenAspect, hold)).toBeNull()
})

test("all-frame spatial and motion error gates are invariant to camera resampling", () => {
  for (const corrupted of ["spatial", "motion"]) {
    for (const error of [0.6, 4]) {
      for (const scale of [0.25, 4]) {
        const grid = sphereTraining(true).flatMap((s) => [
          s,
          structuredClone(s),
        ])
        const hold = Array.from({ length: 120 }, (_, i) => {
          const frame = rigidFrame(
            0.35 * Math.sin(i * 0.37),
            0.25 * Math.cos(i * 0.43),
            0.12 * Math.sin(i * 0.51)
          )
          return { frame, pupils: spherePixels([0.5, 0.5], frame) }
        })
        // Optimization sees exact samples; its omitted frames must still obey
        // the same angular residual gate at either resolution and unequal fx/fy.
        for (const [index, sample] of (corrupted === "spatial"
          ? grid
          : hold
        ).entries()) {
          if (corrupted === "spatial" ? index % 2 === 1 : index % 10 !== 0) {
            for (const pupil of sample.pupils) {
              pupil.center[0] += error
              pupil.center[1] -= error
            }
          }
        }
        for (const sample of [...grid, ...hold]) {
          sample.frame = structuredClone(sample.frame)
          sample.frame.intrinsics.fx *= scale
          sample.frame.intrinsics.cx *= scale
          sample.frame.intrinsics.fy *= scale * 1.3
          sample.frame.intrinsics.cy *= scale * 1.3
          for (const pupil of sample.pupils) {
            pupil.center = [
              pupil.center[0] * scale,
              pupil.center[1] * scale * 1.3,
            ]
          }
        }
        const model = fitIrSphereModel(grid, sphereModel.screenAspect, hold)
        if (error === 4) {
          expect(model).toBeNull()
        } else {
          expect(model).not.toBeNull()
        }
      }
    }
  }
})

test("contradictory confident eyes fail the joint fit rather than being forced to converge", () => {
  const frame = rigidFrame(),
    first = spherePixels([0.1, 0.1], frame),
    second = spherePixels([0.9, 0.9], frame)
  expect(
    inferIrSphereTarget(sphereModel, frame, [first[0], second[1]])
  ).toBeNull()
})

test("low-confidence pupil errors have less influence than fresh strong eye evidence", () => {
  const frame = rigidFrame(0.1, -0.1, 0.1),
    target: Point = [0.7, 0.3],
    pupils = spherePixels(target, frame)
  pupils[1] = {
    center: [pupils[1].center[0] + 5, pupils[1].center[1] - 4],
    confidence: 0.25,
  }
  const prediction = inferIrSphereTarget(sphereModel, frame, pupils)
  expect(prediction).not.toBeNull()
  expect(
    Math.hypot(
      prediction!.point[0] - target[0],
      prediction!.point[1] - target[1]
    )
  ).toBeLessThan(0.01)
})

test("binocular disagreement has the same acceptance and error at every camera resolution", () => {
  for (const error of [3, 10]) {
    let referenceError: number | undefined
    for (const scale of [1, 0.25, 4]) {
      const frame = rigidFrame(0.1, -0.1, 0.1)
      const pupils = spherePixels([0.7, 0.3], frame)
      pupils[1].center[1] += error
      for (const key of ["fx", "fy", "cx", "cy"] as const)
        frame.intrinsics[key] *= scale
      for (const pupil of pupils)
        pupil.center = pupil.center.map((v) => v * scale) as Point
      const prediction = inferIrSphereTarget(sphereModel, frame, pupils)
      if (error === 10) {
        expect(prediction).toBeNull()
      } else {
        expect(prediction).not.toBeNull()
        referenceError ??= prediction!.reprojectionError
        expect(prediction!.reprojectionError).toBeCloseTo(referenceError, 5)
      }
    }
  }
})

test("rigid head geometry keeps native translation when individual face landmarks jitter", () => {
  const frame = rigidFrame(0.2, -0.1, 0.1)
  const landmarks = Array.from({ length: 478 }, () => [640, 360] as Point)
  const anchors: [[number, number, number], number][] = [
    [[0, 2.473255, 5.788627], 6],
    [[0, 4.885979, 5.385258], 9],
    [[0, -0.46317, 7.58658], 4],
  ]
  const f = 720 / (2 * Math.tan((63 * Math.PI) / 360))
  for (const [point, index] of anchors) {
    const projected = frame.rotation.map(
      (row, i) =>
        row.reduce((n, v, j) => n + v * point[j]!, 0) + frame.translation[i]!
    )
    landmarks[index] = [
      640 + (f * projected[0]!) / -projected[2]!,
      360 - (f * projected[1]!) / -projected[2]!,
    ]
  }
  const geometry = {
    rotation: frame.rotation,
    translation: frame.translation,
    landmarks,
  } as RgbFaceGeometry
  const first = buildIrRigidFrame(geometry, 1280, 720)
  expect(first).not.toBeNull()
  expect(first!.translation[0]).toBeCloseTo(frame.translation[0], 8)
  expect(first!.translation[1]).toBeCloseTo(frame.translation[1], 8)
  for (const index of [33, 133, 362, 263])
    landmarks[index] = [200 + index, 100 + index * 0.5]
  expect(buildIrRigidFrame(geometry, 1280, 720)).toEqual(first)
  // A canonical nose is not the user's exact nose. Replacing native tX/tY
  // with three independently back-projected landmarks makes the whole skull
  // slide as their inferred depth or image positions change with head rotation.
  for (const index of [6, 9, 4]) {
    landmarks[index]![0] += 5
    landmarks[index]![1] -= 8
  }
  expect(buildIrRigidFrame(geometry, 1280, 720)).toEqual(first)
  expect(first!.translation).toEqual(geometry.translation!)
  expect(first!.translation).not.toBe(geometry.translation!)
  expect(
    buildIrRigidFrame({ ...geometry, translation: undefined }, 1280, 720)
  ).toBeNull()
})

function reading(
  target: Point,
  index: number,
  roll = 0,
  headX = 0
): RemoteObservation {
  const noise = 0.0003 * Math.sin(index * 1.7)
  const camera: Point = [
    (0.5 - target[0]) * 0.12 - 8 * noise,
    (target[1] - 0.5) * 0.08,
  ]
  const local: Point = [
    camera[0] * Math.cos(roll) + camera[1] * Math.sin(roll),
    -camera[0] * Math.sin(roll) + camera[1] * Math.cos(roll),
  ]
  return {
    timestamp: 1000 + index * 100,
    width: 1280,
    height: 720,
    featureVersion: "ir-camera-axes-v2",
    feature: [
      ...local,
      ...local,
      ...camera,
      ...camera,
      0,
      0,
      roll,
      noise + headX,
      0,
      Math.log(0.15),
    ],
    cameraOcularOffsets: [...camera, ...camera],
    quality: 0.9,
    reason: null,
    pose: {
      kind: "face",
      yaw: 0,
      pitch: 0,
      roll,
      x: 0.5 + noise + headX,
      y: 0.5,
      scale: 0.15,
    },
    basePoint: null,
    faceBox: null,
    eyes: [],
    method: "Synthetic binocular IR measurements",
    processingMs: 1,
  }
}

function samples(): CalibrationSample[] {
  return CALIBRATION_TARGETS.flatMap((target, targetId) =>
    Array.from({ length: 24 }, (_, index) => ({
      target,
      targetId,
      observation: reading(target, targetId * 24 + index),
    }))
  )
}

/** Independent weak-perspective projection; lengths are millimeters, not fitted features. */
function projectedReading(
  target: Point,
  index: number,
  yaw = 0,
  pitch = 0,
  roll = 0,
  distance = 600,
  translation: Point = [0, 0]
): RemoteObservation {
  const rotate = ([x, y, z]: number[]): number[] => {
    const py = Math.cos(pitch) * y - Math.sin(pitch) * z
    const pz = Math.sin(pitch) * y + Math.cos(pitch) * z
    const yx = Math.cos(yaw) * x + Math.sin(yaw) * pz
    return [
      Math.cos(roll) * yx - Math.sin(roll) * py,
      Math.sin(roll) * yx + Math.cos(roll) * py,
      -Math.sin(yaw) * x + Math.cos(yaw) * pz,
    ]
  }
  const project = ([x, y]: number[]): Point => [
    640 + (800 * x) / distance,
    360 - (800 * y) / distance,
  ]
  const landmarks: Point[] = Array.from({ length: 478 }, () => [640, 360])
  const movements = [-32.5, 32.5].map((center, eye) => {
    const globe = rotate([center, 0, 0])
    globe[0]! += translation[0]
    globe[1]! += translation[1]
    const corners = [33, 133, 362, 263].slice(eye * 2, eye * 2 + 2)
    for (const [index, offset] of [-15, 15].entries()) {
      const corner = rotate([center + offset, 0, 10])
      corner[0]! += translation[0]
      corner[1]! += translation[1]
      landmarks[corners[index]!] = project(corner)
    }
    // Small-angle gaze towards a 500 x 300 mm screen from each eye center.
    const pupil = project([
      globe[0]! + (12 * (500 * (target[0] - 0.5) - globe[0]!)) / distance,
      globe[1]! + (12 * (-300 * (target[1] - 0.5) - globe[1]!)) / distance,
    ])
    return measureEyeMovement(landmarks, eye, pupil, "ir-pupil")!
  })
  const [right, left] = movements
  const camera = [...right!.camera, ...left!.camera]
  const x = (right!.origin[0] + left!.origin[0]) / 2560
  const y = (right!.origin[1] + left!.origin[1]) / 1440
  const scale =
    Math.hypot(
      right!.origin[0] - left!.origin[0],
      right!.origin[1] - left!.origin[1]
    ) / 1280
  return {
    ...reading(target, index),
    feature: [
      ...right!.local,
      ...left!.local,
      ...camera,
      yaw,
      pitch,
      roll,
      x - 0.5,
      y - 0.5,
      Math.log(scale),
    ],
    cameraOcularOffsets: camera,
    pose: { kind: "face", yaw, pitch, roll, x, y, scale },
    method: "Projected rigid eye geometry",
  }
}

test("IR head calibration preserves peripheral gaze through combined rotation, translation, and distance changes", () => {
  const grid = CALIBRATION_TARGETS.flatMap((target, targetId) =>
    Array.from({ length: 24 }, (_, index) => ({
      target,
      targetId,
      observation: projectedReading(target, targetId * 24 + index),
    }))
  )
  const baseline = fitPersonalizedCalibration(
    "ir",
    grid,
    "binocular-perspective"
  )!
  const head: CalibrationSample[] = Array.from({ length: 180 }, (_, index) => ({
    target: [0.5, 0.5],
    targetId: 0,
    observation: projectedReading(
      [0.5, 0.5],
      300 + index,
      0.5 * Math.sin(index * 0.13),
      0.3 * Math.cos(index * 0.19),
      0.2 * Math.sin(index * 0.23),
      600 + 80 * Math.sin(index * 0.17),
      [35 * Math.cos(index * 0.29), 25 * Math.sin(index * 0.31)]
    ),
  }))
  const fitted = fitJointRemoteMotion(baseline, grid, head)
  expect(fitted).not.toBeNull()
  for (const yaw of [-0.65, -0.4, 0, 0.4, 0.65]) {
    for (const distance of [500, 600, 700]) {
      for (const translation of [
        [-25, 20],
        [0, 0],
        [25, -20],
      ] as Point[]) {
        for (const target of [
          [0.14, 0.14],
          [0.86, 0.86],
          [0.14, 0.86],
          [0.86, 0.14],
          [0.5, 0.5],
        ] as Point[]) {
          const point = predictRemoteGaze(
            fitted!,
            projectedReading(target, 600, yaw, 0.2, 0.2, distance, translation)
          )!
          expect(
            Math.hypot(point[0] - target[0], point[1] - target[1])
          ).toBeLessThan(0.02)
        }
      }
    }
  }
})

test("new full-face IR calibration uses a versioned camera-perspective readout that survives pure roll", () => {
  const state = finishAdaptiveCapture(
    createAdaptiveCalibration("ir", false),
    samples(),
    { width: 1920, height: 1080 }
  )
  const model = state.result?.model
  expect(model).toBeDefined()
  expect(model!.inputKind).toBe("binocular-perspective")
  const target: Point = [0.86, 0.14]
  const neutral = predictRemoteGaze(model!, reading(target, 400))!
  for (const roll of [-0.52, -0.1, 0.1, 0.52]) {
    const rolled = predictRemoteGaze(model!, reading(target, 400, roll))!
    expect(rolled[0]).toBeCloseTo(neutral[0], 9)
    expect(rolled[1]).toBeCloseTo(neutral[1], 9)
  }
  expect(isRemoteCalibration(JSON.parse(JSON.stringify(model)))).toBe(true)
  expect(model!.representationVersion).toBe("binocular-perspective-v2")
  const oldGeometry = {
    ...model!,
    representationVersion: "binocular-perspective-v1",
  }
  expect(isRemoteCalibration(oldGeometry)).toBe(false)
  expect(predictRemoteGaze(oldGeometry, reading(target, 400))).toBeNull()
})

test("IR head-position noise cannot create an enormous unobserved translation gain", () => {
  const model = fitPersonalizedCalibration(
    "ir",
    samples(),
    "binocular-perspective"
  )
  expect(model).not.toBeNull()
  for (const headX of [-0.06, 0, 0.06]) {
    const point = predictRemoteGaze(model!, reading([0.5, 0.5], 400, 0, headX))!
    expect(point.every(Number.isFinite)).toBe(true)
    expect(Math.hypot(point[0] - 0.5, point[1] - 0.5)).toBeLessThan(0.25)
  }
  const outside = predictRemoteGaze(model!, reading([1.2, 0.5], 400))!
  expect(outside[0]).toBeGreaterThan(1)
})

test("IR motion holds retain continuous valid measurements despite intermittent pupil loss", () => {
  const model = fitPersonalizedCalibration(
    "ir",
    samples(),
    "binocular-perspective"
  )!
  const attempts: CalibrationSample[] = Array.from(
    { length: 90 },
    (_, index) => {
      const observation = reading(
        [0.5, 0.5],
        400 + index,
        0.12 * Math.sin(index / 7)
      )
      if (index % 3 === 1) {
        observation.feature = null
        observation.quality = 0
        observation.reason = "pupil-missing"
      }
      return { target: [0.5, 0.5], targetId: 0, observation }
    }
  )
  const hold = collectRemoteHeadHold(model, attempts)
  expect(hold).not.toBeNull()
  expect(hold!.samples).toHaveLength(60)
  expect(hold!.observedAxes).toEqual([2])
  expect(
    hold!.samples.every((sample) => sample.observation.reason === null)
  ).toBe(true)

  const longGap = attempts.map((sample, index) => ({
    ...sample,
    observation: {
      ...sample.observation,
      timestamp: sample.observation.timestamp + (index > 45 ? 3000 : 0),
    },
  }))
  expect(collectRemoteHeadHold(model, longGap)).toBeNull()
  expect(collectRemoteHeadHold(model, attempts.slice(0, 45))).toBeNull()
})

test("joint IR motion fitting retains perspective normalization and excludes pupil dropouts", () => {
  const spatialSamples = samples()
  const model = fitPersonalizedCalibration(
    "ir",
    spatialSamples,
    "binocular-perspective"
  )!
  const motionSamples: CalibrationSample[] = Array.from(
    { length: 150 },
    (_, index) => {
      const observation = reading([0.5, 0.5], 400 + index)
      const phase = (index * Math.PI) / 15
      observation.pose!.yaw = 0.18 * Math.sin(phase)
      observation.pose!.pitch = 0.14 * Math.cos(1.7 * phase)
      const forward = rotateHeadVector(
        [0, 0, 1],
        [observation.pose!.pitch!, observation.pose!.yaw!, 0]
      )
      observation.cameraOcularOffsets = [
        0.2 * forward[0],
        0.2 * forward[1],
        0.2 * forward[0],
        0.2 * forward[1],
      ]
      if (index % 3 === 1) {
        observation.feature = null
        observation.reason = "pupil-missing"
        observation.quality = 0
      }
      return { target: [0.5, 0.5], targetId: 0, observation }
    }
  )
  const fitted = fitJointRemoteMotion(model, spatialSamples, motionSamples)
  expect(fitted).not.toBeNull()
  expect(fitted!.motionFit!.sampleCount).toBe(100)
  expect(fitted!.inputKind).toBe("binocular-perspective")
  expect(fitted!.featureVersion).toBe(model.featureVersion)
  for (const [axis, minimum] of IR_PERSPECTIVE_MIN_SCALES.entries()) {
    expect(fitted!.featureScale[axis]!).toBeGreaterThanOrEqual(minimum)
  }
  expect(isRemoteCalibration(JSON.parse(JSON.stringify(fitted)))).toBe(true)
})

test("perspective features reject invalid or overflowing measurements", () => {
  const valid = reading([0.5, 0.5], 1)
  expect(irPerspectiveFeatures(valid)).toHaveLength(10)
  expect(
    irPerspectiveFeatures({
      ...valid,
      cameraOcularOffsets: [1e308, 1e308, 1e308, 1e308],
    })
  ).toBeNull()
  expect(
    irPerspectiveFeatures({ ...valid, cameraOcularOffsets: [NaN, 0, 0, 0] })
  ).toBeNull()
  expect(
    irPerspectiveFeatures({ ...valid, pose: { ...valid.pose!, scale: 0.001 } })
  ).toBeNull()
  expect(
    irPerspectiveFeatures({
      ...valid,
      pose: { ...valid.pose!, yaw: Math.PI / 2 },
    })
  ).toBeNull()
})
