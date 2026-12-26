import { expect, test } from "bun:test"
import type {
  Point,
  TrackingFrame,
  Vector3,
} from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type {
  Ray3D,
  RigidTransform3D,
} from "../../apps/web/src/features/eye-tracking/geometry.types"
import {
  fitWearerHold,
  measuredEyeRay,
  projectMeasuredGaze,
  validateWearerHold,
  isNewWearerFrame,
} from "../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import type { RigWearerSample } from "../../apps/web/src/features/scene-eye-tracking/rig-wearer"

const radians = Math.PI / 180
const lens = {
  width: 640,
  height: 480,
  fx: 520,
  fy: 550,
  cx: 302,
  cy: 230,
  distortion: [0.18, -0.02, 0.007, -0.004, 0.002],
}
const left: RigidTransform3D = {
  rotation: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
  translation: [-32, 0, 60],
}
const right: RigidTransform3D = { ...left, translation: [32, 0, 60] }
const rig = {
  id: "hardware",
  poses: { left, right },
  lenses: { scene: lens, left: lens, right: lens },
}
function ray(target: Vector3, x: number, offset: Point): Ray3D {
  const dx = target[0] - x
  const yaw = Math.atan2(dx, target[2]) - offset[0] * radians
  const pitch =
    Math.atan2(target[1], Math.hypot(dx, target[2])) - offset[1] * radians
  // The eye cameras face the wearer. Both origins transform to [x,0,0].
  return {
    origin: [0, 0, 60],
    direction: [
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    ],
  }
}
function hold(
  target: Vector3,
  start = 1000,
  leftOffset: Point = [3, -2],
  rightOffset: Point = [-1.5, 2.8]
): RigWearerSample[] {
  return Array.from({ length: 10 }, (_, i) => {
    const t = start + i * 120
    return {
      sceneId: t,
      eyeIds: [t, t + 3],
      sceneTimestamp: t,
      eyeTimestamps: [t - 15, t + 3],
      sampledAt: t + 32,
      target,
      rays: {
        first: ray(target, -32, leftOffset),
        second: ray(target, 32, rightOffset),
      },
    }
  })
}
function firstFit() {
  const fit = fitWearerHold(rig, hold([0, 0, 650]))
  if (!fit.ok) throw new Error(fit.reason)
  return fit.value
}
test("corrects independent per-eye pitch and yaw and validates an unseen board center using measured optics", () => {
  const fit = firstFit()
  expect(fit.model.offsetDegrees.left[0]).toBeCloseTo(3, 7)
  expect(fit.model.offsetDegrees.left[1]).toBeCloseTo(-2, 7)
  expect(fit.model.offsetDegrees.right[0]).toBeCloseTo(-1.5, 7)
  expect(fit.model.offsetDegrees.right[1]).toBeCloseTo(2.8, 7)
  const frozen = JSON.stringify(fit)
  const second = hold([140, 75, 700], 3000)
  const check = validateWearerHold(fit, second)
  if (!check.ok) throw new Error(check.reason)
  expect(check.value.passed).toBe(true)
  expect(check.value.pixelRms).toBeLessThan(1e-6)
  expect(check.value.leftAngularRmsDegrees).toBeLessThan(1e-5)
  expect(check.value.rightAngularRmsDegrees).toBeLessThan(1e-5)
  expect(check.value.targetSeparationDegrees).toBeGreaterThan(10)
  const projection = projectMeasuredGaze(fit.model, second[0]!.rays)!
  // Independent OpenCV Brown projection at x=.2, y=75/700.
  expect(projection.position[0] * 640).toBeCloseTo(406.84, 0)
  expect(projection.position[1] * 480).toBeCloseTo(289.69, 0)
  expect(projection.point[2]).toBeCloseTo(700, 6)
  expect(JSON.stringify(fit)).toBe(frozen)
})
test("blocks reused positions and held-out gaze error without moving the first correction", () => {
  const fit = firstFit()
  const before = JSON.stringify(fit)
  expect(validateWearerHold(fit, hold([0, 0, 600], 3000)).ok).toBe(false)
  expect(
    validateWearerHold(fit, hold([140, 75, 700], 3000, [8, -2], [3.5, 2.8])).ok
  ).toBe(false)
  expect(validateWearerHold(fit, hold([140, 75, 700], 1000)).ok).toBe(false)
  const horizontal = hold([140, 0, 700], 3000)
  expect(validateWearerHold(fit, horizontal).ok).toBe(true)
  expect(validateWearerHold(fit, horizontal, true).ok).toBe(false)
  expect(JSON.stringify(fit)).toBe(before)
})
test("a screen without a ruler aligns bearings, never infers depth, and checks both axes without refitting", () => {
  const screen = (target: Vector3, start: number) =>
    hold(target, start).map((sample) => ({
      ...sample,
      directionOnly: true as const,
      target: sample.target.map((value) => value / 30) as Vector3,
    }))
  const result = fitWearerHold(rig, screen([0, 0, 600], 1000))
  if (!result.ok) throw new Error(result.reason)
  const original = structuredClone(result.value)
  const second = screen([120, -60, 600], 3000)
  const check = validateWearerHold(result.value, second)
  if (!check.ok) throw new Error(check.reason)
  expect(check.value.depthRelativeRms).toBeNull()
  expect(check.value.angularRmsDegrees!).toBeLessThan(0.1)
  expect(
    projectMeasuredGaze(result.value.model, second[0]!.rays)?.separation
  ).toBeNull()
  for (const wrong of [
    [120, 60, 600],
    [163, -60, 600],
    [120, -78, 600],
  ] as Vector3[]) {
    const mistaken = screen(wrong, 3000).map((sample) => ({
      ...sample,
      target: second[0]!.target,
    }))
    const rejected = validateWearerHold(result.value, mistaken)
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) expect(rejected.reason).toMatch(/Horizontal|Vertical/)
  }
  expect(validateWearerHold(result.value, hold([120, -60, 600], 3000)).ok).toBe(
    false
  )
  expect(result.value).toEqual(original)
})

