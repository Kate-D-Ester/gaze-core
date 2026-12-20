import { expect, test } from "bun:test"
import { GazeBubbleProcessor } from "../../apps/web/src/features/gaze-bubble/gaze-bubble"
import type { GazeBubbleOptions } from "../../apps/web/src/features/gaze-bubble/gaze-bubble.types"

const remote: GazeBubbleOptions & { profile: "remote-adaptive" } = {
  width: 1200,
  height: 800,
  errorRadiusPx: null,
  verified: false,
  stabilize: false,
  profile: "remote-adaptive",
}

const sample = (x: number, y: number, timestamp: number) => ({
  point: [x / 1200, y / 800] as [number, number],
  timestamp,
})

test("binocular recovery bypasses only stale off-screen fallback positions", () => {
  const webcam = { ...remote, profile: "remote-webcam" as const }
  const motion = {
    head: [0],
    iris: [0, 0] as [number, number],
    binocular: { difference: [0, 0] as [number, number], rotation: 0.1 },
  }
  const recovery = { ...sample(960, 180, 85), motion }
  const processor = new GazeBubbleProcessor()
  processor.update(sample(1260, 960, 0), webcam, 0)
  expect(processor.update(null, webcam, 40)).toBeNull()
  const result = processor.update(recovery, webcam, 85)
  expect(result?.center).toEqual(recovery.point)
  expect(result?.rawPoint).toEqual(recovery.point)
  expect(result?.outside).toBe(false)

  const reference = new GazeBubbleProcessor()
  reference.update(sample(1260, 960, 0), webcam, 0)
  reference.update(
    { ...recovery, motion: { head: [0], iris: [0, 0] } },
    webcam,
    85
  )
  for (let time = 185; time <= 1085; time += 100) {
    const frame = {
      ...sample(time % 200 === 85 ? 960 : 120, 180, time),
      motion,
    }
    const displayed = processor.update(frame, webcam, time)
    const normal = reference.update(frame, webcam, time)
    expect(displayed?.rawPoint).toEqual(frame.point)
    if (time === 1085) expect(displayed?.center).toEqual(normal?.center)
  }

  for (const initial of [
    sample(200, 600, 0),
    { ...sample(1260, 960, 0), motion },
  ]) {
    processor.reset()
    processor.update(initial, webcam, 0)
    processor.update(null, webcam, 40)
    expect(processor.update(recovery, webcam, 85)?.center).toEqual(
      initial.point
    )
  }
})

test.each(
  [7.5, 15, 30].flatMap(
    (fps) =>
      [
        [fps, 0.2],
        [fps, 8.5 / fps],
      ] as const
  )
)(
  "moving webcam follows reading steps and joint jumps at %d fps, travel %f",
  (fps, travel) => {
    const processor = new GazeBubbleProcessor()
    const webcam = { ...remote, profile: "remote-webcam" as const }
    let frame = 0
    const step = (position: number, iris: number) => {
      const timestamp = (frame * 1000) / fps
      const motion = {
        head: [frame++ * travel],
        iris: [iris, 0] as [number, number],
      }
      return (
        processor.update(
          { ...sample(position, 400, timestamp), motion },
          webcam,
          timestamp
        )!.center[0] * 1200
      )
    }
    expect(step(600, 0)).toBeCloseTo(600)
    expect(step(760, 0)).toBeLessThan(640)
    expect(step(300, 0.4)).toBeLessThan(360)
    let result = 0
    for (let count = 0; count < Math.ceil(fps * 0.35); count++)
      result = step(340, 0.43)
    expect(result).toBeCloseTo(340, -1)
    expect(processor.update(null, webcam, (frame * 1000) / fps)).toBeNull()
    frame += fps * 2
    expect(step(900, 0)).toBeCloseTo(900)
  }
)

