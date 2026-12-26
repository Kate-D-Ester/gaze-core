import { expect, test } from "bun:test"
import { Vector3 } from "../../apps/web/node_modules/three/build/three.module.js"
import { EyeModelEstimator } from "../../apps/web/src/features/eye-tracking/eye-model"
import type {
  Ellipse,
  EyeModel,
  TrackingFrame,
} from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import { loadOpenCv } from "../../apps/web/src/features/eye-tracking/opencv"
import {
  createEyeRayReader,
  measuredEyeRay,
} from "../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import type { RigLens } from "../../apps/web/src/features/scene-eye-tracking/rig-vision.types"

const rad = Math.PI / 180
const radius = 12
const lens: RigLens = {
  width: 640,
  height: 480,
  fx: 415,
  fy: 415,
  cx: 319.5,
  cy: 239.5,
  distortion: [0, 0, 0, 0, 0],
}

// Project a real 4 mm diameter disk at each fixation and fit its conic.
// Keep projection independent of the implementation's inverse lens model.
async function simulate(eye: Vector3, optics: RigLens) {
  const { cv } = await loadOpenCv()
  const forward = eye.clone().normalize()
  const down = new Vector3(0, 1, 0)
  const right = new Vector3().crossVectors(down, forward).normalize()
  const vertical = new Vector3().crossVectors(forward, right)
  function pupil(yaw: number, pitch = 0, pupilRadius = 2) {
    const direction = forward
      .clone()
      .multiplyScalar(-Math.cos(yaw) * Math.cos(pitch))
      .addScaledVector(right, Math.sin(yaw) * Math.cos(pitch))
      .addScaledVector(vertical, Math.sin(pitch))
    const center = eye.clone().addScaledVector(direction, radius)
    const u = new Vector3().crossVectors(down, direction).normalize()
    const v = new Vector3().crossVectors(direction, u)
    const rim: number[] = []
    for (let i = 0; i < 48; i++) {
      const t = (i * Math.PI) / 24
      const point = center
        .clone()
        .addScaledVector(u, pupilRadius * Math.cos(t))
        .addScaledVector(v, pupilRadius * Math.sin(t))
      const x = point.x / point.z
      const y = point.y / point.z
      const [k1, k2, p1, p2, k3] = optics.distortion
      const r2 = x * x + y * y
      const scale = 1 + k1 * r2 + k2 * r2 ** 2 + k3 * r2 ** 3
      rim.push(
        optics.cx +
          optics.fx * (x * scale + 2 * p1 * x * y + p2 * (r2 + 2 * x * x)),
        optics.cy +
          optics.fy * (y * scale + 2 * p2 * x * y + p1 * (r2 + 2 * y * y))
      )
    }
    const points = cv.matFromArray(48, 1, cv.CV_32FC2, rim)
    try {
      const fit = cv.fitEllipse(points)
      const ellipse: Ellipse = {
        center: [fit.center.x, fit.center.y],
        major: fit.size.height / 2,
        minor: fit.size.width / 2,
        angle: (fit.angle + 90) * rad,
        confidence: 0.99,
      }
      return { ellipse, direction }
    } finally {
      points.delete()
    }
  }
  const estimator = new EyeModelEstimator()
  for (let i = 0; i < 90; i++) {
    const t = (i * Math.PI * 2) / 45
    const { ellipse } = pupil(
      (45 + 17 * Math.cos(t)) * rad,
      12 * Math.sin(t) * rad
    )
    estimator.observe(ellipse, optics.width, optics.height)
  }
  const model = estimator.getLatest()!
  expect(model?.ready).toBe(true)
  function ray(ellipse: Ellipse, lock: EyeModel = model, shapeObserved = true) {
    const frame = {
      width: optics.width,
      height: optics.height,
      roi: { x: 0, y: 0, width: optics.width, height: optics.height },
      model: lock,
      detection: { tracking: "tracking", ellipse, shapeObserved },
    } as TrackingFrame
    return measuredEyeRay(frame, radius, optics, false)
  }
  return { model, ray, pupil }
}

test("a locked reader reuses only the sweep and follows changed optics, pupil, lock and radius", async () => {
  const { pupil, model } = await simulate(new Vector3(4, 3, 33), lens)
  const read = createEyeRayReader()
  const frame = {
    width: lens.width,
    height: lens.height,
    roi: { x: 0, y: 0, width: lens.width, height: lens.height },
    detection: { tracking: "tracking", ellipse: pupil(36 * rad).ellipse },
    model,
  } as TrackingFrame
  const first = read(frame, radius, lens, false)!
  expect(first).toBeTruthy()
  frame.detection.ellipse = pupil(41 * rad).ellipse
  const next = read(
    structuredClone(frame),
    radius,
    structuredClone(lens),
    false
  )!
  expect(next.origin).toEqual(first.origin)
  expect(next.direction).not.toEqual(first.direction)
  expect(next).toEqual(measuredEyeRay(frame, radius, lens, false))
  const optics = { ...lens, cx: lens.cx + 1 }
  expect(read(frame, 11, lens, false)).toEqual(
    measuredEyeRay(frame, 11, lens, false)
  )
  expect(read(frame, 11, optics, false)).toEqual(
    measuredEyeRay(frame, 11, optics, false)
  )
  expect(read(frame, 11, optics, true)).toEqual(
    measuredEyeRay(frame, 11, optics, true)
  )
  model.pupilSweep!.fill(pupil(36 * rad).ellipse)
  expect(read(frame, 11, optics, true)).toBeNull()
})

