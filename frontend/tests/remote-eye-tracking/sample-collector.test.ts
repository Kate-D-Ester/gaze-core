import { expect, test } from "bun:test"
import { TargetCollector } from "../../apps/web/src/features/remote-eye-tracking/sample-collector"
import type { RemoteObservation } from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
function observation(timestamp: number, head: number): RemoteObservation {
  return {
    timestamp,
    width: 640,
    height: 480,
    feature: [0.1, 0.2, head],
    quality: 0.9,
    reason: null,
    eyes: [],
    faceBox: null,
    basePoint: null,
    pose: {
      kind: "face",
      yaw: head,
      pitch: 0,
      roll: 0,
      x: 0.5,
      y: 0.5,
      scale: 0.2,
    },
    method: "test",
    processingMs: 10,
  }
}
test("only fresh post-settle frames are recorded once, preserving per-frame head pose", () => {
  const collector = new TargetCollector([0.1, 0.9], 2, 100)
  expect(collector.add(observation(600, 0), 600)).toBe(false)
  expect(collector.add(observation(800, 0.1), 800)).toBe(true)
  expect(collector.add(observation(800, 0.2), 850)).toBe(false)
  expect(collector.add(observation(900, -0.1), 900)).toBe(true)
  expect(collector.add(observation(1000, 0), 2000)).toBe(false)
  expect(collector.samples.map((s) => s.observation.pose?.yaw)).toEqual([
    0.1, -0.1,
  ])
})
test("blinks and invalid frames do not advance a target; sufficient valid samples do", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0)
  expect(
    collector.add(
      { ...observation(800, 0), reason: "blink", feature: null },
      800
    )
  ).toBe(false)
  for (let i = 0; i < 18; i++)
    collector.add(
      observation(900 + i * 100, i % 2 ? 0.08 : -0.08),
      900 + i * 100
    )
  expect(collector.complete).toBe(true)
  expect(collector.samples).toHaveLength(18)
})

test("a head hold keeps collecting after its minimum until required motion is observed", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 0,
    canComplete: (samples) =>
      samples.some((sample) => sample.observation.pose!.yaw! > 0.05),
  })
  for (let frame = 0; frame < 18; frame++) {
    const timestamp = 800 + frame * 100
    collector.add(observation(timestamp, 0), timestamp)
  }
  expect(collector.complete).toBe(false)
  expect(collector.add(observation(2700, 0.1), 2700)).toBe(true)
  expect(collector.complete).toBe(true)
})

test("an IR motion hold retains fresh samples across bounded detection gaps without counting missing frames", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 48,
    minimumDurationMs: 6000,
    maximumGapMs: 2000,
  })
  collector.add(observation(800, 0), 800)
  collector.add(observation(1800, 0.1), 1800)
  expect(collector.samples).toHaveLength(2)
  collector.add(
    { ...observation(1900, 0), feature: null, reason: "pupil-missing" },
    1900
  )
  expect(collector.samples).toHaveLength(2)
  collector.add(observation(2900, -0.1), 2900)
  expect(collector.samples).toHaveLength(3)
  expect(collector.complete).toBe(false)
  collector.add(observation(5001, 0), 5001)
  expect(collector.samples).toHaveLength(1)
})

test("unlabeled recorded observations cannot train or validate screen calibration", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0)
  expect(
    collector.add({ ...observation(800, 0.1), source: "video" }, 800)
  ).toBe(false)
  expect(collector.samples).toHaveLength(0)
  expect(
    collector.add({ ...observation(900, 0.1), source: "camera" }, 900)
  ).toBe(true)
})

test.each([3, 7, 30])(
  "comfortable hold uses elapsed time and unique frames at %p FPS",
  (fps) => {
    const collector = new TargetCollector([0.5, 0.5], 0, 0, {
      minimumSamples: 4,
      minimumDurationMs: 700,
    })
    const interval = 1000 / fps
    for (let timestamp = 700; timestamp < 1400; timestamp += interval) {
      collector.add(observation(timestamp, 0), timestamp)
      collector.add(observation(timestamp, 0), timestamp)
      expect(collector.complete).toBe(false)
    }
    for (
      let timestamp = 1400;
      timestamp < 2300 && !collector.complete;
      timestamp += interval
    )
      collector.add(observation(timestamp, 0), timestamp)
    expect(collector.complete).toBe(true)
    expect(
      collector.samples.at(-1)!.observation.timestamp -
        collector.samples[0]!.observation.timestamp
    ).toBeGreaterThanOrEqual(700)
  }
)

test("delayed 3 FPS inference retains a fixation while polling its accepted frame", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 600,
    resetOnInvalid: true,
  })
  let latest: RemoteObservation | null = null
  for (let now = 1000; now < 10000 && !collector.complete; now += 16) {
    const timestamp = 700 + Math.floor((now - 1000) / 333) * 333
    if (latest?.timestamp !== timestamp) {
      latest = observation(timestamp, 0)
    }
    collector.add(latest, now)
  }
  expect(collector.complete).toBe(true)
  expect(collector.samples).toHaveLength(18)
})