test.each([7.5, 15, 30])(
  "small binocular steps during a turn do not release prior drift at %d fps",
  (fps) => {
    const webcam = { ...remote, profile: "remote-webcam" as const }
    for (const shift of [-40, -18, 18, 40]) {
      const processor = new GazeBubbleProcessor()
      let frame = 0
      function update(
        position: number,
        angle: number,
        iris = 0,
        difference = 0
      ) {
        const timestamp = (frame++ * 1000) / fps
        const result = processor.update(
          {
            ...sample(position, 400, timestamp),
            motion: {
              head: [angle / 0.15, frame * 0.2],
              iris: [iris, 0],
              binocular: { difference: [difference, 0], rotation: angle },
            },
          },
          webcam,
          timestamp
        )!
        return result.center[0] * webcam.width
      }
      for (let count = 0; count < fps; count++) update(600, 0)
      const initial = update(850, 0.5)
      const moved = update(850 + shift, 0.5, -shift / 1000)
      expect(moved - initial).toBeCloseTo(shift, -1)
      const disputed = update(850, 0.5, 0, 0.1)
      expect(disputed).toBeCloseTo(moved, -1)
      expect(update(850, 0.5, 0, 0.1)).toBeCloseTo(disputed, -1)
    }
  }
)

test.each([7.5, 15, 30])(
  "binocular steps release turn smoothing without carrying stale positions at %d fps",
  (fps) => {
    const processor = new GazeBubbleProcessor()
    const webcam = { ...remote, profile: "remote-webcam" as const }
    let time = 0
    function update(position: number, rotation: number, iris: number) {
      time += 1000 / fps
      return processor.update(
        {
          ...sample(position, 400, time),
          motion: {
            head: [rotation / 0.15],
            iris: [iris, 0],
            binocular: { difference: [0, 0], rotation },
          },
        },
        webcam,
        time
      )!
    }
    for (let frame = 0; frame < fps; frame++) update(600, 0, 0)
    const drift = update(850, 0.5, 0)
    expect(drift.rawPoint[0] * 1200).toBeCloseTo(850)
    expect(drift.center[0] * 1200).toBeLessThan(620)
    expect(update(300, 0.5, 0.4).center[0] * 1200).toBeLessThan(370)
    for (let frame = 0; frame < fps; frame++) update(300, 0.5, 0.4)
    expect(update(340, 0.5, 0.36).center[0] * 1200).toBeGreaterThan(330)
    expect(processor.update(null, webcam, time + 400)).toBeNull()
    time += 500
    expect(update(900, 0, 0).center[0] * 1200).toBeCloseTo(900)
  }
)

function randomNoise() {
  let state = 1234567
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296 - 0.5
  }
}

test("the webcam cursor settles a small step within 350 ms", () => {
  const processor = new GazeBubbleProcessor()
  const webcam = { ...remote, profile: "remote-webcam" as const }
  processor.update(sample(600, 400, 0), webcam, 0)
  let result = processor.update(sample(640, 400, 50), webcam, 50)!
  for (let timestamp = 100; timestamp <= 350; timestamp += 50) {
    result = processor.update(sample(640, 400, timestamp), webcam, timestamp)!
  }
  expect(result.center[0] * 1200).toBeGreaterThan(638)
  expect(result.center[0] * 1200).toBeLessThan(640)
  expect(processor.update(sample(640, 400, 350), webcam, 701)).toBeNull()
})

test.each([7.5, 15, 30])(
  "webcam filters stationary noise but releases for a small sustained glance at %d fps",
  (fps) => {
    const processor = new GazeBubbleProcessor()
    const webcam = { ...remote, profile: "remote-webcam" as const }
    const step = (frame: number, position: number) => {
      const time = (frame * 1000) / fps
      return (
        processor.update(sample(position, 400, time), webcam, time)!.center[0] *
        1200
      )
    }
    const count = fps * 4
    for (let frame = 0; frame < count; frame++) {
      const center = step(frame, frame % 2 ? 604 : 596)
      if (frame > fps) expect(Math.abs(center - 600)).toBeLessThan(1)
    }
    const held = step(count, 950)
    expect(Math.abs(held - 600)).toBeLessThan(1)
    expect(step(count, 950)).toBe(held)
    expect(Math.abs(step(count + 1, 600) - 600)).toBeLessThan(1)
    let center = held
    for (let frame = 0; frame <= Math.ceil(fps * 0.3); frame++) {
      center = step(count + 2 + frame, 618)
    }
    expect(center).toBeGreaterThan(616)
    expect(center).toBeLessThanOrEqual(618)
  }
)