test("one measured alignment keeps the same scene bearing near and far, including diagonal and vertical gaze", () => {
  const fit = firstFit()
  for (const horizontal of [-0.32, 0, 0.32]) {
    for (const vertical of [-0.24, 0, 0.24]) {
      const radius = horizontal ** 2 + vertical ** 2
      const radial =
        1 + 0.18 * radius - 0.02 * radius ** 2 + 0.002 * radius ** 3
      const pixelX =
        302 +
        520 *
          (horizontal * radial +
            0.014 * horizontal * vertical -
            0.004 * (radius + 2 * horizontal ** 2))
      const pixelY =
        230 +
        550 *
          (vertical * radial +
            0.007 * (radius + 2 * vertical ** 2) -
            0.008 * horizontal * vertical)
      for (const depth of [350, 650, 2000, 8000]) {
        const sample = hold([horizontal * depth, vertical * depth, depth])[0]!
        const result = projectMeasuredGaze(fit.model, sample.rays)!
        expect(result.position[0] * lens.width).toBeCloseTo(pixelX, 6)
        expect(result.position[1] * lens.height).toBeCloseTo(pixelY, 6)
        expect(result.point[2]).toBeCloseTo(depth, 5)
      }
    }
  }
})
test("rejects short, noisy, stale or duplicate holds and eye samples too far from the scene frame", () => {
  const good = hold([0, 0, 650])
  const interrupted = [
    ...good.slice(0, 5),
    ...hold([0, 0, 650], 2010).slice(0, 5),
  ]
  expect(fitWearerHold(rig, interrupted).ok).toBe(false)
  expect(fitWearerHold(rig, good.slice(0, 2)).ok).toBe(false)
  expect(
    fitWearerHold(
      rig,
      good.map((s) => ({ ...s, sceneTimestamp: 1000 }))
    ).ok
  ).toBe(false)
  expect(
    fitWearerHold(
      rig,
      good.map((s) => ({ ...s, eyeIds: [12, s.eyeIds[1]] }))
    ).ok
  ).toBe(false)
  expect(
    fitWearerHold(
      rig,
      good.map((s) => ({ ...s, sampledAt: s.sceneTimestamp + 1000 }))
    ).ok
  ).toBe(false)
  expect(
    fitWearerHold(
      rig,
      good.map((s) => ({
        ...s,
        eyeTimestamps: [s.sceneTimestamp - 160, s.eyeTimestamps[1]],
      }))
    ).ok
  ).toBe(false)
  expect(isNewWearerFrame(good[0]!, good[0]!, good[0]!.sampledAt)).toBe(false)
  expect(
    fitWearerHold(
      rig,
      good.map((s, i) =>
        i % 2
          ? {
              ...s,
              rays: { ...s.rays, first: ray([80, 0, 650], -32, [3, -2]) },
            }
          : s
      )
    ).ok
  ).toBe(false)
  expect(
    fitWearerHold(
      rig,
      good.map((s, i) => (i % 2 ? { ...s, target: [0, 0, 450] } : s))
    ).ok
  ).toBe(false)
})
test("suppresses skew, backward intersections, parallel rays and off-camera targets", () => {
  const { model } = firstFit()
  const flat = {
    ...model,
    offsetDegrees: { left: [0, 0] as Point, right: [0, 0] as Point },
  }
  const front = hold([0, 0, 500], 3000, [0, 0], [0, 0])[0]!.rays
  expect(
    projectMeasuredGaze(flat, { first: front.first, second: front.first })
  ).toBeNull()
  expect(
    projectMeasuredGaze(flat, { first: front.second, second: front.first })
  ).toBeNull()
  expect(
    projectMeasuredGaze(flat, {
      first: front.first,
      second: ray([0, 80, 500], 32, [0, 0]),
    })
  ).toBeNull()
  expect(
    projectMeasuredGaze(
      flat,
      hold([1000, 0, 500], 3000, [0, 0], [0, 0])[0]!.rays
    )
  ).toBeNull()
})
test("reconstructs the sphere with the calibrated focal lengths, distortion, ROI, slippage and reflected pixel parity", () => {
  const eyeLens = {
    ...lens,
    fx: 400,
    fy: 400,
    cx: 285,
    cy: 193,
    distortion: [0.2, 0, 0, 0, 0],
  }
  const rim =
    400 *
    (12 / Math.sqrt(60 ** 2 - 12 ** 2)) *
    (1 + 0.2 * (12 ** 2 / (60 ** 2 - 12 ** 2)))
  const pupilX =
    285 +
    400 *
      (6 / (60 - Math.sqrt(108))) *
      (1 + 0.2 * (6 / (60 - Math.sqrt(108))) ** 2)
  const frame: TrackingFrame = {
    id: 1,
    timestamp: 1,
    width: 640,
    height: 480,
    roi: { x: 200, y: 120, width: 340, height: 280 },
    detection: {
      tracking: "tracking",
      ellipse: {
        center: [639 - pupilX - 200 + 2, 193 - 120 + 3],
        major: 10,
        minor: 8,
        angle: 0,
        confidence: 0.98,
      },
      seed: null,
      contour: [],
      refined: [],
      previews: [],
      selected: 0,
      reason: "",
    },
    slippage: {
      offset: [2, 3],
      status: "compensated",
      residual: 0,
      samples: 5,
    },
    model: {
      center: [639 - 285, 193],
      radius: rim,
      ready: true,
      coverage: 1,
      samples: 20,
      residual: 0,
    },
    gaze: null,
    processingMs: 8,
  }
  const ray = measuredEyeRay(frame, 12, eyeLens, true)!
  expect(ray.origin[0]).toBeCloseTo(0, 6)
  expect(ray.origin[2]).toBeCloseTo(60, 6)
  expect(ray.direction[0]).toBeCloseTo(0.5, 6)
  expect(ray.direction[2]).toBeCloseTo(-Math.sqrt(0.75), 6)
  expect(measuredEyeRay({ ...frame, width: 320 }, 12, eyeLens, true)).toBeNull()
  expect(
    measuredEyeRay(
      { ...frame, detection: { ...frame.detection, tracking: "lost" } },
      12,
      eyeLens,
      true
    )
  ).toBeNull()
})

