import { expect, test } from "bun:test"
import { projectedCard } from "./projected-card"
import {
  fitWearerHold,
  isNewWearerFrame,
} from "../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import type {
  RigWearerSample,
  RigWearerSnapshot,
  WearerRig,
} from "../../apps/web/src/features/scene-eye-tracking/rig-wearer.types"
import { collectWearerHold } from "../../apps/web/src/features/scene-eye-tracking/rig-wearer-capture"
import { SceneSession } from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import type { EyeObservation } from "../../apps/web/src/features/scene-eye-tracking/scene.types"
import type { Ray3D } from "../../apps/web/src/features/eye-tracking/geometry.types"

const lens = {
  width: 640,
  height: 480,
  fx: 480,
  fy: 480,
  cx: 319.5,
  cy: 239.5,
  distortion: [0, 0, 0, 0, 0],
}
const pose = {
  rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  translation: [0, 0, 0],
} as WearerRig["poses"]["left"]
const rig: WearerRig = {
  id: "test",
  lenses: { scene: lens, left: lens, right: lens },
  poses: { left: pose, right: pose },
}
function ray(x: number): Ray3D {
  const distance = Math.hypot(x, 300)
  return { origin: [x, 0, 0], direction: [-x / distance, 0, 300 / distance] }
}
const rays = { first: ray(-32), second: ray(32) }
function sample(i: number, period: number): RigWearerSample {
  const t = 1000 + i * period
  return {
    sceneId: i,
    sceneTimestamp: t,
    eyeIds: [i, i],
    eyeTimestamps: [t, t],
    rays,
    sampledAt: t + 105,
    target: [0, 0, 300],
  }
}

// Deterministic delivery time, with independent sensor clocks and real JPEG card detection.
async function collect(
  rates: [number, number, number],
  delay: number,
  drop = -1,
  jump = -1
) {
  const image = await projectedCard("wearer-first", 20, [0, 0, 300])
  let now = 0
  const clock = {
    now: () => now,
    wait: async (ms: number) => {
      now += ms
    },
  }
  const camera = (fps: number) => {
    const id = Math.floor(((now - delay) * fps) / 1000)
    return { id, time: (id * 1000) / fps }
  }
  function read(): RigWearerSnapshot | null {
    const [a, b, s] = rates.map(camera)
    if (s.id === drop) return null
    return {
      sceneId: s.id,
      sceneTimestamp: s.time,
      eyeIds: [a.id, b.id],
      eyeTimestamps: [a.time, b.time],
      image,
      rays: s.id === jump ? { first: ray(70), second: rays.second } : rays,
    }
  }
  return collectWearerHold(
    read,
    { role: "wearer-first", columns: 7, rows: 5, squareMm: 20 },
    lens,
    null,
    new AbortController().signal,
    () => {},
    0,
    clock
  )
}

test("3 FPS with 120 ms delivery counts distinct camera timestamps even while waiting for the next frame", async () => {
  const frames = await collect([3, 3, 3], 120)
  expect(frames).toHaveLength(8)
  expect(frames.at(-1)!.sceneTimestamp - frames[0].sceneTimestamp).toBeCloseTo(
    7000 / 3
  )
  expect(fitWearerHold(rig, frames).ok).toBe(true)
}, 15000)
test("mixed 5/10/30 FPS holds do not count repeated slow eye frames", async () => {
  const frames = await collect([5, 10, 30], 25)
  expect(frames).toHaveLength(8)
  expect(new Set(frames.map((s) => s.eyeIds[0])).size).toBe(8)
  expect(fitWearerHold(rig, frames).ok).toBe(true)
}, 15000)
test("a lost 5 FPS triplet restarts fixation and accepts a later continuous hold", async () => {
  const frames = await collect([5, 5, 5], 0, 14)
  expect(frames[0].sceneId).toBe(15)
  expect(frames.at(-1)?.sceneId).toBe(22)
  expect(fitWearerHold(rig, frames).ok).toBe(true)
}, 15000)
test("too-slow 2 FPS input times out with an actionable timing hint", async () => {
  await expect(collect([2, 2, 2], 0)).rejects.toThrow(/350 ms/)
}, 15000)

test("frame admission rejects stale, future, repeated and skewed camera samples", () => {
  const older = sample(0, 200)
  const next = sample(1, 200)
  const accept = (frame: RigWearerSample) =>
    isNewWearerFrame(frame, older, next.sampledAt)
  expect(accept(next)).toBe(true)
  expect(accept({ ...next, eyeIds: [0, 1] })).toBe(false)
  expect(accept({ ...next, eyeTimestamps: [1200, 1099] })).toBe(false)
  expect(accept({ ...next, eyeTimestamps: [1100, 1200] })).toBe(true)
  expect(accept({ ...next, sceneTimestamp: 1306 })).toBe(false)
  expect(isNewWearerFrame(next, older, 1451)).toBe(false)
  expect(isNewWearerFrame(next, older, 1450)).toBe(true)
})