function fixationMetrics(fps: number) {
  const processor = new GazeBubbleProcessor()
  const noise = randomNoise()
  let rawSquared = 0
  let filteredSquared = 0
  let count = 0
  for (let i = 0; i < fps * 12; i++) {
    const timestamp = (i * 1000) / fps
    const x = 600 + noise() * 36
    const y = 400 + noise() * 24
    const input = sample(x, y, timestamp)
    const result = processor.update(input, remote, timestamp)!
    expect(result.rawPoint).toEqual(input.point)
    expect(result.motion).toBe("moving")
    if (i >= fps * 2) {
      rawSquared += (x - 600) ** 2 + (y - 400) ** 2
      filteredSquared +=
        (result.center[0] * 1200 - 600) ** 2 +
        (result.center[1] * 800 - 400) ** 2
      count++
    }
  }
  return {
    rawRmsPx: Math.sqrt(rawSquared / count),
    filteredRmsPx: Math.sqrt(filteredSquared / count),
  }
}

test.each([30, 15, 5, 2])(
  "remote profile reduces synthetic fixation RMS at %d fps without locking",
  (fps) => {
    const metrics = fixationMetrics(fps)
    expect(metrics.filteredRmsPx).toBeLessThan(metrics.rawRmsPx * 0.85)
  }
)

test.each([30, 15, 5, 2])(
  "remote target jumps respond immediately and settle within three fresh updates at %d fps",
  (fps) => {
    const processor = new GazeBubbleProcessor()
    const interval = 1000 / fps
    processor.update(sample(400, 400, 0), remote, 0)
    let result = processor.update(sample(800, 400, interval), remote, interval)!
    expect(result.center[0] * 1200).toBeGreaterThan(500)
    for (let i = 2; i <= 3; i++) {
      result = processor.update(
        sample(800, 400, i * interval),
        remote,
        i * interval
      )!
    }
    expect(800 - result.center[0] * 1200).toBeLessThan(20)
  }
)

test.each([30, 15, 5, 2])(
  "remote profile follows smooth pursuit and sustained drift at %d fps",
  (fps) => {
    for (const speed of [10, 80]) {
      const processor = new GazeBubbleProcessor()
      let previous = 200
      for (let i = 0; i <= fps * 6; i++) {
        const timestamp = (i * 1000) / fps
        const target = 200 + (speed * timestamp) / 1000
        const result = processor.update(
          sample(target, 400, timestamp),
          remote,
          timestamp
        )!
        const center = result.center[0] * 1200
        expect(center).toBeGreaterThanOrEqual(previous)
        expect(target - center).toBeLessThan(25)
        if (i > 0) expect(center).toBeGreaterThan(previous)
        previous = center
      }
      expect(previous).toBeGreaterThan(200 + speed * 6 - 25)
    }
  }
)

test("remote uses actual uneven source intervals and keeps sparse delivery continuity", () => {
  const responses = [40, 500].map((interval) => {
    const processor = new GazeBubbleProcessor()
    processor.update(sample(600, 400, 0), remote, 0)
    return (
      processor.update(sample(612, 400, interval), remote, interval)!
        .center[0] * 1200
    )
  })
  expect(responses[1]).toBeGreaterThan(responses[0])
  expect(responses[1]).toBeLessThan(612)

  const processor = new GazeBubbleProcessor()
  let timestamp = 0
  for (const interval of [143, 500, 200, 400, 67, 300]) {
    timestamp += interval
    const result = processor.update(
      sample(600 + (timestamp % 2 ? 6 : -6), 400, timestamp),
      remote,
      timestamp
    )!
    expect(result).not.toBeNull()
    expect(result.center[0] * 1200).toBeGreaterThan(590)
    expect(result.center[0] * 1200).toBeLessThan(610)
  }
})

test("duplicate timestamps never advance the filter; backward time starts a new observation", () => {
  const processor = new GazeBubbleProcessor()
  processor.update(sample(600, 400, 0), remote, 0)
  const result = processor.update(sample(612, 400, 200), remote, 200)!
  for (const now of [200, 300, 700]) {
    expect(
      processor.update(sample(900, 400, 200), remote, now)!.center
    ).toEqual(result.center)
  }
  expect(processor.update(sample(300, 200, 100), remote, 700)!.center).toEqual([
    0.25, 0.25,
  ])
})