test("a limited pupil sweep recovers eye depth using the locked pupil shapes", async () => {
  const { EyeModelEstimator } =
    await import("../../apps/web/src/features/eye-tracking/eye-model")
  const estimator = new EyeModelEstimator()
  // Perspective projection of two tangent radii of a small circular pupil.
  const focal = 480,
    depth = 43,
    radius = 12,
    pupilRadius = 2
  const optics = {
    width: 640,
    height: 480,
    fx: focal,
    fy: focal,
    cx: 320,
    cy: 240,
    distortion: [0, 0, 0, 0, 0],
  }
  let model
  for (let i = 0; i < 64; i++) {
    const azimuth = (i * 2 * Math.PI) / 32
    const tilt = 0.44 + 0.08 * Math.sin(azimuth)
    const z = depth - radius * Math.cos(tilt)
    const distance = (focal * radius * Math.sin(tilt)) / z
    const center: Point = [
      320 + distance * Math.cos(azimuth),
      240 + distance * Math.sin(azimuth),
    ]
    model = estimator.observe(
      {
        center,
        major: (focal * pupilRadius) / z,
        minor:
          (focal * pupilRadius * (depth * Math.cos(tilt) - radius)) / (z * z),
        angle: azimuth + Math.PI / 2,
        confidence: 0.99,
      },
      640,
      480
    )
  }
  expect(model?.ready).toBe(true)
  const frame = {
    width: 640,
    height: 480,
    model,
    roi: { x: 0, y: 0, width: 640, height: 480 },
    detection: {
      tracking: "tracking",
      ellipse: {
        center: [320, 240],
        major: 30,
        minor: 30,
        angle: 0,
        confidence: 1,
      },
    },
  } as TrackingFrame
  const ray = measuredEyeRay(frame, radius, optics, false)
  expect(Math.abs(ray!.origin[2] - depth)).toBeLessThan(1)
  expect(
    measuredEyeRay(
      {
        ...frame,
        model: { ...model!, pupilSweep: model!.pupilSweep!.slice(0, 3) },
      },
      radius,
      optics,
      false
    )
  ).toBeNull()
})

