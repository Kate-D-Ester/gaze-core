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
import { assertFrame, fitWearer, projectScene, type Hardware } from "./solve"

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

function stereo() {
  return fitWearer(rig, [
    hold(1000, first, "both", true),
    hold(3000, last, "both", true),
  ])
}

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