test("remote briefly missing readings hide gaze without discarding filter history", () => {
  const processor = new GazeBubbleProcessor()
  const uninterrupted = new GazeBubbleProcessor()
  for (const filter of [processor, uninterrupted]) {
    filter.update(sample(600, 400, 0), remote, 0)
    filter.update(sample(612, 400, 200), remote, 200)
  }
  expect(processor.update(null, remote, 250)).toBeNull()
  expect(processor.update(null, remote, 280)).toBeNull()
  const resumed = processor.update(sample(624, 400, 300), remote, 300)!
  const expected = uninterrupted.update(sample(624, 400, 300), remote, 300)!
  expect(resumed.center).toEqual(expected.center)
  expect(resumed.center[0] * 1200).toBeLessThan(624)
  expect(resumed.rawPoint).toEqual([0.52, 0.5])
})

test("remote missing readings never extend history lifetime or preserve changed context", () => {
  for (const options of [remote, { ...remote, width: 600, height: 400 }]) {
    const processor = new GazeBubbleProcessor()
    processor.update(sample(600, 400, 0), remote, 0)
    expect(processor.update(null, options, 100)).toBeNull()
    expect(processor.update(null, options, 500)).toBeNull()
    expect(processor.update(null, options, 1001)).toBeNull()
    expect(
      processor.update(sample(900, 400, 1002), options, 1002)!.center
    ).toEqual([0.75, 0.5])
  }
  const processor = new GazeBubbleProcessor()
  processor.update(sample(600, 400, 0), remote, 0)
  processor.update(null, { ...remote, width: 600 }, 100)
  expect(processor.update(sample(624, 400, 200), remote, 200)!.center).toEqual([
    0.52, 0.5,
  ])
})

test("a delayed fresh reading cannot revive expired pre-blink filter history", () => {
  const processor = new GazeBubbleProcessor()
  processor.update(sample(600, 400, 1000), remote, 1500)
  expect(processor.update(null, remote, 1600)).toBeNull()
  expect(
    processor.update(sample(612, 400, 1900), remote, 2400)!.center
  ).toEqual([0.51, 0.5])
})

test("remote invalid data, long gaps and viewport changes clear filter history", () => {
  for (const input of [sample(NaN, 400, 250), sample(Infinity, 400, 250)]) {
    const processor = new GazeBubbleProcessor()
    processor.update(sample(600, 400, 0), remote, 0)
    processor.update(sample(612, 400, 200), remote, 200)
    expect(processor.update(input, remote, 250)).toBeNull()
    expect(
      processor.update(sample(900, 400, 300), remote, 300)!.center
    ).toEqual([0.75, 0.5])
  }
  const processor = new GazeBubbleProcessor()
  processor.update(sample(600, 400, 0), remote, 0)
  expect(
    processor.update(sample(900, 400, 1001), remote, 1001)!.center
  ).toEqual([0.75, 0.5])
  expect(
    processor.update(
      sample(300, 200, 1200),
      { ...remote, width: 600, height: 400 },
      1200
    )!.center
  ).toEqual([0.25, 0.25])
  processor.reset()
  expect(
    processor.update(sample(960, 160, 1300), remote, 1300)!.center
  ).toEqual([0.8, 0.2])
})

test.each([
  [-0.1, 0.5],
  [1.1, 0.5],
  [0.5, -0.1],
  [0.5, 1.1],
  [-0.1, -0.1],
  [1.1, -0.1],
  [-0.1, 1.1],
  [1.1, 1.1],
])(
  "finite off-screen estimate %p,%p retains coordinates and measured error without verification",
  (x, y) => {
    const point = [x, y] as [number, number]
    const result = new GazeBubbleProcessor().update(
      { point, timestamp: 1000 },
      { ...remote, verified: true, errorRadiusPx: 200 },
      1000
    )!
    expect(result).not.toBeNull()
    expect(result.rawPoint).toEqual(point)
    expect(result.center).toEqual(point)
    expect(result.outside).toBe(true)
    expect(result.verified).toBe(false)
    expect(result.errorRadiusPx).toBe(200)
    expect(result.limited).toBe(true)
    expect(point).toEqual([x, y])
  }
)