test("a genuine frame outage or blink still resets an uninterrupted fixation", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 600,
    resetOnInvalid: true,
  })
  const first = observation(800, 0)
  collector.add(first, 1100)
  collector.add(first, 1400)
  expect(collector.samples).toHaveLength(1)
  collector.add(first, 1801)
  expect(collector.samples).toHaveLength(0)
  collector.add(observation(1900, 0), 2200)
  collector.add({ ...observation(2300, 0), reason: "blink" }, 2400)
  expect(collector.samples).toHaveLength(0)
})

function partialIrObservation(timestamp: number): RemoteObservation {
  return {
    ...observation(timestamp, 0),
    reason: "Pupil not clear. Move closer or adjust IR lighting.",
    quality: 0,
    feature: null,
    eyes: [{ center: [100, 100], radius: 6 }],
    eyeRegions: [
      { x: 70, y: 80, width: 60, height: 40 },
      { x: 170, y: 80, width: 60, height: 40 },
    ],
    vectors: {
      coordinateSpace: "camera-image-x-right-y-down-z-toward-camera",
      face: null,
      leftEye: null,
      rightEye: {
        side: "right",
        source: "ir-pupil",
        origin: [100, 100],
        center: [100, 100],
        eyeWidth: 50,
        local: [0, 0],
        camera: [0, 0],
      },
    },
  }
}

test("an enabled short single-eye IR dropout pauses without recording missing gaze", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 600,
    resetOnInvalid: true,
    partialEyeGraceMs: 250,
  })
  for (let frame = 0; frame < 18; frame++) {
    const timestamp = 800 + frame * 150
    collector.add(observation(timestamp, 0), timestamp)
    const missing = partialIrObservation(timestamp + 50)
    collector.add(missing, timestamp + 50)
    expect(collector.samples.length).toBe(frame + 1)
  }
  expect(collector.complete).toBe(true)
  expect(
    collector.samples.every((sample) => sample.observation.reason === null)
  ).toBe(true)
})

test("IR dropout grace cannot keep a blink, lost face, stale frame, changed camera geometry or video source", () => {
  const partial = partialIrObservation(900)
  const cases: RemoteObservation[] = [
    { ...partial, reason: "blink" },
    { ...partial, pose: null },
    { ...partial, eyes: [] },
    { ...partial, vectors: undefined },
    { ...partial, source: "video" },
    { ...partial, width: 1280 },
    { ...partial, timestamp: 700 },
    { ...partial, timestamp: 1001 },
    { ...partial, eyes: [{ center: [NaN, 100], radius: 6 }] },
  ]
  for (const missing of cases) {
    const collector = new TargetCollector([0.5, 0.5], 0, 0, {
      minimumSamples: 18,
      minimumDurationMs: 600,
      resetOnInvalid: true,
      partialEyeGraceMs: 250,
    })
    collector.add(observation(800, 0), 800)
    collector.add(missing, 1000)
    expect(collector.samples).toHaveLength(0)
  }
})

test("a longer partial-eye outage clears the hold and resumed wrong gaze cannot bypass fixation checks", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 600,
    resetOnInvalid: true,
    partialEyeGraceMs: 250,
    accepts: (reading) => reading.feature?.[0] === 0.1,
  })
  collector.add(observation(800, 0), 800)
  collector.add(partialIrObservation(900), 900)
  expect(collector.samples).toHaveLength(1)
  collector.add(partialIrObservation(1100), 1100)
  expect(collector.samples).toHaveLength(0)
  collector.add(observation(1200, 0), 1200)
  collector.add(partialIrObservation(1300), 1300)
  collector.add({ ...observation(1400, 0), feature: [0.8, 0.2, 0] }, 1400)
  expect(collector.samples).toHaveLength(0)
})

test("a fixation pause neither records the outlier nor clears earlier real samples", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 600,
    resetOnInvalid: true,
    accepts: (reading) => (reading.feature![0] > 0.5 ? "pause" : true),
  })
  collector.add(observation(800, 0), 800)
  const paused = { ...observation(900, 0), feature: [0.9, 0.9, 0] }
  expect(collector.add(paused, 900)).toBe(false)
  expect(collector.samples).toHaveLength(1)
  collector.add(observation(1000, 0), 1000)
  expect(collector.samples).toHaveLength(2)
  collector.add(
    { ...observation(1100, 0), reason: "blink", feature: null },
    1100
  )
  expect(collector.samples).toHaveLength(0)
})

test("paused detector time cannot finish the required fixation duration", () => {
  const collector = new TargetCollector([0.5, 0.5], 0, 0, {
    minimumSamples: 18,
    minimumDurationMs: 600,
    resetOnInvalid: true,
    accepts: (reading) => (reading.feature![0] > 0.5 ? "pause" : true),
  })
  for (let index = 0; index < 20; index++) {
    const timestamp = 800 + index * 33
    const reading = observation(timestamp, 0)
    if (index === 10 || index === 11) reading.feature = [0.9, 0.9, 0]
    collector.add(reading, timestamp)
  }
  expect(collector.samples).toHaveLength(18)
  expect(collector.complete).toBe(false)
  for (let index = 20; index < 23; index++) {
    const timestamp = 800 + index * 33
    collector.add(observation(timestamp, 0), timestamp)
  }
  expect(collector.complete).toBe(true)
})