test("reconstructs near and far scene gaze from mirrored pupil pixels with a displaced scene camera", () => {
  const focal = 480
  const depth = 43
  const radius = 12
  const optics = {
    ...lens,
    fx: focal,
    fy: focal,
    cx: 320,
    cy: 240,
    distortion: [0, 0, 0, 0, 0],
  }
  // Project both ends of the tilted pupil diameter. Averaging their
  // projected coordinates differs from projecting the physical midpoint.
  function disk(tilt: number, phase: number) {
    const surfaceDepth = depth - radius * Math.cos(tilt)
    const lateral = radius * Math.sin(tilt)
    function edge(r: number) {
      return (
        (focal * (lateral + r * Math.cos(tilt))) /
        (surfaceDepth + r * Math.sin(tilt))
      )
    }
    const excursion = (edge(2) + edge(-2)) / 2
    return {
      center: [
        320 + excursion * Math.cos(phase),
        240 + excursion * Math.sin(phase),
      ] as Point,
      major:
        (focal * 2) / Math.sqrt(surfaceDepth ** 2 - 4 * Math.sin(tilt) ** 2),
      minor: (edge(2) - edge(-2)) / 2,
      angle: phase + Math.PI / 2,
      confidence: 1,
    }
  }
  const pupilSweep = Array.from({ length: 12 }, (_, index) =>
    disk(0.45, (Math.PI * index) / 6)
  )
  const offsetPose = (side: number): RigidTransform3D => ({
    rotation: left.rotation,
    translation: [side + 9, 26, depth - 15],
  })
  const headset = {
    ...rig,
    poses: { left: offsetPose(-32), right: offsetPose(32) },
  }
  function pupilRay(target: Vector3, side: number) {
    const reflected = side === 32
    const cameraX = side + 9 - target[0]
    const cameraY = target[1] - 26
    const cameraZ = -15 - target[2]
    const ellipse = disk(
      Math.atan2(Math.hypot(cameraX, cameraY), -cameraZ),
      Math.atan2(cameraY, cameraX)
    )
    const frame = {
      width: 640,
      height: 480,
      roi: { x: 0, y: 0, width: 640, height: 480 },
      model: {
        ready: true,
        center: [reflected ? 319 : 320, 240],
        radius: 100,
        pupilSweep: reflected
          ? pupilSweep.map((sample) => ({
              ...sample,
              angle: Math.PI - sample.angle,
              center: [639 - sample.center[0], sample.center[1]],
            }))
          : pupilSweep,
      },
      detection: {
        tracking: "tracking",
        ellipse: reflected
          ? {
              ...ellipse,
              angle: Math.PI - ellipse.angle,
              center: [639 - ellipse.center[0], ellipse.center[1]],
            }
          : ellipse,
      },
    } as TrackingFrame
    return measuredEyeRay(frame, radius, optics, reflected)!
  }
  const readings = (target: Vector3) => ({
    first: pupilRay(target, -32),
    second: pupilRay(target, 32),
  })
  const fitted = fitWearerHold(
    headset,
    hold([0, 0, 650]).map((sample) => ({
      ...sample,
      rays: readings(sample.target),
    }))
  )
  if (!fitted.ok) throw new Error(fitted.reason)
  for (const distance of [350, 650, 2000, 8000]) {
    for (const sign of [-1, 1]) {
      const target: Vector3 = [
        sign * 0.3 * distance,
        -sign * 0.18 * distance,
        distance,
      ]
      const result = projectMeasuredGaze(fitted.value.model, readings(target))!
      expect(Math.abs(result.point[2] / distance - 1)).toBeLessThan(0.05)
      expect(
        Math.abs(result.point[0] / result.point[2] - target[0] / distance)
      ).toBeLessThan(0.002)
      expect(
        Math.abs(result.point[1] / result.point[2] - target[1] / distance)
      ).toBeLessThan(0.002)
    }
  }
})