test("crossing the screen boundary and reentering preserves filter history", () => {
  const processor = new GazeBubbleProcessor()
  processor.update({ point: [0.98, 0.5], timestamp: 1000 }, remote, 1000)
  const outside = processor.update(
    { point: [1.01, 0.5], timestamp: 1040 },
    remote,
    1040
  )!
  expect(outside).not.toBeNull()
  expect(outside.center[0]).toBeGreaterThan(0.98)
  expect(outside.center[0]).toBeLessThan(1.01)
  expect(outside.rawPoint).toEqual([1.01, 0.5])
  const returned = processor.update(
    { point: [0.99, 0.5], timestamp: 1080 },
    remote,
    1080
  )!
  expect(returned.center[0]).not.toBe(0.99)
  expect(returned.rawPoint).toEqual([0.99, 0.5])
  expect(returned.outside).toBe(false)
  expect(
    processor.update({ point: [1.01, 0.5], timestamp: 1120 }, remote, 2121)
  ).toBeNull()
  expect(
    processor.update({ point: [Infinity, 0.5], timestamp: 2200 }, remote, 2200)
  ).toBeNull()
  expect(
    processor.update({ point: [0.5, 0.5], timestamp: 2240 }, remote, 2240)!
      .center
  ).toEqual([0.5, 0.5])
})

test("reentry remains visibly unverified while the filtered center is still outside", () => {
  const processor = new GazeBubbleProcessor()
  const options = { ...remote, verified: true, errorRadiusPx: 40 }
  processor.update({ point: [1.1, 0.5], timestamp: 1000 }, options, 1000)
  const returned = processor.update(
    { point: [0.999, 0.5], timestamp: 1040 },
    options,
    1040
  )!
  expect(returned.rawPoint).toEqual([0.999, 0.5])
  expect(returned.center[0]).toBeGreaterThan(1)
  expect(returned.outside).toBe(true)
  expect(returned.verified).toBe(false)
  expect(returned.errorRadiusPx).toBe(40)
})

test("remote source age allows slow inference but never extends expiration on repaint", () => {
  const processor = new GazeBubbleProcessor()
  const input = sample(600, 400, 0)
  expect(processor.update(input, remote, 500)).not.toBeNull()
  expect(processor.update(input, remote, 1000)).not.toBeNull()
  expect(processor.update(input, remote, 1001)).toBeNull()
  expect(
    processor.update(sample(900, 400, 1100), remote, 1100)!.center
  ).toEqual([0.75, 0.5])
  expect(
    processor.update(input, { ...remote, maxAgeMs: 2000 }, 1001)
  ).toBeNull()
  expect(
    processor.update(sample(600, 400, 2000), { ...remote, maxAgeMs: 250 }, 2251)
  ).toBeNull()
})

test("uncertainty radius and stabilize cannot change remote filter strength or enable a lock", () => {
  const processors = [new GazeBubbleProcessor(), new GazeBubbleProcessor()]
  for (let i = 0; i < 10; i++) {
    const input = sample(600 + (i % 2 ? 4 : -4), 400, i * 200)
    const normal = processors[0].update(input, remote, input.timestamp)!
    const capped = processors[1].update(
      input,
      { ...remote, errorRadiusPx: 1000, stabilize: true },
      input.timestamp
    )!
    expect(capped.center).toEqual(normal.center)
    expect(capped.motion).toBe("moving")
    expect(capped.radiusPx).toBe(150)
  }
})

const stableRemote = { ...remote, profile: "remote-stable" as const }

test.each([2, 7.5, 30])(
  "stable remote never indefinitely rejects changing fresh observations at %d fps",
  (fps) => {
    const processor = new GazeBubbleProcessor()
    const dt = 1000 / fps
    processor.update(sample(600, 400, 0), stableRemote, 0)
    let previous = 600
    let consecutiveHolds = 0
    for (let i = 1; i <= fps * 10; i++) {
      const timestamp = i * dt
      const target = i % 2 ? 120 : 1080
      const result = processor.update(
        sample(target, 400, timestamp),
        stableRemote,
        timestamp
      )!
      const position = result.center[0] * 1200
      consecutiveHolds =
        Math.abs(position - previous) < 1e-8 ? consecutiveHolds + 1 : 0
      expect(consecutiveHolds).toBeLessThanOrEqual(1)
      if (i > 1)
        expect(Math.abs(target - position)).toBeLessThan(
          Math.abs(target - previous)
        )
      previous = position
    }
  }
)