test("perspective correction follows an independently projected pupil as it dilates", async () => {
  for (const eye of [new Vector3(4, 3, 33), new Vector3(-2, -3, 38)]) {
    const { ray, pupil } = await simulate(eye, { ...lens, fy: 465 })
    for (const yaw of [25, 41, 54]) {
      for (const size of [1.25, 2.1, 3.25]) {
        const { ellipse, direction } = pupil(yaw * rad, -6 * rad, size)
        const measured = ray(ellipse)!
        expect(measured).not.toBeNull()
        expect(new Vector3(...measured.origin).distanceTo(eye)).toBeLessThan(
          0.002
        )
        expect(
          new Vector3(...measured.direction).angleTo(direction) / rad
        ).toBeLessThan(0.01)
      }
    }
  }
})

test("lens inversion includes the pupil rim for an off-centre camera with distortion", async () => {
  const eye = new Vector3(3, 2, 34)
  const { ray, pupil } = await simulate(eye, {
    ...lens,
    fy: 425,
    distortion: [-0.12, 0.03, 0.002, -0.001, 0],
  })
  for (const yaw of [29, 46, 52]) {
    const { ellipse, direction } = pupil(yaw * rad, 4 * rad, 2.4)
    const result = ray(ellipse)!
    expect(result).not.toBeNull()
    expect(
      new Vector3(...result.direction).angleTo(direction) / rad
    ).toBeLessThan(0.1)
  }
})

test("calibrated angular axes recover decentered and unequal-focal-length eye cameras", async () => {
  for (const [eye, optics] of [
    [new Vector3(5, 5, 33), lens],
    [new Vector3(0, 0, 33), { ...lens, fy: 470 }],
  ] as const) {
    const { pupil, ray } = await simulate(eye, optics)
    for (const yaw of [33, 45, 57]) {
      const { ellipse, direction } = pupil(yaw * rad)
      const reading = ray(ellipse)
      expect(reading).not.toBeNull()
      expect(new Vector3(...reading!.origin).distanceTo(eye)).toBeLessThan(0.5)
      expect(
        new Vector3(...reading!.direction).angleTo(direction) / rad
      ).toBeLessThan(1.5)
    }
  }
})

test("an outlying pupil orientation cannot steer the fit and a parallel sweep fails closed", async () => {
  const { pupil, ray, model } = await simulate(new Vector3(5, 5, 33), lens)
  const { ellipse, direction } = pupil(45 * rad)
  const sweep = model.pupilSweep!
  const noisy = sweep.map((e, i) =>
    i === 0 ? { ...e, angle: e.angle + 0.9 } : e
  )
  const result = ray(ellipse, { ...model, pupilSweep: noisy })
  expect(result).not.toBeNull()
  expect(
    new Vector3(...result!.direction).angleTo(direction) / rad
  ).toBeLessThan(1)
  expect(
    ray(ellipse, { ...model, pupilSweep: Array(12).fill(ellipse) })
  ).toBeNull()
})

test("small orientation noise preserves a well-centered long-history lock", async () => {
  const { pupil, ray, model } = await simulate(new Vector3(0, 0, 33), lens)
  const noisy = model.pupilSweep!.map((e, i) => ({
    ...e,
    angle: e.angle + 0.3 * rad * Math.sin(i),
  }))
  const result = ray(pupil(45 * rad).ellipse, {
    ...model,
    pupilSweep: noisy,
    center: [lens.cx, lens.cy],
  })
  expect(result).not.toBeNull()
  expect(result!.origin[0]).toBeCloseTo(0, 7)
  expect(result!.origin[1]).toBeCloseTo(0, 7)
})

test("an inflated minor axis in a defocused oblique pupil cannot override the eye sphere", async () => {
  const { pupil, ray } = await simulate(new Vector3(0, 0, 33), lens)
  const edge = pupil(55 * rad).ellipse
  expect(ray(edge)).not.toBeNull()
  expect(ray({ ...edge, minor: edge.minor * 1.15 })).toBeNull()
  expect(ray(edge)).not.toBeNull()
})

test("grazing rays are withheld sooner for partial rims and tracking can resume", async () => {
  const { pupil, ray, model } = await simulate(new Vector3(0, 0, 33), lens)
  const edge = pupil(55 * rad).ellipse
  const partial = { ...edge, confidence: 0.79 }
  const full = ray(edge)
  expect(full).not.toBeNull()
  expect(ray(partial, model, false)).toBeNull()
  // Set the projected center just inside the fitted sphere. At an incidence
  // cosine of 0.08 even a complete rim would be too sensitive to pixel noise.
  const eye = new Vector3(...full!.origin)
  const impact = radius * Math.sqrt(1 - 0.08 ** 2)
  const angle = Math.asin(impact / eye.length())
  const tangent = new Vector3()
    .crossVectors(new Vector3(0, 1, 0), eye)
    .normalize()
  const bearing = eye.normalize().addScaledVector(tangent, Math.tan(angle))
  const grazing: Ellipse = {
    ...edge,
    center: [
      lens.cx + (lens.fx * bearing.x) / bearing.z,
      lens.cy + (lens.fy * bearing.y) / bearing.z,
    ],
  }
  expect(ray(grazing)).toBeNull()
  const front = pupil(25 * rad).ellipse
  expect(ray({ ...front, confidence: 0.79 }, model, false)).not.toBeNull()
  expect(ray(front)).not.toBeNull()
})
