import { expect, test } from "bun:test"
import type {
  Point,
  Vector3,
} from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"
import type {
  EyeSide,
  SceneEye,
  SceneFrame,
  SceneHold,
  SceneMode,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"
import {
  assertFrame,
  fitWearer,
  projectScene,
  verifyWearer,
  type Hardware,
} from "./solve"

const lens = {
  width: 1280,
  height: 720,
  fx: 915,
  fy: 884,
  cx: 613,
  cy: 362,
  distortion: [-0.15, 0.04, 0.003, -0.001, 0.01],
}
const rad = Math.PI / 180
const rig: Hardware = {
  mode: "both",
  rmsPx: 0.1,
  lenses: { scene: lens, left: lens, right: lens },
  poses: {
    left: {
      rotation: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
      translation: [-17, 14, 25],
    },
    right: {
      rotation: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
      translation: [47, 14, 25],
    },
  },
}

// Synthetic fixture independent of the solver's inverse projection. Both
// inward-facing cameras map the eye centers to scene Z = -35 mm.
function sensor([X, Y, Z]: Vector3): Point {
  const x = X / Z
  const y = Y / Z
  const r = x * x + y * y
  const k = 1 - 0.15 * r + 0.04 * r ** 2 + 0.01 * r ** 3
  return [
    613 + 915 * (x * k + 0.006 * x * y - 0.001 * (r + 2 * x * x)),
    362 + 884 * (y * k + 0.003 * (r + 2 * y * y) - 0.002 * x * y),
  ]
}

function eye(
  side: EyeSide,
  time: number,
  [x, y, z]: Vector3,
  error = 0,
  gain = 1
): SceneEye {
  const left = side === "left"
  const yaw = (Math.atan2(x, z) + rad * (left ? -3 : 2) + error * rad) * gain
  const pitch = Math.atan2(y, Math.hypot(x, z)) + rad * (left ? 1.5 : -2)
  return {
    origin: [0, 0, 60],
    time,
    confidence: 0.88,
    direction: [
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    ],
  }
}

function hold(
  start: number,
  target: Vector3,
  mode: SceneMode = "both",
  depth = false,
  gain = 1
): SceneHold {
  const [x, y, z] = target
  const frames = Array.from({ length: 8 }, (_, i) => {
    const time = start + 110 * i
    const frame: SceneFrame = {
      seq: time,
      now: time + 15,
      scene: { time, width: 1280, height: 720 },
    }
    if (mode !== "right")
      frame.left = eye(
        "left",
        time - 10,
        depth ? [x + 17, y - 14, z + 35] : target,
        0,
        gain
      )
    if (mode !== "left")
      frame.right = eye(
        "right",
        time + 5,
        depth ? [x - 47, y - 14, z + 35] : target,
        0,
        gain
      )
    return frame
  })
  return { pixel: sensor(target), frames, depthMm: depth ? z : undefined }
}

const first: Vector3 = [0, 0, 700]
const last: Vector3 = [125, -60, 450]

for (const mode of ["left", "right", "both"] as const) {
  test(`${mode} angular calibration returns native pixels without depth`, () => {
    const hardware = { ...rig, mode }
    const training = hold(1000, first, mode)
    const validation = hold(3000, last, mode)
    if (mode !== "both") training.depthMm = 700
    const wearer = fitWearer(hardware, [training, validation])
    expect(wearer.depth).toBe(false)
    expect(wearer.depthRelativeRms).toBeNull()
    expect(wearer.worstDegrees).toBeLessThan(0.05)
    const live = hold(5000, [-235, 120, 600], mode)
    const prediction = projectScene(hardware, wearer, live.frames[0])
    expect(prediction.seq).toBe(5000)
    expect(prediction.pixel![0]).toBeCloseTo(live.pixel[0], 5)
    expect(prediction.pixel![1]).toBeCloseTo(live.pixel[1], 5)
    expect(prediction.depthMm).toBeNull()
  })
}

for (const mode of ["left", "right"] as const) {
  test(
    mode +
      " intersects a known working plane without estimating monocular depth",
    () => {
      const hardware = { ...rig, mode }
      function surface(start: number, x: number, y: number, z: number) {
        const h = hold(start, [x, y, z], mode, true)
        return { pixel: h.pixel, frames: h.frames, planeMm: z }
      }
      const anchors = [surface(1000, 0, 0, 600), surface(3000, 110, 80, 600)]
      const wearer = fitWearer(hardware, anchors)
      expect(wearer.depth).toBe(false)
      expect(wearer.planeMm).toBe(600)
      const saved = structuredClone(wearer)
      for (const z of [250, 600, 5000]) {
        const target = surface(6000, -0.21 * z, 0.08 * z, z)
        const check = verifyWearer(hardware, wearer, [target])
        expect(check.worstDegrees).toBeLessThan(1e-6)
        expect(check.planeMm).toBe(z)
        const result = projectScene(
          hardware,
          { ...wearer, planeMm: check.planeMm },
          target.frames[0]
        )
        expect(result.pixel?.[0]).toBeCloseTo(target.pixel[0], 5)
        expect(result.pixel?.[1]).toBeCloseTo(target.pixel[1], 5)
        expect(result.depthMm).toBeNull()
        expect(check.depthRelativeWorst).toBeNull()
      }
      expect(wearer).toEqual(saved)
      const far = surface(6000, 0, 0, 5000)
      expect(() =>
        verifyWearer(hardware, wearer, [{ ...far, planeMm: 600 }])
      ).toThrow("0.5°")
      expect(() => verifyWearer(hardware, wearer, [anchors[0], far])).toThrow(
        /plane/
      )
      expect(() => fitWearer(hardware, [anchors[0], far])).toThrow(/plane/)
      expect(() => fitWearer(rig, anchors)).toThrow(/plane/)
      const legacy = fitWearer(hardware, [
        hold(1000, first, mode),
        hold(3000, last, mode),
      ])
      expect(() => verifyWearer(hardware, legacy, [far])).toThrow(/fit/i)
    }
  )
}

function stereo() {
  return fitWearer(rig, [
    hold(1000, first, "both", true),
    hold(3000, last, "both", true),
  ])
}

for (const [anchor, check] of [
  [350, 2500],
  [2500, 350],
]) {
  test(`stereo separates a fixed scene pixel at ${anchor} and ${check} mm without learning the check`, () => {
    const firstHold = hold(1000, [0, 0, anchor], "both", true)
    const second = hold(3000, [0, 0, check], "both", true)
    expect(second.pixel).toEqual(firstHold.pixel)
    const wearer = fitWearer(rig, [firstHold, second])
    expect(wearer.worstDegrees).toBeLessThan(1e-6)
    expect(wearer.depthRelativeWorst!).toBeLessThan(1e-7)
    const saved = JSON.stringify(wearer)
    for (const z of [150, 250, 600, 1200, 3000, 5000, 9000]) {
      const live = hold(6000, [-0.25 * z, 0.18 * z, z], "both", true)
      expect(verifyWearer(rig, wearer, [live]).worstDegrees).toBeLessThan(1e-6)
      const point = projectScene(rig, wearer, live.frames[0])
      expect(point.depthMm).toBeCloseTo(z, 4)
      expect(point.pixel![0]).toBeCloseTo(live.pixel[0], 5)
      expect(point.pixel![1]).toBeCloseTo(live.pixel[1], 5)
    }
    expect(JSON.stringify(wearer)).toBe(saved)
    const wrongDepth = { ...second, depthMm: check * 0.7 }
    expect(() => fitWearer(rig, [firstHold, wrongDepth])).toThrow()
    expect(() => verifyWearer(rig, wearer, [wrongDepth])).toThrow()
    expect(JSON.stringify(wearer)).toBe(saved)
  })
}

test("motion across camera timestamps hides a mixed near/far pair until stable", () => {
  const wearer = stereo()
  function sample(t: number, z: number, delay: number) {
    const frame = hold(t, [15, 14, z], "both", true).frames[0]
    frame.left!.time = t
    frame.right!.time = t - delay
    return frame
  }
  for (const delay of [1, 16, 33, 90]) {
    const before = sample(5000, 250, delay)
    const mixed = sample(5100, 5000, delay)
    mixed.right = { ...before.right!, time: mixed.right!.time }
    // Both eyes have fresh timestamps. The right eye still sees the near mark.
    const transient = projectScene(rig, wearer, mixed, 0, before)
    expect(transient.pixel).toBeNull()
    expect(transient.depthMm).toBeNull()
    expect(transient.reason).toMatch(/timing/)
    const aligned = sample(5200, 5000, 0)
    expect(projectScene(rig, wearer, aligned, 0, mixed).depthMm).toBeCloseTo(
      5000,
      4
    )
    const stable = sample(5300, 5000, delay)
    expect(projectScene(rig, wearer, stable, 0, aligned).depthMm).toBeCloseTo(
      5000,
      4
    )
  }
})

test("a correct far cursor cannot hide a wrong range on a saved fit", () => {
  const wearer = stereo()
  const saved = structuredClone(wearer)
  const near = hold(5000, [0, 0, 350], "both", true)
  const far = hold(7000, [0, 0, 5000], "both", true)
  const wrongDistance = { ...far, depthMm: 4000 }
  expect(() => verifyWearer(rig, wearer, [near, wrongDistance])).toThrow(
    "Target 2. Unstable depth. Cursor worst 0.000°. Distance error 25.0% RMS, 25.0% worst."
  )
  const result = verifyWearer(rig, wearer, [near, far])
  expect(result.worstDegrees).toBeLessThan(1e-6)
  expect(result.depthChecks?.[1].medianMm).toBeCloseTo(5000, 5)
  expect(wearer).toEqual(saved)
})

test("an almost repeated stereo target is not an independent near/far check", () => {
  const a = hold(1000, [0, 0, 350], "both", true)
  const b = hold(3000, [0, 0, 355], "both", true)
  expect(() => fitWearer(rig, [a, b])).toThrow("2°")
  const repeated = { ...hold(3000, [0, 0, 350], "both", true), depthMm: 3000 }
  expect(() => fitWearer(rig, [a, repeated])).toThrow()
})

test("vertical mismatch cannot turn a far fixation into a nearer one", () => {
  const wearer = stereo()
  const distant = hold(5000, [15, 14, 5000], "both", true)
  const frame = distant.frames[0]
  // Preserve horizontal vergence exactly, adding equal and opposite elevation errors.
  frame.left = eye("left", frame.left!.time, [32, 5, 5035])
  frame.right = eye("right", frame.right!.time, [-32, -5, 5035])
  const point = projectScene(rig, wearer, frame)
  expect(point.depthMm).toBeCloseTo(5000, 3)
  expect(point.pixel![0]).toBeCloseTo(distant.pixel[0], 5)
  expect(point.pixel![1]).toBeCloseTo(distant.pixel[1], 5)
})

test("a small validated disparity error only supports depth where the rays resolve it", () => {
  const near = hold(1000, [0, 0, 350], "both", true)
  const check = hold(3000, [100, 14, 1000], "both", true)
  for (const frame of check.frames) {
    frame.left = eye("left", frame.left!.time, [117, 0, 1035], 0.11)
    frame.right = eye("right", frame.right!.time, [53, 0, 1035], -0.11)
  }
  const wearer = fitWearer(rig, [near, check])
  expect(wearer.corrections).toEqual(
    fitWearer(rig, [near, hold(3000, [100, 14, 1000], "both", true)])
      .corrections
  )
  const saved = JSON.parse(JSON.stringify(wearer))
  for (const z of [250, 1000, 5000, 1500]) {
    const live = hold(6000, [-0.1 * z, 0.09 * z, z], "both", true)
    const point = projectScene(rig, saved, live.frames[0])
    expect(point.pixel![0]).toBeCloseTo(live.pixel[0], 5)
    expect(point.pixel![1]).toBeCloseTo(live.pixel[1], 5)
    if (z === 5000) {
      expect(point.depthMm).toBeNull()
      expect(point.reason).toMatch(/depth/i)
    } else {
      expect(point.depthMm).toBeCloseTo(z, 5)
    }
  }
})

test("recovers axial depth and parallax with off-axis eyes and a distorted lens", () => {
  const wearer = stereo()
  expect(wearer.depth).toBe(true)
  expect(wearer.depthRelativeRms!).toBeLessThan(1e-7)
  expect(wearer.worstDegrees).toBeLessThan(0.05)
  expect(wearer.rmsDegrees).toBeLessThan(0.05)
  for (const z of [80, 220, 750, 4100, 10000]) {
    const live = hold(6000, [0.38 * z, 0.21 * z, z], "both", true)
    const prediction = projectScene(
      rig,
      JSON.parse(JSON.stringify(wearer)),
      live.frames[0]
    )
    expect(prediction.depthMm).toBeCloseTo(z, 4)
    expect(prediction.pixel![0]).toBeCloseTo(live.pixel[0], 5)
    expect(prediction.pixel![1]).toBeCloseTo(live.pixel[1], 5)
  }
})

test("near and far projection uses measured eye spacing and scene offset on each rig", () => {
  for (const spacing of [52, 60, 68, 72]) {
    for (const sceneX of [-33, 0, 33]) {
      const hardware = structuredClone(rig)
      // The same sensor housings see different centres as the wearer changes.
      // Their local X axes point in the direction opposite to scene X.
      hardware.poses.left!.translation[0] = -53 - sceneX
      hardware.poses.right!.translation[0] = 53 - sceneX
      function capturePoint(start: number, x: number, z: number) {
        const target: Vector3 = [x - sceneX, 14, z]
        const sample = hold(start, target, "both", true)
        for (const f of sample.frames) {
          for (const side of ["left", "right"] as const) {
            const sign = side === "left" ? -1 : 1
            const centerX = (sign * spacing) / 2
            const measurement = eye(side, f.scene.time, [
              x - centerX,
              0,
              z + 35,
            ])
            measurement.origin[0] = sign * 53 - centerX
            f[side] = measurement
          }
        }
        return sample
      }
      const wearer = fitWearer(hardware, [
        capturePoint(1000, 0, 350),
        capturePoint(3000, 0, 1500),
      ])
      const near = capturePoint(5000, -20, 250)
      const far = capturePoint(7000, 250, 5000)
      const checked = verifyWearer(hardware, wearer, [near, far])
      expect(checked.worstDegrees).toBeLessThan(0.001)
      for (const sample of [near, far, capturePoint(9000, -450, 7500)]) {
        const point = projectScene(
          hardware,
          wearer,
          sample.frames[0],
          checked.checkVergenceDegrees
        )
        expect(point.depthMm).toBeCloseTo(sample.depthMm!, 3)
        expect(point.pixel![0]).toBeCloseTo(sample.pixel[0], 4)
        expect(point.pixel![1]).toBeCloseTo(sample.pixel[1], 4)
      }
    }
  }
})

test("a small overestimate at the far boundary keeps the scene point without clipping depth", () => {
  const wearer = stereo()
  const distant = hold(6000, [845, 160, 10500], "both", true)
  const predicted = projectScene(rig, wearer, distant.frames[0])
  expect(predicted.depthMm).toBeNull()
  expect(predicted.pixel?.[0]).toBeCloseTo(distant.pixel[0], 5)
  expect(predicted.pixel?.[1]).toBeCloseTo(distant.pixel[1], 5)
  expect(predicted.reason).toMatch(/depth/i)
  expect(() => verifyWearer(rig, wearer, [distant])).toThrow("10000")
})

test("shallow forward convergence retains an off-axis bearing without claiming metric depth", () => {
  const wearer = stereo()
  for (const distance of [16500, 26000, 100000]) {
    // A small vergence error at 10 m can put the inferred crossing well
    // outside the supported range, even when both eyes agree on direction.
    const distant = hold(
      7000,
      [distance * 0.12, -distance * 0.06, distance],
      "both",
      true
    )
    const result = projectScene(rig, wearer, distant.frames[0])
    expect(result.depthMm).toBeNull()
    expect(result.pixel?.[0]).toBeCloseTo(distant.pixel[0], 5)
    expect(result.pixel?.[1]).toBeCloseTo(distant.pixel[1], 5)
    expect(result.reason).toMatch(/depth/i)
  }
})

test("parallel, divergent, skew and outside-image rays yield no estimate", () => {
  const wearer = stereo()
  for (const direction of [
    [0, 0, 1],
    [0.1, 0, 1],
    [-0.08, 0.07, 1],
  ] as Vector3[]) {
    const frame = hold(5000, first).frames[0]
    frame.right = eye("right", frame.right!.time, direction)
    expect(projectScene(rig, wearer, frame)).toMatchObject({
      pixel: null,
      depthMm: null,
    })
  }
  const outside = hold(5000, [1200, 10, 600], "both", true).frames[0]
  expect(projectScene(rig, wearer, outside)).toMatchObject({
    pixel: null,
    depthMm: null,
  })
})

test("limited eye resolution masks unresolved depth and preserves a reliable scene point", () => {
  const wearer = stereo()
  const near = hold(1000, [0, 0, 350], "both", true)
  const far = hold(3000, [0, 0, 5000], "both", true)
  for (const h of [near, far]) {
    const frame = h.frames[0]
    // Opposing horizontal errors add in the disparity even when their
    // average leaves the cursor centred. No independence assumption.
    frame.left!.resolutionDegrees = 0.08
    frame.right!.resolutionDegrees = 0.08
    const result = projectScene(rig, wearer, frame)
    expect(result.pixel![0]).toBeCloseTo(h.pixel[0], 5)
    expect(result.pixel![1]).toBeCloseTo(h.pixel[1], 5)
    if (h === far) expect(result.depthMm).toBeNull()
    else expect(result.depthMm).toBeCloseTo(350, 4)
  }
  const next = far.frames[1]
  expect(projectScene(rig, wearer, next).depthMm).toBeCloseTo(5000, 4)
  expect(projectScene(rig, wearer, next, 0.2).depthMm).toBeNull()
})

test("reports exact held-out RMS and worst, independent of robust training medians", () => {
  const hardware: Hardware = { ...rig, mode: "left" }
  const train = hold(1000, last, "left")
  train.frames[4].left = eye("left", 1440, last, 0.36)
  const check = hold(3000, first, "left")
  check.frames[3].left = eye("left", 3330, first, 0.4)
  const wearer = fitWearer(hardware, [train, check])
  expect(wearer.samples).toBe(8)
  expect(wearer.rmsDegrees).toBeCloseTo(0.4 / Math.sqrt(8), 6)
  expect(wearer.worstDegrees).toBeCloseTo(0.4, 6)
  expect(wearer.rmsPx).toBeCloseTo(wearer.worstPx / Math.sqrt(8), 6)
  check.frames[3].left = eye("left", 3330, first, 0.5)
  expect(fitWearer(hardware, [train, check]).worstDegrees).toBeCloseTo(0.5, 6)
  check.frames[3].left = eye("left", 3330, first, 0.51)
  expect(() => fitWearer(hardware, [train, check])).toThrow("0.5°")
})

test("opposing errors cannot cancel in the angular average or disguise wrong depth", () => {
  const check = hold(3000, first)
  check.frames[2].left = eye("left", 3220, first, 0.7)
  check.frames[2].right = eye("right", 3220, first, -0.7)
  expect(() => fitWearer(rig, [hold(1000, last), check])).toThrow("worst eye")
  const distant = hold(3000, [0, 0, 3000], "both", true)
  distant.depthMm = 2500
  expect(() =>
    fitWearer(rig, [hold(1000, last, "both", true), distant])
  ).toThrow("depth")
})

test("multi-point fit corrects gain with a separate validation hold", () => {
  const points: Vector3[] = [
    [-200, -110, 600],
    [200, -110, 600],
    [-200, 110, 600],
    [200, 110, 600],
    last,
  ]
  const holds = points.map((p, i) =>
    hold(1000 + 2000 * i, p, "both", false, 0.94)
  )
  const wearer = fitWearer(rig, holds)
  expect(wearer.worstDegrees).toBeLessThan(0.05)
  expect(wearer.corrections.left!.affine).toBeDefined()
  holds[4] = hold(9000, last)
  expect(() => fitWearer(rig, holds)).toThrow("0.5°")
})

test("requires independent native targets, consistent depth, and steady training", () => {
  const train = hold(1000, first)
  expect(() => fitWearer(rig, [train])).toThrow()
  expect(() => fitWearer(rig, [train, hold(3000, first)])).toThrow("2°")
  expect(() => fitWearer(rig, [train, hold(3000, last, "both", true)])).toThrow(
    "depth"
  )
  expect(() =>
    fitWearer(rig, [train, { ...hold(3000, last), pixel: [1280, 300] }])
  ).toThrow("native")
  train.frames[3].left = eye("left", 1330, first, 4)
  expect(() => fitWearer(rig, [train, hold(3000, last)])).toThrow()
})

test("rejects stale, unsynchronized, missing, invalid or mismatched frame data", () => {
  const sample = hold(1000, first).frames[0]
  expect(() => assertFrame(rig, sample)).not.toThrow()
  const changes: Partial<SceneFrame>[] = [
    { seq: -1 },
    { now: 1250 },
    { now: 1000 },
    { right: undefined },
    { left: { ...sample.left!, time: 904 } },
    { left: { ...sample.left!, confidence: 0.69 } },
    { left: { ...sample.left!, direction: [0, 0, 0] } },
    { left: { ...sample.left!, direction: [0, 0, 1] } },
    { right: { ...sample.right!, origin: [NaN, 0, 0] } },
    { scene: { ...sample.scene, width: 640 } },
  ]
  for (const change of changes)
    expect(() => assertFrame(rig, { ...sample, ...change })).toThrow()
})

test("requires eight distinct frames, 720 ms shared time, and continuous per-camera coverage", () => {
  const train = hold(1000, first)
  const changes: ((frames: SceneFrame[]) => void)[] = [
    (frames) => frames.pop(),
    (frames) => {
      frames[1].seq = frames[0].seq
    },
    (frames) => {
      frames[0].left!.time = frames[0].now
      frames[1].left!.time = frames[0].left!.time
    },
    (frames) => {
      frames[7].left!.time = 3720
    },
    (frames) => {
      frames[7] = hold(4150, last).frames[0]
    },
  ]
  for (const change of changes) {
    const check = hold(3000, last)
    change(check.frames)
    expect(() => fitWearer(rig, [train, check])).toThrow()
  }
  expect(() => fitWearer(rig, [train, hold(1700, last)])).toThrow()
})

test("keeps angular correction for collinear points and refuses implausible gain", () => {
  const line = [
    hold(1000, [-100, 0, 600]),
    hold(3000, first),
    hold(5000, [100, 0, 600]),
    hold(7000, last),
  ]
  expect(fitWearer(rig, line).corrections.left!.affine).toBeUndefined()
  const points: Vector3[] = [
    [-140, -90, 600],
    [140, -90, 600],
    [0, 90, 600],
    last,
  ]
  const unstable = points.map((p, i) =>
    hold(1000 + 2000 * i, p, "both", false, 0.65)
  )
  expect(() => fitWearer(rig, unstable)).toThrow("Unstable")
})

test("measures held-out yaw jitter without clipping sub-target errors", () => {
  const check = hold(3000, first, "both", true)
  const jitter = [-0.035, 0.01, 0.024, -0.012, 0.026, -0.016, 0.04, -0.02]
  for (const [index, frame] of check.frames.entries()) {
    frame.left = eye("left", frame.left!.time, [17, -14, 735], jitter[index])
    frame.right = eye(
      "right",
      frame.right!.time,
      [-47, -14, 735],
      jitter[index]
    )
  }
  const wearer = fitWearer(rig, [hold(1000, last, "both", true), check])
  expect(wearer.rmsDegrees).toBeGreaterThan(0.02)
  expect(wearer.rmsDegrees).toBeLessThan(0.03)
  expect(wearer.worstDegrees).toBeGreaterThan(0.04)
  expect(wearer.worstDegrees).toBeLessThan(0.05)
})

test("temporary loss omits the live prediction and recovers on the next valid frame", () => {
  const wearer = stereo()
  const [frame, next] = hold(5000, last, "both", true).frames
  delete frame.right
  expect(() => assertFrame(rig, frame)).toThrow("right")
  expect(projectScene(rig, wearer, frame)).toMatchObject({
    seq: frame.seq,
    pixel: null,
    depthMm: null,
    reason: expect.stringContaining("right"),
  })
  expect(projectScene(rig, wearer, next).depthMm).toBeCloseTo(last[2], 5)
})