test("one eye cannot hide a dropped interval or shorten the hold behind a steady scene camera", () => {
  const hold = Array.from({ length: 8 }, (_, i) => sample(i, 300))
  hold[4].eyeTimestamps[1] += 60
  expect(fitWearerHold(rig, hold).ok).toBe(false)
  const brief = Array.from({ length: 8 }, (_, i) => sample(i, 110))
  brief[0].eyeTimestamps[0] += 80
  expect(fitWearerHold(rig, brief).ok).toBe(false)
})

function live() {
  const session = new SceneSession()
  session.setBinocular(true)
  session.resumeMeasuredWearer({
    rigId: rig.id,
    poses: rig.poses,
    sceneLens: lens,
    offsetDegrees: { left: [0, 0], right: [0, 0] },
  })
  return session
}
function pair(id: number, a: number, b: number): EyeObservation {
  return {
    id,
    timestamp: Math.min(a, b),
    valid: true,
    confidence: 0.98,
    feature: null,
    measuredEyeTimes: [a, b],
    measuredRays: rays,
  }
}
function scene(timestamp: number) {
  return { id: timestamp, generation: 1, timestamp, width: 640, height: 480 }
}

test("a faster scene cannot refresh a paired eye reading and stale evidence expires", () => {
  const session = live()
  session.addEye(pair(1, 100, 120))
  session.measure(scene(120), 120)
  const initial = session.getSnapshot().measurement
  expect(initial?.valid).toBe(true)
  session.measure(scene(160), 160)
  expect(session.getSnapshot().measurement).toBe(initial)
  session.measure(scene(201), 201)
  expect(session.getSnapshot().measurement?.valid).toBe(false)
  session.addEye(pair(2, 300, 320))
  session.measure(scene(320), 320)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
  session.measure(scene(320), 551)
  expect(session.getSnapshot().measurement?.valid).toBe(false)
})
test("a scene held during tracking loss cannot resurrect the old pair after reacquisition", () => {
  const session = live()
  session.addEye(pair(1, 100, 100))
  session.addEye({ ...pair(2, 155, 155), valid: false })
  session.addEye(pair(3, 290, 290))
  session.measure(scene(100), 300)
  expect(session.getSnapshot().measurement?.valid).toBe(false)
  session.measure(scene(290), 300)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
})
test("live projection rejects future, repeated and out-of-order individual eye timestamps", () => {
  const session = live()
  session.addEye(pair(1, 110, 200))
  session.measure(scene(115), 150)
  expect(session.getSnapshot().measurement?.valid).toBe(false)
  session.addEye(pair(2, 250, 270))
  session.measure(scene(270), 270)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
  session.addEye(pair(3, 250, 310))
  session.measure(scene(310), 315)
  session.addEye(pair(4, 249, 330))
  session.measure(scene(330), 340)
  expect(
    session
      .getSnapshot()
      .trace.filter((m) => m.valid)
      .map((m) => m.eyeId)
  ).toEqual([2])
})

test("uneven camera delivery and sensor offsets keep fresh readings and withhold lost eyes", () => {
  const session = live()
  const samples: number[] = []
  for (const [index, [time, leftOffset, rightOffset, delay]] of [
    [1000, -20, 5, 62],
    [1100, 30, 22, 86],
    [1235, -45, 10, 75],
    [1430, -75, 35, 60], // 110 ms skew
    [1650, 0, 31, 100],
    [1850, -45, 24, 215], // left eye >250 ms old
    [2050, 8, -16, 54],
  ].entries()) {
    const reading = pair(index + 1, time + leftOffset, time + rightOffset)
    session.addEye(reading, time + delay)
    session.measure(scene(time), time + delay)
    const current = session.getSnapshot().measurement
    if (current?.valid) samples.push(current.eyeId!)
  }
  expect(samples).toEqual([1, 2, 3, 5, 7])
  session.addEye({ ...pair(8, 2240, 2270), confidence: 0.64 })
  session.measure(scene(2260), 2280)
  expect(session.getSnapshot().measurement?.valid).toBe(false)
})

test("an interruption does not make the same left exposure new", () => {
  const session = live()
  session.addEye(pair(1, 100, 105))
  session.measure(scene(105), 110)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
  session.addEye({
    id: 2,
    timestamp: 130,
    valid: false,
    confidence: 0,
    feature: null,
  })
  session.addEye(pair(3, 100, 140))
  session.measure(scene(135), 145)
  expect(session.getSnapshot().measurement?.valid).toBe(false)
  session.addEye(pair(4, 161, 160))
  session.measure(scene(160), 165)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
})

test("a transient pupil jump requires a new continuous fixation without discarding interior samples", async () => {
  const frames = await collect([5, 5, 5], 0, -1, 14)
  expect(frames[0].sceneId).toBe(15)
  expect(frames.at(-1)?.sceneId).toBe(22)
  expect(fitWearerHold(rig, frames).ok).toBe(true)
}, 30000)