test.each([2, 7.5, 30])(
  "stable remote display rejects one jump and confirms a sustained move at %d fps",
  (fps) => {
    const processor = new GazeBubbleProcessor()
    const dt = 1000 / fps
    processor.update(sample(400, 400, 0), stableRemote, 0)
    const spike = sample(800, 400, dt)
    const rejected = processor.update(spike, stableRemote, dt)!
    expect(rejected.center[0] * 1200).toBeCloseTo(400, 8)
    expect(rejected.rawPoint).toEqual(spike.point)
    processor.update(sample(400, 400, 2 * dt), stableRemote, 2 * dt)
    processor.update(sample(800, 400, 3 * dt), stableRemote, 3 * dt)
    const moved = processor.update(
      sample(802, 398, 4 * dt),
      stableRemote,
      4 * dt
    )!
    expect(
      Math.hypot(moved.center[0] * 1200 - 800, moved.center[1] * 800 - 400)
    ).toBeLessThan(10)
  }
)

test.each([7.5, 10, 30])(
  "stable remote display attenuates fixation noise without moving its mean at %d fps",
  (fps) => {
    const processor = new GazeBubbleProcessor()
    const noise = randomNoise()
    let squared = 0
    let rawSquared = 0
    let xSum = 0
    let ySum = 0
    let count = 0
    for (let i = 0; i < fps * 12; i++) {
      const timestamp = (i * 1000) / fps
      const x = 600 + noise() * 50
      const y = 400 + noise() * 36
      const result = processor.update(
        sample(x, y, timestamp),
        stableRemote,
        timestamp
      )!
      if (i < fps * 2) continue
      const dx = result.center[0] * 1200 - 600
      const dy = result.center[1] * 800 - 400
      squared += dx * dx + dy * dy
      rawSquared += (x - 600) ** 2 + (y - 400) ** 2
      xSum += dx
      ySum += dy
      count++
    }
    expect(Math.sqrt(squared / rawSquared)).toBeLessThan(0.65)
    expect(Math.hypot(xSum / count, ySum / count)).toBeLessThan(5)
  }
)

test.each([2, 7.5, 30])(
  "stable remote display follows continuous pursuit and small steps at %d fps",
  (fps) => {
    for (const speed of [10, 80]) {
      const processor = new GazeBubbleProcessor()
      let previous = 200
      for (let i = 0; i <= fps * 6; i++) {
        const timestamp = (i * 1000) / fps
        const x = 200 + (speed * timestamp) / 1000
        const result = processor.update(
          sample(x, 400, timestamp),
          stableRemote,
          timestamp
        )!
        const filtered = result.center[0] * 1200
        expect(x - filtered).toBeLessThan(25)
        if (i) expect(filtered).toBeGreaterThan(previous)
        previous = filtered
      }
    }
    const processor = new GazeBubbleProcessor()
    processor.update(sample(600, 400, 0), stableRemote, 0)
    let result
    for (let i = 1; i <= Math.ceil(fps * 0.6); i++) {
      const timestamp = (i * 1000) / fps
      result = processor.update(
        sample(615, 400, timestamp),
        stableRemote,
        timestamp
      )!
    }
    expect(result!.center[0] * 1200).toBeGreaterThan(613)
  }
)

test("stable remote keeps source age, missingness and off-screen values intact", () => {
  const processor = new GazeBubbleProcessor()
  const ir = { ...stableRemote, maxAgeMs: 350 }
  processor.update(sample(600, 400, 1000), ir, 1000)
  const held = processor.update(sample(900, 400, 1100), ir, 1100)!
  expect(processor.update(sample(900, 400, 1100), ir, 1200)!.center).toEqual(
    held.center
  )
  expect(processor.update(null, ir, 1200)).toBeNull()
  expect(processor.update(sample(900, 400, 1100), ir, 1451)).toBeNull()
  const outside = processor.update(sample(-120, 400, 1500), ir, 1500)!
  expect(outside.center).toEqual([-0.1, 0.5])
  expect(outside.rawPoint).toEqual([-0.1, 0.5])
  expect(outside.outside).toBe(true)
  expect(outside.verified).toBe(false)
  expect(processor.update(sample(NaN, 400, 1600), ir, 1600)).toBeNull()
  expect(processor.update(sample(900, 400, 1700), ir, 1700)!.center).toEqual([
    0.75, 0.5,
  ])
})
