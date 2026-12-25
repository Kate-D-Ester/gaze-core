import type { Pose } from "../../apps/web/src/features/bulb/motion.types"
import { BulbInput, viewpoint } from "../../apps/web/src/features/bulb/input"
import { test, expect } from "bun:test"
import { PerspectiveCamera, Vector3 } from "../../apps/web/node_modules/three"
import { Motion, baseline } from "../../apps/web/src/features/bulb/motion"
import { project } from "../../apps/web/src/features/bulb/projection"
import {
  edge,
  visibleGaze,
  Fixation,
  inspection,
} from "../../apps/web/src/features/bulb/gaze"

for (const hz of [15, 30])
  test("irregular motion at " + hz + " Hz", () => {
    let seed = 27,
      t = 0
    function rand() {
      seed = (1664525 * seed + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    const noise = () => 0.04 * (rand() - 0.5)
    const sample = (x = 0): Pose => [x + noise(), noise(), 6 + noise()]
    const neutral = baseline(Array.from({ length: 24 }, () => sample()))!
    const filter = new Motion(neutral)
    function tick(p: Pose | null) {
      t += ((0.8 + 0.4 * rand()) * 1000) / hz
      return filter.update(p, t)[0]
    }
    const raw: number[] = [],
      filtered: number[] = []
    for (let i = 0; i < hz * 6; i++) {
      const p = sample()
      raw.push(p[0])
      filtered.push(tick(p))
    }
    const rms = (a: number[]) =>
      Math.sqrt(a.reduce((sum, x) => sum + x * x, 0) / a.length)
    const reduction = 1 - rms(filtered) / rms(raw)
    expect(reduction).toBeGreaterThan(0.6)
    const before = filter.value[0]
    expect(tick(sample(1.7))).toBe(before)
    for (let i = 1; i <= hz * 2; i++) tick(sample((i * 0.3) / hz))
    expect(filter.value[0]).toBeGreaterThan(0.48)
    const start = t
    tick(sample(0.89))
    expect(filter.value[0]).toBeGreaterThan(0.68)
    const response = t - start
    expect(response).toBeLessThan(100)
    for (let i = 0; i < hz; i++) tick(sample(0.89))
    const held = filter.value[0]
    const holdStart = t
    while (t - holdStart < 5000) tick(sample(0.89))
    const drift = Math.abs(filter.value[0] - held)
    expect(drift).toBeLessThan(0.04)
    const prior = filter.value[0]
    expect(tick(null)).toBe(prior)
    for (let i = 0; i < hz * 2; i++) tick(null)
    expect(Math.abs(filter.value[0])).toBeLessThan(0.025)
    for (let i = 0; i < hz; i++) tick(sample(0.8))
    expect(filter.value[0]).toBeGreaterThan(0.72)
    console.log({
      hz,
      raw: rms(raw),
      filtered: rms(filtered),
      reduction,
      response,
      drift,
    })
  })
test("fixed screen, occlusion and parallax across resize", () => {
  const c = new PerspectiveCamera()
  for (const aspect of [0.55, 1.8]) {
    const x = (z: number) => new Vector3(0, 0, z).project(c).x
    project(c, aspect, 0, 0, 5)
    const anchor = new Vector3(0.4, 0.4, 0).project(c)
    expect(x(1)).toBeCloseTo(x(-2))
    project(c, aspect, 1, 0.2, 4)
    expect(new Vector3(0.4, 0.4, 0).project(c).x).toBeCloseTo(anchor.x)
    expect(new Vector3(0.4, 0.4, 0).project(c).y).toBeCloseTo(anchor.y)
    expect(x(1)).toBeLessThan(0)
    expect(x(-2)).toBeGreaterThan(0)
  }
})
test("gaze steers only at edges and fixation needs dwell", () => {
  expect(edge(0.5)).toBe(0)
  expect(edge(0.32)).toBe(0)
  expect(edge(0.72)).toBe(0)
  expect(edge(0.1)).toBeLessThan(0)
  expect(edge(0.95)).toBeGreaterThan(0)
  const f = new Fixation()
  expect(f.update([2, 0.4, 2], 0)).toBe(-1)
  expect(f.update([2, 0.4, 2], 280)).toBe(1)
  expect(f.update([2, 1.1, 0.9], 350)).toBe(1)
  expect(f.update([], 450)).toBe(-1)
})
test("rejects moving calibration and bounds depth even after a confirmed jump", () => {
  expect(
    baseline(Array.from({ length: 18 }, (_, i): Pose => [i * 0.04, 0, 5]))
  ).toBeNull()
  const motion = new Motion(baseline([[0, 0, 5]])!)
  motion.update([0, 0, 5], 100)
  expect(motion.update([0, 0, 2], 150)[2]).toBe(0)
  const moved = motion.update([0, 0, 2], 200)[2]
  expect(moved).toBeCloseTo(-0.15)
  expect(motion.update([0, 0, 5], 190)[2]).toBe(moved)
  for (let t = 250; t <= 6000; t += 50) motion.update([0, 0, 2], t)
  expect(motion.value[2]).toBeGreaterThanOrEqual(-2)
  expect(motion.value[2]).toBeLessThan(-1.9)
})

test("the same lean inspects the gazed part only in combined mode", () => {
  expect(inspection(-1, 2, -0.6, false)).toBe(-1)
  expect(inspection(-1, -1, -0.6, true)).toBe(-1)
  expect(inspection(-1, 0, -0.6, true)).toBe(0)
  expect(inspection(-1, 2, -0.6, true)).toBe(2)
  expect(inspection(2, 0, -0.36, true)).toBe(2)
  expect(inspection(2, -1, -0.36, true)).toBe(2)
  expect(inspection(2, 1, -0.1, true)).toBe(-1)
})
test("3D Bulb consumes corrected gaze without mapping it again and expires stale samples", () => {
  const input = new BulbInput()
  const frame = {
    timestamp: 100,
    width: 640,
    height: 480,
    pose: {
      kind: "face" as const,
      x: 0.5,
      y: 0.5,
      yaw: 0,
      pitch: 0,
      roll: 0,
      scale: 0.15,
    },
  }
  const point: [number, number] = [0.72, 0.45]
  input.update(frame, point, 120, 350)
  expect(input.gaze).toBe(point)
  expect(input.head).toEqual([0, 0, 0])
  input.update(
    { ...frame, timestamp: 150, pose: { ...frame.pose, x: 0.47 } },
    null,
    155,
    350
  )
  expect(input.gaze).toBeNull()
  expect(input.head[0]).toBeGreaterThan(0)
  // A delayed frame must not undo the more recent eye loss.
  input.update(frame, point, 165, 350)
  expect(input.gaze).toBeNull()
  input.update({ ...frame, timestamp: 180 }, point, 185, 350)
  expect(input.gaze).toBe(point)
  input.update({ ...frame, timestamp: 180 }, point, 540, 350)
  expect(input.gaze).toBeNull()
  const yaw = 0.4
  const turned = {
    ...frame,
    pose: { ...frame.pose, yaw, scale: 0.15 * Math.cos(yaw) },
  }
  expect(viewpoint(turned)![2]).toBeCloseTo(viewpoint(frame)![2])
  expect(viewpoint({ ...frame, pose: null })).toBeNull()
})

test("fresh gaze can reverse beyond opposite window edges without re-entering", () => {
  const input = new BulbInput()
  const frame = {
    width: 640,
    height: 480,
    pose: {
      kind: "face" as const,
      x: 0.5,
      y: 0.5,
      yaw: 0,
      pitch: 0,
      roll: 0,
      scale: 0.15,
    },
  }
  let timestamp = 0
  const read = (point: [number, number]) => {
    timestamp += 50
    input.update({ ...frame, timestamp }, point, timestamp, 350)
    return input.gaze
  }
  expect(read([1.2, 0.5])).toEqual([1.2, 0.5])
  expect(read([-0.2, 0.5])).toEqual([-0.2, 0.5])
  expect(read([0.5, -0.1])).toEqual([0.5, -0.1])
  expect(read([0.5, 1.1])).toEqual([0.5, 1.1])
  frame.pose.x = 0.45
  expect(read([-0.2, 1.2])).toEqual([-0.2, 1.2])
  expect(input.head[0]).toBeGreaterThan(0)
  expect(visibleGaze(input.gaze)).toBeNull()
  expect(visibleGaze(read([0, 1]))).toEqual([0, 1])
  expect(read([NaN, 0.5])).toBeNull()
  expect(read([0.5, Infinity])).toBeNull()
  input.update({ ...frame, timestamp }, [-0.2, 1.2], timestamp + 351, 350)
  expect(input.gaze).toBeNull()
})

test("edge steering stays continuous, directional and bounded outside the viewport", () => {
  expect(edge(1.1) - edge(1)).toBeGreaterThan(0.05)
  expect(edge(0) - edge(-0.1)).toBeGreaterThan(0.05)
  expect(edge(1.00001)).toBeCloseTo(edge(0.99999), 3)
  expect(edge(-0.1)).toBeCloseTo(-edge(1.1))
  expect(edge(1000)).toBe(1)
  expect(edge(-1000)).toBe(-1)
})
