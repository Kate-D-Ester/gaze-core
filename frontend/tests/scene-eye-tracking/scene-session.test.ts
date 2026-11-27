import type { TrackerController } from "../../apps/web/src/features/eye-tracking/use-tracker.types"
import type { SceneCamera } from "../../apps/web/src/features/scene-eye-tracking/scene-camera"
import { DEFAULT_CAMERA_TRANSFORM } from "../../apps/web/src/features/eye-tracking/camera-transform"
import {
  stableSceneCameraKey,
  stableSceneSetupKey,
} from "../../apps/web/src/features/scene-eye-tracking/use-scene-session"
import { expect, test } from "bun:test"
import { SceneSession } from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import {
  BINOCULAR_CALIBRATION_TARGETS,
  CALIBRATION_TARGETS,
  FIVE_POINT_CALIBRATION_TARGETS,
  VALIDATION_TARGETS,
} from "../../apps/web/src/features/scene-eye-tracking/calibration"
import type {
  SceneObservation,
  HandObservation,
} from "../../apps/web/src/features/scene-eye-tracking/scene.types"
import type { Vector3 } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import {
  createSessionLog,
  appendMeasurement,
  exportSessionCsv,
} from "../../apps/web/src/features/scene-eye-tracking/session"

import { calibrate, collectValidation } from "./fixtures"

test("five-point hand calibration captures both eyes automatically at one distance", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  session.startCapture("calibration", { fixedDistance: true })
  const targets = [
    [0.5, 0.5],
    [0.15, 0.15],
    [0.77, 0.27],
    [0.85, 0.85],
    [0.15, 0.85],
  ]
  let id = 0
  const feed = (x: number, y: number, count = 32) => {
    for (let frame = 0; frame < count; frame++) {
      const timestamp = ++id * 50
      session.addEye({
        id,
        timestamp,
        feature: [0.8 + x + 0.3 * y, -0.3 + 0.65 * y - 0.1 * x],
        secondEye: [-0.4 - 0.6 * x + 0.05 * y, 0.2 + y + 0.2 * x],
        confidence: 0.95,
        valid: true,
      })
      session.observeHand(handAt(id, timestamp, x, y), timestamp)
    }
  }
  for (const [x, y] of targets) {
    expect(session.getSnapshot().collection?.target).toEqual([x, y])
    feed(x, y)
    expect(session.getSnapshot().depthSweep).toBeFalsy()
  }
  const state = session.getSnapshot()
  expect(state.calibration?.holds.map(({ target }) => target)).toEqual(targets)
  expect(state.calibration?.binocular).toBeDefined()
  expect(state.calibration?.geometry).toBeUndefined()
  expect(state.capture).toBeNull()
  expect(state.validation).toBeNull()

  session.startCapture("validation")
  for (const [x, y] of VALIDATION_TARGETS) {
    feed(x, y, 1)
    session.lockPoint()
    feed(x, y)
  }
  expect(session.getSnapshot().validation?.passed).toBe(true)
  expect(session.getSnapshot().validation?.pixelRms).toBeLessThan(1)

  session.restoreCalibration({
    calibration: state.calibration!,
    method: "hand",
    offset: [0, 0],
    delayMs: 0,
  })
  expect(session.getSnapshot().reusedCalibration).toBe(true)
  session.startCapture("calibration", { fixedDistance: true })
  for (const [x, y] of targets) feed(x, y)
  expect(session.getSnapshot().reusedCalibration).toBe(false)
  expect(session.getSnapshot().validation).toBeNull()
})

test.each(["two distances", "one distance"])(
  "binocular calibration at %s retries the suspect hold and still checks five fresh points",
  (mode) => {
    const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
    session.setBinocular(true)
    session.startCapture("calibration")
    let id = 0
    const feed = (x: number, y: number, disparity: number, verticalError = 0) => {
      const timestamp = ++id * 50
      session.addEye({
        id,
        timestamp,
        feature: [x - 0.5 + disparity, y - 0.5 + verticalError],
        secondEye: [x - 0.5, y - 0.5 + verticalError],
        confidence: 0.9,
        valid: true,
      })
      session.observeHand(handAt(id, timestamp, x, y), timestamp)
    }
    const hold = (x: number, y: number, disparity: number, verticalError = 0) => {
      session.lockPoint()
      for (let frame = 0; frame < 32; frame++) feed(x, y, disparity, verticalError)
    }
    hold(0.5, 0.5, 0.08)
    expect(session.getSnapshot().depthSweep).toBe("ready")
    if (mode === "one distance") {
      session.continueAtWorkingDistance()
    } else {
      session.startDepthSweep()
      for (let frame = 0; frame < 32; frame++) feed(0.5, 0.5, 0.08 - frame * 0.002)
      session.finishDepthSweep()
    }
    expect(session.getSnapshot().depthSweep).toBeNull()
    const targets =
      mode === "one distance"
        ? FIVE_POINT_CALIBRATION_TARGETS
        : BINOCULAR_CALIBRATION_TARGETS
    for (const [index, [x, y]] of targets.entries()) {
      if (!index) continue
      const disparity = mode === "two distances" && index % 2 ? 0.079 : 0.08
      hold(x, y, disparity, index === 1 ? 0.25 : 0)
    }
    const failure = session.getSnapshot().fitFailure
    expect(failure?.retryIndex).toBe(1)
    expect(failure?.holds).toHaveLength(targets.length)

    session.retryCalibrationPoint()
    expect(session.getSnapshot().collection?.target).toEqual([0.15, 0.15])
    expect(session.getSnapshot().collection?.holds).toHaveLength(targets.length - 1)
    session.cancelCapture()
    expect(session.getSnapshot().fitFailure).toBe(failure)
    session.retryCalibrationPoint()
    // The stationary holds have little disparity variation on their own.
    // The retry still needs the sweep to fit the depth mode after cancellation.
    hold(0.15, 0.15, mode === "two distances" ? 0.079 : 0.08)
    const state = session.getSnapshot()
    expect(state.calibration?.holds.map(({ region }) => region)).toEqual(
      mode === "one distance" ? [4, 0, 2, 8, 6] : [4, 0, 1, 5, 2, 7, 8, 3, 6]
    )
    expect(state.calibration?.holds.filter((_, index) => index !== 1)).toEqual(
      failure?.holds.filter((_, index) => index !== 1)
    )
    if (mode === "one distance") {
      expect(state.capture).toBeNull()
      session.startCapture("validation")
    } else {
      expect(state.capture).toBe("validation")
    }
    expect(state.validation).toBeNull()
    for (const [x, y] of VALIDATION_TARGETS) {
      if (mode === "one distance") feed(x, y, 0.08)
      hold(x, y, 0.08)
    }
    expect(session.getSnapshot().validation?.passed).toBe(true)
    expect(session.getSnapshot().validation?.points).toHaveLength(5)
  }
)

test.each([false, true])(
  "a valid depth sweep saves only after an explicit finish request (early request: %s)",
  (finishEarly) => {
    const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
    session.setBinocular(true)
    session.startCapture("calibration")
    let id = 0
    const feed = (common: number, disparity: number, valid = true) => {
      const timestamp = ++id * 50
      session.addEye(
        {
          id,
          timestamp,
          feature: valid ? [common + disparity / 2, 0] : null,
          secondEye: [common - disparity / 2, 0],
          confidence: valid ? 0.95 : 0,
          valid,
        },
        timestamp
      )
      session.observeHand(handAt(id, timestamp), timestamp)
    }
    session.lockPoint()
    for (let i = 0; i < 40; i++) feed(0, 0.08)
    expect(session.getSnapshot().depthSweep).toBe("ready")
    session.startDepthSweep()
    if (finishEarly) {
      session.finishDepthSweep()
      expect(session.getSnapshot().depthSweepFinishRequested).toBe(true)
    }
    // Looking around at a fixed depth is not a depth calibration.
    for (let i = 0; i < 260; i++) feed(0.02 * Math.sin(i / 8), 0.08)
    expect(session.getSnapshot().depthSweep).toBe("recording")
    expect(session.getSnapshot().depthSweepSamples).toBeGreaterThan(120)
    // Independent detector jitter is not a deliberate near/far movement either.
    for (let i = 0; i < 70; i++) feed(0, 0.08 + 0.012 * Math.sin(i * 1.7))
    expect(session.getSnapshot().depthSweep).toBe("recording")
    // Missing samples and a single extreme fit must not create depth coverage.
    for (let i = 0; i < 20; i++) feed(0, 0.3, false)
    feed(0, 0.3)
    expect(session.getSnapshot().depthSweep).toBe("recording")
    for (let i = 0; i < 70; i++) feed(0, 0.08 + 0.03 * Math.sin(i / 16))
    if (!finishEarly) {
      expect(session.getSnapshot().depthSweep).toBe("recording")
      expect(session.getSnapshot().depthSweepReady).toBe(true)
      // Stopping movement while reaching for Finish must not discard a valid sweep.
      for (let i = 0; i < 90; i++) feed(0, 0.08)
      session.finishDepthSweep()
    }
    expect(session.getSnapshot().depthSweep).toBeNull()
    expect(session.getSnapshot().depthSweepFinishRequested).toBe(false)
    expect(session.getSnapshot().collection?.holds).toHaveLength(1)
  }
)
test("a depth sweep recognizes steady movement with uneven frame intervals", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  session.startCapture("calibration")
  session.lockPoint()
  let id = 0
  let timestamp = 0
  const feed = (interval: number, disparity: number) => {
    id++
    timestamp += interval
    session.addEye(
      {
        id,
        timestamp,
        feature: [disparity / 2, 0],
        secondEye: [-disparity / 2, 0],
        confidence: 0.95,
        valid: true,
      },
      timestamp
    )
    session.observeHand(handAt(id, timestamp), timestamp)
  }
  for (let i = 0; i < 40; i++) feed(50, 0.08)
  session.startDepthSweep()
  session.finishDepthSweep()
  let elapsed = 0
  for (let i = 0; i < 12; i++) {
    const interval = i % 6 === 5 ? 250 : 70
    elapsed += interval
    feed(interval, 0.08 - 0.000035 * elapsed)
  }
  expect(session.getSnapshot().depthSweep).toBeNull()
})
test.each([
  { interval: 125, handLatency: 110, eyeLatency: 135 },
  { interval: 200, handLatency: 175, eyeLatency: 215 },
])(
  "all nine binocular points and five checks complete with late eye worker results (%j)",
  ({ interval, handLatency, eyeLatency }) => {
    const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
    session.setBinocular(true)
    session.startCapture("calibration")
    let id = 0
    const feed = (x: number, y: number, depth: number) => {
      const timestamp = ++id * interval
      const horizontal = (x - 0.5) * (depth - 0.06) + 0.08
      const vertical = (y - 0.5) * (depth - 0.06) - 0.04
      // Capture times agree, but the slower eye worker delivers its result
      // after the hand result and after the old pairing deadline.
      session.observeHand(handAt(id, timestamp, x, y), timestamp + handLatency)
      session.checkCaptureFreshness(timestamp + handLatency)
      session.addEye(
        {
          id,
          timestamp,
          feature: [(horizontal + 0.032) / depth, vertical / depth],
          secondEye: [(horizontal - 0.032) / depth, vertical / depth],
          confidence: 0.9,
          valid: true,
        },
        timestamp + eyeLatency
      )
    }
    const hold = (x: number, y: number, depth: number) => {
      const before = session.getSnapshot().collection!.holds.length
      session.lockPoint()
      for (let frame = 0; frame < 32; frame++) {
        feed(x, y, depth)
        if (session.getSnapshot().collection!.holds.length !== before) break
      }
    }
    for (const [index, [x, y]] of BINOCULAR_CALIBRATION_TARGETS.entries()) {
      hold(x, y, index % 2 ? 1.2 : 0.45)
      if (index === 0) {
        expect(session.getSnapshot().depthSweep).toBe("ready")
        session.startDepthSweep()
        for (let frame = 0; frame < 24; frame++) {
          feed(x, y, 0.45 + frame * 0.025)
        }
        session.finishDepthSweep()
        expect(session.getSnapshot().depthSweep).toBeNull()
      } else if (index < 8) {
        expect(session.getSnapshot().collection?.holds).toHaveLength(index + 1)
      }
    }
    const calibration = session.getSnapshot().calibration
    expect(calibration?.holds).toHaveLength(9)
    expect(
      calibration?.holds.every(({ pairs }) =>
        pairs.every((pair) => pair.eyeTimestamp === pair.sceneTimestamp)
      )
    ).toBe(true)
    expect(session.getSnapshot().capture).toBe("validation")
    for (const [x, y] of VALIDATION_TARGETS) hold(x, y, 0.75)
    expect(session.getSnapshot().validation?.passed).toBe(true)
    expect(session.getSnapshot().collection?.holds).toHaveLength(5)
  }
)
test("binocular capture settles from several pairs when the first gaze reading is an outlier", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  session.startCapture("calibration")
  session.lockPoint()
  for (let id = 1; id <= 27; id++) {
    const timestamp = id * 50
    session.addEye({
      id,
      timestamp,
      feature: [0, 0],
      secondEye: [id === 1 ? -0.04 : 0, 0],
      confidence: 0.9,
      valid: true,
    })
    session.observeHand(handAt(id, timestamp), timestamp)
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold?.pairs).toHaveLength(20)
  expect(hold?.pairs.every((pair) => pair.eyeId >= 8)).toBe(true)
})
test("binocular accuracy checks retain the raw jitter after waiting for steady pairs", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  const profile = calibrate().s.getSnapshot().calibration!
  session.restoreCalibration({
    calibration: {
      ...profile,
      binocular: {
        secondEyeAlignment: [
          [0.05, 1, 0],
          [0, 0, 1],
        ],
        coefficients: [
          [0.5, 1, 0, 0, 0],
          [0.5, 0, 1, 0, 0],
        ],
        mean: [0, 0, 0, 0],
        scale: [1, 1, 1, 1],
      },
    },
    method: "hand",
    offset: [0, 0],
    delayMs: 0,
  })
  session.startCapture("validation")
  session.lockPoint()
  const [x, y] = VALIDATION_TARGETS[0]
  const jitterIds = new Set<number>()
  for (let id = 1; id <= 70; id++) {
    const timestamp = id * 80
    const jitter = id % 3 === 0 ? 0.026 * (id % 2 ? -1 : 1) : 0
    if (jitter) jitterIds.add(id)
    session.addEye({
      id,
      timestamp,
      valid: true,
      confidence: 0.9,
      feature: [x - 0.5, y - 0.5],
      secondEye: [x - 0.55 + jitter, y - 0.5],
    })
    session.observeHand(handAt(id, timestamp, x, y), timestamp)
  }
  const holds = session.getSnapshot().collection?.holds
  expect(holds).toHaveLength(1)
  expect(holds?.[0].pairs.some((pair) => jitterIds.has(pair.eyeId))).toBe(true)
})
test("automatically fits and validates 3D binocular gaze without entering measurements", () => {
  const session = new SceneSession()
  session.setBinocular(true)
  session.startCapture("calibration")
  let id = 0
  const feed = (x: number, y: number, depth: number) => {
    const scenePoint: Vector3 = [
      (x - 0.5) * depth,
      (y - 0.5) * depth * 0.75,
      depth,
    ]
    const ray = (center: Vector3) => ({
      origin: [0, 0, 60] as Vector3,
      direction: [
        center[0] - scenePoint[0],
        scenePoint[1] - center[1],
        center[2] - scenePoint[2],
      ] as Vector3,
    })
    const first = ray([-78, 10, -15])
    const second = ray([-15, 10, -15])
    const feature = (direction: Vector3): [number, number] => [
      direction[0] / -direction[2],
      direction[1] / -direction[2],
    ]
    const time = ++id * 50
    session.addEye(
      {
        id,
        timestamp: time,
        feature: feature(first.direction),
        secondEye: feature(second.direction),
        rays: { first, second },
        confidence: 0.95,
        valid: true,
      },
      time
    )
    session.observeHand(handAt(id, time, x, y), time)
    return time
  }
  const hold = (x: number, y: number, depth: number) => {
    for (let frame = 0; frame < 35; frame++) {
      feed(x, y, depth)
      if (session.getSnapshot().collection?.canLock) session.lockPoint()
    }
  }
  hold(0.5, 0.5, 450)
  expect(session.getSnapshot().depthSweep).toBe("ready")
  session.startDepthSweep()
  for (let frame = 0; frame < 60; frame++)
    feed(0.5, 0.5, 350 + 650 * (1 - Math.abs(frame - 30) / 30))
  session.finishDepthSweep()
  for (const [index, [x, y]] of BINOCULAR_CALIBRATION_TARGETS.entries()) {
    if (index) hold(x, y, index % 2 ? 900 : 450)
  }
  expect(session.getSnapshot().calibration?.geometry?.assumedEyeSpacingMm).toBe(
    63
  )
  expect(session.getSnapshot().capture).toBe("validation")
  for (const [x, y] of VALIDATION_TARGETS) hold(x, y, 750)
  expect(session.getSnapshot().validation?.passed).toBe(true)
  expect(session.getSnapshot().validation?.angularRmsDegrees).toBeDefined()
  const referenceTime = feed(0.5, 0.5, 450)
  session.measure(handAt(id, referenceTime).scene, referenceTime)
  expect(
    session.getSnapshot().measurement?.geometry3D?.relativeDistance
  ).toBeCloseTo(1, 3)
  const nearTime = feed(0.5, 0.5, 225)
  session.measure(handAt(id, nearTime).scene, nearTime)
  const nearRatio =
    session.getSnapshot().measurement?.geometry3D?.relativeDistance
  expect(nearRatio).toBeCloseTo(
    Math.hypot(46.5, -10, 240) / Math.hypot(46.5, -10, 465),
    2
  )
  const farTime = feed(0.5, 0.5, 900)
  session.measure(handAt(id, farTime).scene, farTime)
  expect(
    session.getSnapshot().measurement?.geometry3D?.relativeDistance
  ).toBeCloseTo(Math.hypot(46.5, -10, 915) / Math.hypot(46.5, -10, 465), 2)
  const time = feed(0.73, 0.41, 1000)
  session.measure(handAt(id, time).scene, time)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
  expect(
    session.getSnapshot().measurement?.geometry3D?.distanceMm
  ).toBeGreaterThan(0)
  session.addEye({
    id: ++id,
    timestamp: time + 50,
    feature: null,
    confidence: 0,
    valid: false,
  })
  session.measure(handAt(id, time + 50).scene, time + 50)
  expect(
    session.getSnapshot().measurement?.geometry3D?.relativeDistance
  ).toBeUndefined()
}, 20000)
test("a single scene calibration collects nine paired points, checks five new points and pauses on pupil loss", () => {
  const session = new SceneSession()
  session.setBinocular(true)
  session.startCapture("calibration")
  let id = 0
  function feed(depth: number, x: number, y: number) {
    const time = ++id * 50
    const horizontal = (x - 0.5) * (depth - 0.06) + 0.08
    const vertical = (y - 0.5) * (depth - 0.06) - 0.04
    session.addEye(
      {
        id,
        timestamp: time,
        feature: [(horizontal + 0.032) / depth, vertical / depth],
        secondEye: [(horizontal - 0.032) / depth, vertical / depth],
        confidence: 0.95,
        valid: true,
      },
      time
    )
    return time
  }
  function collect(targets: readonly [number, number][], depth: number) {
    for (const [x, y] of targets) {
      for (let frame = 0; frame < 35; frame++) {
        const time = feed(depth, x, y)
        session.observeHand(handAt(id, time, x, y), time)
        if (session.getSnapshot().collection?.canLock) session.lockPoint()
      }
    }
  }
  collect([[0.54, 0.53]], 0.45)
  expect(session.getSnapshot().depthSweep).toBe("ready")
  expect(session.getSnapshot().collection?.holds[0].target[0]).toBeCloseTo(0.54)
  session.startDepthSweep()
  expect(session.getSnapshot().depthSweep).toBe("recording")
  for (let frame = 0; frame < 25; frame++) {
    const time = feed(0.45, 0.54, 0.53)
    session.observeHand(handAt(id, time, 0.54, 0.53), time)
  }
  expect(session.getSnapshot().depthSweepReady).toBe(false)
  expect(session.getSnapshot().depthSweep).toBe("recording")
  for (let frame = 0; frame < 60; frame++) {
    const depth = 0.45 + 0.75 * (1 - Math.abs(frame - 30) / 30)
    const x = 0.5 + 0.025 * Math.sin(frame / 10)
    const time = feed(depth, x, 0.5)
    session.observeHand(handAt(id, time, x, 0.5), time)
  }
  expect(session.getSnapshot().depthSweepSamples).toBeGreaterThan(10)
  session.finishDepthSweep()
  expect(session.getSnapshot().depthSweep).toBeNull()
  for (const [index, target] of BINOCULAR_CALIBRATION_TARGETS.entries()) {
    if (index === 0) continue
    collect([target], index % 2 ? 1.2 : 0.45)
  }
  expect(session.getSnapshot().calibration?.holds).toHaveLength(9)
  expect(session.getSnapshot().capture).toBe("validation")
  const checkTargets = VALIDATION_TARGETS.map(([x, y], index) =>
    index === 0
      ? ([x + 0.01, y] as [number, number])
      : ([x, y] as [number, number])
  )
  collect(checkTargets, 0.75)
  expect(session.getSnapshot().validation?.passed).toBe(true)
  expect(session.getSnapshot().validation?.points?.[0].target[0]).toBeCloseTo(
    0.31
  )
  expect(session.getSnapshot().capture).toBeNull()
  const time = feed(0.9, 0.73, 0.41)
  session.measure(handAt(id, time).scene, time)
  expect(session.getSnapshot().measurement?.valid).toBe(true)
  expect(session.getSnapshot().measurement?.position?.[0]).toBeCloseTo(0.73, 2)
  session.addEye({
    id: ++id,
    timestamp: time + 50,
    feature: null,
    confidence: 0,
    valid: false,
  })
  session.measure(handAt(id, time + 50).scene, time + 50)
  expect(session.getSnapshot().measurement?.position).toBeNull()
})

test("a failed check retains a fresh unverified gaze preview but cannot mark it valid or hide pupil loss", () => {
  const { s, id } = calibrate(false)
  const collected = collectValidation(s, id, () => [0.06, -0.04])
  expect(s.getSnapshot().validation?.passed).toBe(false)
  expect(s.getSnapshot().notice).toContain("px RMS")
  expect(s.getSnapshot().notice).not.toContain(
    "Recalibrate at your working distance"
  )
  s.addEye({
    id: collected.id + 1,
    timestamp: collected.time + 50,
    feature: [0.06, -0.04],
    confidence: 0.95,
    valid: true,
  })
  s.measure(
    handAt(collected.id + 1, collected.time + 50).scene,
    collected.time + 50
  )
  expect(s.getSnapshot().measurement?.position![0]).toBeCloseTo(0.56)
  expect(s.getSnapshot().measurement?.preview).toBe(true)
  expect(s.getSnapshot().measurement?.valid).toBe(false)
  s.addEye({
    id: collected.id + 2,
    timestamp: collected.time + 100,
    feature: null,
    confidence: 0,
    valid: false,
  })
  s.measure(
    handAt(collected.id + 2, collected.time + 100).scene,
    collected.time + 100
  )
  expect(s.getSnapshot().measurement?.position).toBeNull()
  expect(s.getSnapshot().measurement?.preview).toBe(false)
})
test("an isolated validation failure repeats one fresh hold while keeping the nine-point mapping and four good checks", () => {
  const { s, id } = calibrate(false)
  const mapping = s.getSnapshot().calibration
  const collected = collectValidation(s, id, (index) =>
    index === 2 ? [0.14, 0] : [0, 0]
  )
  expect(s.getSnapshot().validation?.passed).toBe(false)
  expect(s.getSnapshot().validation?.retryIndex).toBe(2)
  s.retryValidationPoint()
  expect(s.getSnapshot().calibration).toBe(mapping)
  expect(s.getSnapshot().capture).toBe("validation")
  expect(s.getSnapshot().collection?.holds).toHaveLength(4)
  expect(s.getSnapshot().collection?.target).toEqual(VALIDATION_TARGETS[2])
  collectValidation(s, collected.id, () => [0, 0], [VALIDATION_TARGETS[2]])
  expect(s.getSnapshot().validation?.passed).toBe(true)
  expect(s.getSnapshot().calibration).toBe(mapping)
})
test("a fitted mapping remains untrusted until the independent validation passes", () => {
  const { s, id, time } = calibrate(false)
  expect(s.getSnapshot().calibration).not.toBeNull()
  expect(s.getSnapshot().capture).toBe("validation")
  s.measure(handAt(id, time).scene, time)
  expect(s.getSnapshot().measurement?.valid).toBe(false)
})
test("changing offset prevents a single-point retry from reusing validation points that supplied the correction", () => {
  const { s, id } = calibrate(false)
  collectValidation(s, id, (index) => (index === 2 ? [0.14, 0] : [0, 0]))
  s.setOffset([0.01, 0])
  s.retryValidationPoint()
  expect(s.getSnapshot().capture).toBeNull()
  expect(s.getSnapshot().validation?.passed).toBe(false)
})
test("an inconsistent fit offers an explicit retry without looping and retains eight points when chosen", () => {
  const s = new SceneSession()
  const completed = new Set<unknown>()
  s.subscribe(() => {
    const c = s.getSnapshot().collection
    if (c?.status === "saved") completed.add(c.holds.at(-1))
  })
  s.startCapture("calibration")
  let id = 0
  for (const [index, [x, y]] of CALIBRATION_TARGETS.entries())
    for (let frame = 0; frame < 35; frame++) {
      id++
      s.addEye({
        id,
        timestamp: id * 50,
        feature: [x - 0.5 + (index === 1 ? 0.2 : 0), y - 0.5],
        confidence: 0.95,
        valid: true,
      })
      s.observeHand(handAt(id, id * 50, x, y), id * 50)
      if (s.getSnapshot().collection?.canLock) s.lockPoint()
    }
  expect(s.getSnapshot().capture).toBeNull()
  expect(s.getSnapshot().fitFailure).not.toBeNull()
  expect(completed.size).toBe(9)
  s.retryCalibrationPoint()
  expect(s.getSnapshot().capture).toBe("calibration")
  expect(s.getSnapshot().collection!.holds).toHaveLength(8)
  expect(s.getSnapshot().collection!.target).toEqual([0.15, 0.15])
  expect(s.getSnapshot().notice.toLowerCase()).toContain("top left")
  for (let frame = 0; frame < 35; frame++) {
    id++
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [-0.35, -0.35],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50, 0.15, 0.15), id * 50)
    if (s.getSnapshot().collection?.canLock) s.lockPoint()
  }
  expect(s.getSnapshot().calibration).not.toBeNull()
  expect(s.getSnapshot().capture).toBe("validation")
})
test("collapsed gaze data gives an eye-model diagnosis instead of blaming fingertip fixation", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  let id = 0
  for (const [x, y] of CALIBRATION_TARGETS)
    for (let frame = 0; frame < 35; frame++) {
      id++
      s.addEye({
        id,
        timestamp: id * 50,
        feature: [0, 0],
        confidence: 0.95,
        valid: true,
      })
      s.observeHand(handAt(id, id * 50, x, y), id * 50)
      if (s.getSnapshot().collection?.canLock) s.lockPoint()
    }
  expect(s.getSnapshot().calibration).toBeNull()
  expect(s.getSnapshot().notice).toMatch(/eye model/i)
})
test("live scene gaze remains available without a hand after calibration", () => {
  const { s, id, time } = calibrate()
  expect(s.getSnapshot().calibration).not.toBeNull()
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0.1, 0.2],
    confidence: 0.9,
    valid: true,
  })
  const scene: SceneObservation = {
    id: id + 1,
    timestamp: time + 50,
    width: 640,
    height: 480,
    generation: 1,
  }
  s.observeHand(
    { scene, landmarks: [], worldLandmarks: [], handedness: [] },
    time + 50
  )
  s.measure(scene, time + 50)
  const m = s.getSnapshot().measurement!
  expect(m.valid).toBe(true)
  expect(m.position![0]).toBeCloseTo(0.6, 7)
  expect(m.pixels![1]).toBeCloseTo(336, 7)
  s.measure(scene, time + 350)
  expect(s.getSnapshot().measurement?.valid).toBe(false)
})
test("post-calibration X/Y offsets shift live and exported coordinates without changing the fitted mapping", () => {
  const { s, id, time } = calibrate()
  const calibration = s.getSnapshot().calibration
  s.setOffset([16 / 640, -12 / 480])
  expect(s.getSnapshot().calibration).toBe(calibration)
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0.1, 0.2],
    confidence: 0.9,
    valid: true,
  })
  s.measure(handAt(id + 1, time + 50).scene, time + 50)
  const measurement = s.getSnapshot().measurement!
  expect(measurement.position![0]).toBeCloseTo(0.625)
  expect(measurement.position![1]).toBeCloseTo(0.675)
  expect(measurement.pixels![0]).toBeCloseTo(400)
  expect(measurement.pixels![1]).toBeCloseTo(324)
  expect(measurement.valid).toBe(true)
  expect(measurement.estimated).toBe(true)
  expect(measurement.reason).toContain("accuracy not rechecked")
  expect(s.getSnapshot().validation?.passed).toBe(true)
  const log = createSessionLog(time, { gazeOffset: s.getSnapshot().offset })
  appendMeasurement(log, measurement)
  const exported = exportSessionCsv(log).split("\n")[1].split(",")
  expect(Number(exported[9])).toBeCloseTo(400)
  expect(Number(exported[10])).toBeCloseTo(324)
})
test("offset edits clear the old trace and reset only when the source setup changes", () => {
  const { s, id, time } = calibrate()
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0, 0],
    confidence: 0.9,
    valid: true,
  })
  s.measure(handAt(id + 1, time + 50).scene, time + 50)
  expect(s.getSnapshot().trace.length).toBeGreaterThan(0)
  s.setOffset([0.01, 0.02])
  expect(s.getSnapshot().trace).toEqual([])
  expect(s.getSnapshot().measurement).toBeNull()
  expect(s.getSnapshot().notice).toBe("")
  s.startCapture("calibration")
  expect(s.getSnapshot().offset).toEqual([0.01, 0.02])
  const fitted = calibrate().s
  fitted.setOffset([0.01, 0.02])
  fitted.invalidate()
  expect(fitted.getSnapshot().offset).toEqual([0, 0])
})
test("offsets cannot admit corrupt input, bypass validation, or hide an out-of-view gaze", () => {
  const { s, id, time } = calibrate()
  s.setOffset([NaN, 0])
  s.setOffset([2, 0])
  expect(s.getSnapshot().offset).toEqual([0, 0])
  s.setOffset([0.8, 0])
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0, 0],
    confidence: 0.9,
    valid: true,
  })
  s.measure(handAt(id + 1, time + 50).scene, time + 50)
  expect(s.getSnapshot().measurement?.position![0]).toBeCloseTo(1.3)
  expect(s.getSnapshot().measurement?.valid).toBe(false)
  const unchecked = calibrate(false)
  unchecked.s.setOffset([0.1, 0.1])
  expect(unchecked.s.getSnapshot().offset).toEqual([0, 0])
  unchecked.s.measure(
    handAt(unchecked.id, unchecked.time).scene,
    unchecked.time
  )
  expect(unchecked.s.getSnapshot().measurement?.valid).toBe(false)
})
test("fresh validation measures the corrected mapping at its current offset", () => {
  const { s, id } = calibrate()
  s.setOffset([0.01, -0.01])
  s.startCapture("validation")
  let next = id
  for (const [x, y] of VALIDATION_TARGETS)
    for (let frame = 0; frame < 35; frame++) {
      next++
      s.addEye({
        id: next,
        timestamp: next * 50,
        feature: [x - 0.5, y - 0.5],
        confidence: 0.9,
        valid: true,
      })
      s.observeHand(handAt(next, next * 50, x, y), next * 50)
      if (s.getSnapshot().collection?.canLock) s.lockPoint()
    }
  expect(s.getSnapshot().offset).toEqual([0.01, -0.01])
  expect(s.getSnapshot().validation?.offset).toEqual([0.01, -0.01])
  expect(s.getSnapshot().validation?.pixelRms).toBeCloseTo(8)
  expect(s.getSnapshot().validation?.passed).toBe(true)
})
test("pupil loss suppresses a previously mapped dot and logs its reason", () => {
  const { s, id, time } = calibrate()
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: null,
    confidence: 0,
    valid: false,
  })
  s.measure(
    {
      id: id + 1,
      timestamp: time + 50,
      width: 640,
      height: 480,
      generation: 1,
    },
    time + 50
  )
  expect(s.getSnapshot().measurement?.position).toBeNull()
  expect(s.getSnapshot().measurement?.reason).toContain("pupil")
})
test("source/settings invalidation and delay changes discard calibration and pending capture", () => {
  const { s } = calibrate()
  s.invalidate("Eye setup changed")
  expect(s.getSnapshot().calibration).toBeNull()
  expect(s.getSnapshot().notice).toContain("Eye setup changed")
  s.startCapture("calibration")
  s.setDelay(100)
  expect(s.getSnapshot().capture).toBeNull()
  expect(s.getSnapshot().calibration).toBeNull()
})
test("camera-image mapping does not depend on viewport dimensions", () => {
  const { s, id, time } = calibrate()
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0, 0],
    confidence: 0.9,
    valid: true,
  })
  s.measure(
    {
      id: id + 1,
      timestamp: time + 50,
      width: 1280,
      height: 720,
      generation: 1,
    },
    time + 50
  )
  expect(s.getSnapshot().measurement!.position![0]).toBeCloseTo(0.5, 7)
  expect(s.getSnapshot().measurement!.pixels![0]).toBeCloseTo(640, 7)
})

test("nonfinite confidence and camera dimensions cannot produce live valid gaze", () => {
  const { s, id, time } = calibrate()
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0, 0],
    confidence: NaN,
    valid: true,
  })
  s.measure(
    {
      id: id + 1,
      timestamp: time + 50,
      width: 640,
      height: 480,
      generation: 1,
    },
    time + 50
  )
  expect(s.getSnapshot().measurement?.valid).toBe(false)
})

function handAt(id: number, time: number, x = 0.5, y = 0.5): HandObservation {
  return {
    scene: { id, timestamp: time, width: 640, height: 480, generation: 1 },
    landmarks: [Array.from({ length: 21 }, () => ({ x, y, z: 0 }))],
    worldLandmarks: [],
    handedness: ["Right"],
  }
}
test("a network hand reacquisition gap pauses the point without losing good samples or counting the gap", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 12; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
    if (id === 1) s.lockPoint()
  }
  const progress = s.getSnapshot().collection!.progress
  expect(progress).toBeGreaterThan(0)
  for (let id = 13; id <= 24; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand({ ...handAt(id, id * 50), landmarks: [] }, id * 50)
    s.checkCaptureFreshness(id * 50)
  }
  expect(s.getSnapshot().collection!.progress).toBe(progress)
  expect(s.getSnapshot().collection!.status).toBe("paused")
  expect(s.getSnapshot().collection!.samples).toBeGreaterThan(0)
  expect(s.getSnapshot().capture).toBe("calibration")
  for (let id = 25; id <= 32; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
  }
  expect(s.getSnapshot().collection!.holds).toHaveLength(0)
  for (let id = 33; id <= 46; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
  }
  const hold = s.getSnapshot().collection!.holds[0]
  expect(hold).toBeDefined()
  expect(
    hold.pairs.every((pair) => pair.sceneId <= 12 || pair.sceneId >= 25)
  ).toBe(true)
})
test("an isolated weak pupil frame during hand recovery does not erase the point", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 12; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
    if (id === 1) s.lockPoint()
  }
  const samples = s.getSnapshot().collection!.samples
  for (let id = 13; id <= 26; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: id === 24 ? 0.68 : 0.95,
      valid: true,
    })
    s.observeHand({ ...handAt(id, id * 50), landmarks: [] }, id * 50)
    s.checkCaptureFreshness(id * 50)
  }
  expect(s.getSnapshot().collection!.samples).toBe(samples)
  for (let id = 27; id <= 48; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
  }
  expect(s.getSnapshot().collection!.holds).toHaveLength(1)
})
test("long hand loss and actual eye interruption discard an unfinished point", () => {
  for (const interrupt of [
    "long-hand",
    "blink",
    "gaze-moved",
    "weak-pupil",
  ] as const) {
    const s = new SceneSession()
    s.startCapture("calibration")
    for (let id = 1; id <= 12; id++) {
      s.addEye({
        id,
        timestamp: id * 50,
        feature: [0, 0],
        confidence: 0.95,
        valid: true,
      })
      s.observeHand(handAt(id, id * 50), id * 50)
      if (id === 1) s.lockPoint()
    }
    expect(s.getSnapshot().collection!.samples).toBeGreaterThan(0)
    const end = interrupt === "long-hand" ? 74 : 24
    for (let id = 13; id <= end; id++) {
      s.addEye({
        id,
        timestamp: id * 50,
        feature:
          interrupt === "blink"
            ? null
            : interrupt === "gaze-moved"
              ? [0.3, 0.3]
              : [0, 0],
        confidence: interrupt === "weak-pupil" ? 0.68 : 0.95,
        valid: interrupt !== "blink",
      })
      s.observeHand({ ...handAt(id, id * 50), landmarks: [] }, id * 50)
      s.checkCaptureFreshness(id * 50)
    }
    expect(s.getSnapshot().collection!.samples).toBe(0)
    expect(s.getSnapshot().collection!.holds).toHaveLength(0)
  }
})
test("the 2.7 second replay gap preserves samples but cannot finish a point on missing frames", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 12; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
    if (id === 1) s.lockPoint()
  }
  const samples = s.getSnapshot().collection!.samples
  for (let id = 13; id <= 66; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand({ ...handAt(id, id * 50), landmarks: [] }, id * 50)
    s.checkCaptureFreshness(id * 50)
  }
  expect(s.getSnapshot().collection!.samples).toBe(samples)
  expect(s.getSnapshot().collection!.holds).toHaveLength(0)
  for (let id = 67; id <= 90; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
  }
  expect(s.getSnapshot().collection!.holds).toHaveLength(1)
  expect(
    s
      .getSnapshot()
      .collection!.holds[0].pairs.every(
        (p) => p.sceneId <= 12 || p.sceneId >= 67
      )
  ).toBe(true)
})
test("eye frame silence during hand recovery cannot preserve an unobserved gaze hold", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 12; id++) {
    s.addEye({
      id,
      timestamp: id * 50,
      feature: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    s.observeHand(handAt(id, id * 50), id * 50)
    if (id === 1) s.lockPoint()
  }
  for (let id = 13; id <= 24; id++) {
    s.observeHand({ ...handAt(id, id * 50), landmarks: [] }, id * 50)
    s.checkCaptureFreshness(id * 50)
  }
  expect(s.getSnapshot().collection!.samples).toBe(0)
})
test("intermittent missed hand detections finish a hold using only observed pairs", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 50; id++) {
    const time = id * 50
    s.addEye({
      id,
      timestamp: time,
      feature: [0, 0],
      confidence: 0.9,
      valid: true,
    })
    const hand = handAt(id, time)
    if (id % 4 === 0) hand.landmarks = []
    s.observeHand(hand, time)
    s.checkCaptureFreshness(time)
    if (s.getSnapshot().collection?.canLock) s.lockPoint()
  }
  const hold = s.getSnapshot().collection!.holds[0]
  expect(s.getSnapshot().collection!.holds).toHaveLength(1)
  expect(hold.pairs.every((p) => p.sceneId % 4 !== 0)).toBe(true)
})
test("brief weak pupil frames pause capture without erasing a stable hold", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 55; id++) {
    const time = id * 50
    s.addEye({
      id,
      timestamp: time,
      feature: [0, 0],
      confidence: id % 5 === 0 ? 0.68 : 0.9,
      valid: true,
    })
    s.observeHand(handAt(id, time), time)
    s.checkCaptureFreshness(time)
    if (s.getSnapshot().collection?.canLock) s.lockPoint()
  }
  const collection = s.getSnapshot().collection!
  expect(collection.holds).toHaveLength(1)
  expect(collection.holds[0].pairs.every((p) => p.eyeId % 5 !== 0)).toBe(true)
})
test("a binocular point can be locked through a short miss and completed after a dropout", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  const feed = (id: number, valid: boolean) => {
    const time = id * 50
    session.addEye(
      {
        id,
        timestamp: time,
        feature: valid ? [0, 0] : null,
        secondEye: valid ? [0, 0] : undefined,
        confidence: valid ? 0.9 : 0,
        valid,
        reason: valid ? undefined : "Right eye · Pupil unavailable",
      },
      time
    )
    session.observeHand(handAt(id, time), time)
    session.checkCaptureFreshness(time)
  }
  feed(1, true)
  feed(2, false)
  expect(session.getSnapshot().collection?.canLock).toBe(true)
  session.lockPoint()
  for (let id = 3; id <= 16; id++) feed(id, true)
  const collected = session.getSnapshot().collection!
  expect(collected.samples).toBeGreaterThan(0)
  for (let id = 17; id <= 44; id++) feed(id, false)
  expect(session.getSnapshot().collection).toMatchObject({
    status: "paused",
    samples: collected.samples,
    progress: collected.progress,
    hint: "Right eye · Pupil unavailable",
  })
  for (
    let id = 45;
    id <= 85 && !session.getSnapshot().collection?.holds.length;
    id++
  )
    feed(id, true)
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold?.pairs.length).toBeGreaterThanOrEqual(20)
  expect(hold?.pairs.some((pair) => pair.eyeId >= 17 && pair.eyeId <= 44)).toBe(
    false
  )
})
test("alternating binocular misses still let fresh pairs complete a point", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  for (
    let id = 1;
    id <= 65 && !session.getSnapshot().collection?.holds.length;
    id++
  ) {
    const time = id * 50
    const valid = id % 2 === 1
    session.addEye(
      {
        id,
        timestamp: time,
        feature: valid ? [0, 0] : null,
        secondEye: valid ? [0, 0] : undefined,
        confidence: valid ? 0.9 : 0,
        valid,
      },
      time
    )
    session.observeHand(handAt(id, time), time)
    if (id === 1) session.lockPoint()
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold?.pairs.length).toBeGreaterThanOrEqual(20)
  expect(hold?.pairs.every((pair) => pair.eyeId % 2 === 1)).toBe(true)
})
test("eye misses between synchronized hand samples do not stall a stable point", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  for (
    let id = 1;
    id <= 60 && !session.getSnapshot().collection?.holds.length;
    id++
  ) {
    const timestamp = id * 50
    session.addEye({
      id: id * 2 - 1,
      timestamp: timestamp - 25,
      feature: null,
      confidence: 0,
      valid: false,
    })
    session.addEye({
      id: id * 2,
      timestamp,
      feature: [0, 0],
      secondEye: [0, 0],
      confidence: 0.9,
      valid: true,
    })
    session.observeHand(handAt(id, timestamp), timestamp)
    if (id === 1) session.lockPoint()
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold?.pairs.length).toBeGreaterThanOrEqual(33)
  expect(hold?.pairs.every((pair) => pair.eyeId % 2 === 0)).toBe(true)
})
test.each([false, true])(
  "the sample bar completes at 30 fps despite brief misses (jitter: %s)",
  (jitter) => {
    const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
    session.setBinocular(true)
    session.startCapture("calibration")
    session.lockPoint()

    for (let id = 1; id <= 150 && !session.getSnapshot().depthSweep; id++) {
      const timestamp = (id * 1000) / 30
      session.addEye({
        id: id * 2 - 1,
        timestamp: timestamp - 5.4,
        feature: null,
        confidence: 0,
        valid: false,
      })
      session.addEye({
        id: id * 2,
        timestamp,
        feature: [0, 0],
        secondEye: [
          -0.08 + (jitter && id % 3 === 0 ? (id % 2 ? -0.019 : 0.019) : 0),
          0,
        ],
        confidence: 0.9,
        valid: true,
      })
      session.observeHand(handAt(id, timestamp), timestamp)
      if (id === 45 && !jitter) {
        const collection = session.getSnapshot().collection!
        expect(collection.samples).toBeGreaterThan(20)
        expect(collection.progress).toBeGreaterThan(0.5)
      }
    }
    const { collection } = session.getSnapshot()
    expect(collection!.progress).toBe(1)
    const hold = collection!.holds[0]
    expect(hold.pairs.at(-1)!.sceneId).toBeLessThan(100)
    expect(
      hold.pairs.every(
        (pair) => pair.eyeId % 2 === 0 && pair.secondEye?.[0] === -0.08
      )
    ).toBe(true)
    expect(hold.secondEye).toEqual([-0.08, 0])
  }
)
test("a delayed hand result from an eye dropout preserves the armed point", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  const addGoodEye = (id: number, timestamp: number) =>
    session.addEye({
      id,
      timestamp,
      feature: [0, 0],
      secondEye: [0, 0],
      confidence: 0.9,
      valid: true,
    })
  for (let id = 1; id <= 14; id++) {
    addGoodEye(id, id * 50)
    session.observeHand(handAt(id, id * 50), id * 50)
    if (id === 1) session.lockPoint()
  }
  const samples = session.getSnapshot().collection!.samples
  expect(samples).toBeGreaterThan(0)
  session.addEye({
    id: 15,
    timestamp: 725,
    feature: null,
    confidence: 0,
    valid: false,
    reason: "Right eye · Reacquiring pupil",
  })
  addGoodEye(16, 780)
  // The reference was exposed during the loss but arrives after eye recovery.
  session.observeHand(handAt(15, 730), 785)
  expect(session.getSnapshot().collection).toMatchObject({
    status: "paused",
    samples,
    hint: "Right eye · Reacquiring pupil",
  })
  for (
    let id = 17;
    id <= 50 && !session.getSnapshot().collection?.holds.length;
    id++
  ) {
    const time = 780 + (id - 16) * 50
    addGoodEye(id, time)
    session.observeHand(handAt(id, time), time)
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold?.pairs.some((pair) => pair.sceneId <= 14)).toBe(true)
  expect(hold?.pairs.some((pair) => pair.sceneId === 15)).toBe(false)
})
test("a late pupil miss keeps an armed hold when the latest hand was captured later", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  for (let id = 1; id <= 14; id++) {
    const time = id * 50
    session.addEye(
      {
        id,
        timestamp: time - 25,
        feature: [0, 0],
        secondEye: [0, 0],
        confidence: 0.9,
        valid: true,
      },
      time + 90
    )
    session.observeHand(handAt(id, time), time + 105)
    if (id === 1) session.lockPoint()
  }
  const before = session.getSnapshot().collection!
  expect(before.samples).toBeGreaterThan(0)
  session.addEye(
    {
      id: 15,
      timestamp: 690,
      feature: null,
      confidence: 0,
      valid: false,
      reason: "Right eye · Reacquiring pupil",
    },
    810
  )
  expect(session.getSnapshot().collection).toMatchObject({
    armed: true,
    status: "paused",
    samples: before.samples,
    progress: before.progress,
  })
})
test("a short pupil miss does not discard a fingertip waiting for its eye pair", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  for (
    let id = 1;
    id <= 55 && !session.getSnapshot().collection?.holds.length;
    id++
  ) {
    const time = id * 50
    session.observeHand(handAt(id, time), time + 2)
    if (id > 1) {
      session.addEye(
        {
          id: id * 2 - 1,
          timestamp: time - 18,
          feature: null,
          confidence: 0,
          valid: false,
        },
        time + 4
      )
    }
    session.addEye(
      {
        id: id * 2,
        timestamp: time + 8,
        feature: [0, 0],
        secondEye: [0, 0],
        confidence: 0.9,
        valid: true,
      },
      time + 15
    )
    if (id === 1) session.lockPoint()
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold).toBeDefined()
  expect(
    hold?.pairs.every(
      (pair) =>
        pair.eyeId % 2 === 0 && pair.eyeTimestamp === pair.sceneTimestamp + 8
    )
  ).toBe(true)
})
test("a hand result can wait briefly for its matching binocular eye frames", () => {
  const session = new SceneSession("hand", 2000)
  session.setBinocular(true)
  session.startCapture("calibration")
  for (
    let id = 1;
    id <= 55 && !session.getSnapshot().collection?.holds.length;
    id++
  ) {
    const timestamp = id * 50
    session.addEye({
      id: id * 2 - 1,
      timestamp: timestamp - 18,
      feature: null,
      confidence: 0,
      valid: false,
    })
    session.observeHand(handAt(id, timestamp), timestamp + 2)
    session.addEye(
      {
        id: id * 2,
        timestamp: timestamp + 8,
        feature: [0, 0],
        secondEye: [0, 0],
        confidence: 0.9,
        valid: true,
      },
      timestamp + 15
    )
    if (id === 1) session.lockPoint()
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold).toBeDefined()
  expect(
    hold?.pairs.every((pair) => pair.eyeTimestamp - pair.sceneTimestamp === 8)
  ).toBe(true)
})
test("binocular hand calibration can arm during a dropout and waits for the correct region", () => {
  const session = new SceneSession("hand", 2000, {
    allowEarlyHandLock: true,
  })
  session.setBinocular(true)
  session.startCapture("calibration")
  expect(session.getSnapshot().collection?.canLock).toBe(true)
  session.lockPoint()
  for (let id = 1; id <= 40; id++) {
    const time = id * 50
    session.addEye({
      id,
      timestamp: time,
      feature: [0, 0],
      secondEye: id > 8 ? [0, 0] : undefined,
      confidence: 0.95,
      valid: id > 8,
    })
    session.observeHand(handAt(id, time, 0.15, 0.15), time)
  }
  expect(session.getSnapshot().collection).toMatchObject({
    armed: true,
    samples: 0,
    holds: [],
  })
  for (
    let id = 41;
    id <= 80 && !session.getSnapshot().collection?.holds.length;
    id++
  ) {
    const time = id * 50
    session.addEye({
      id,
      timestamp: time,
      feature: [0, 0],
      secondEye: [0, 0],
      confidence: 0.95,
      valid: true,
    })
    session.observeHand(handAt(id, time), time)
  }
  const hold = session.getSnapshot().collection?.holds[0]
  expect(hold).toBeDefined()
  expect(hold?.pairs.every((pair) => pair.sceneId >= 41)).toBe(true)
})
test("a top corner captures with angular jitter and brief confidence dips", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  let id = 0
  for (const [x, y] of [
    [0.5, 0.5],
    [0.15, 0.15],
  ]) {
    const gazeX = (x - 0.5) * 3.4,
      gazeY = (y - 0.5) * 3.4
    for (let frame = 0; frame < 65; frame++) {
      id++
      const time = id * 50,
        angle = id % 2 ? 0.007 : -0.007
      const cosine = Math.cos(angle),
        sine = Math.sin(angle)
      s.addEye({
        id,
        timestamp: time,
        feature: [
          (gazeX * cosine - sine) / (gazeX * sine + cosine),
          gazeY / (gazeX * sine + cosine),
        ],
        confidence: id % 5 === 0 ? 0.68 : 0.9,
        valid: true,
      })
      s.observeHand(handAt(id, time, x, y), time)
      if (s.getSnapshot().collection?.canLock) s.lockPoint()
    }
  }
  expect(s.getSnapshot().collection?.holds).toHaveLength(2)
  expect(s.getSnapshot().collection?.holds[1].target).toEqual([0.15, 0.15])
})
test("a stationary binocular hold saves the stable pairs despite recurring pupil jitter", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  session.startCapture("calibration")
  session.lockPoint()

  for (let id = 1; id <= 60; id++) {
    const timestamp = id * 70
    session.addEye({
      id,
      timestamp,
      feature: [0, 0],
      secondEye: [-0.08 + (id % 5 === 0 ? 0.028 : 0), 0],
      confidence: 0.84,
      valid: true,
    })
    session.observeHand(handAt(id, timestamp), timestamp)
  }

  const state = session.getSnapshot()
  expect(state.depthSweep).toBe("ready")
  const hold = state.collection!.holds[0]
  expect(hold.pairs.length).toBeGreaterThanOrEqual(20)
  expect(hold.pairs.every((pair) => pair.eyeId % 5 !== 0)).toBe(true)
  expect(hold.secondEye?.[0]).toBeCloseTo(-0.08)
})
test("point two recovers from mixed edge jitter without losing the saved center", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  session.startCapture("calibration")
  let id = 0
  const feed = (
    feature: number,
    secondEye: number,
    x = 0.5,
    y = 0.5,
    jitter = 0
  ) => {
    const timestamp = ++id * 80
    session.addEye({
      id,
      timestamp,
      feature: [feature, 0],
      secondEye: [secondEye + jitter, 0],
      confidence: 0.84,
      valid: true,
    })
    session.observeHand(handAt(id, timestamp, x, y), timestamp)
  }
  session.lockPoint()
  for (let i = 0; i < 32; i++) feed(0, -0.08)
  const center = session.getSnapshot().collection!.holds[0]
  expect(center).toBeDefined()
  session.startDepthSweep()
  for (let i = 0; i < 30; i++) feed(0, -0.08 - i * 0.002)
  session.finishDepthSweep()
  expect(session.getSnapshot().depthSweep).toBeNull()
  session.lockPoint()
  const rejected = new Set<number>()
  for (let i = 0; i < 70; i++) {
    const jitter = i % 3 === 2 ? 0.026 * (i % 2 ? -1 : 1) : 0
    if (jitter) rejected.add(id + 1)
    feed(-0.3, -0.35, 0.15, 0.15, jitter)
  }
  const holds = session.getSnapshot().collection!.holds
  expect(holds).toHaveLength(2)
  expect(holds[0]).toBe(center)
  expect(holds[1].target).toEqual([0.15, 0.15])
  expect(holds[1].pairs.length).toBeGreaterThanOrEqual(20)
  expect(holds[1].pairs.every((pair) => !rejected.has(pair.eyeId))).toBe(true)
})
test("retrying an armed point resets only its unsaved samples", () => {
  const session = new SceneSession("hand", 2000, { allowEarlyHandLock: true })
  session.setBinocular(true)
  session.startCapture("calibration")
  let id = 0
  const feed = (disparity: number, x = 0.5, y = 0.5) => {
    const timestamp = ++id * 80
    session.addEye({
      id,
      timestamp,
      feature: [x - 0.5, y - 0.5],
      secondEye: [x - 0.5 - disparity, y - 0.5],
      confidence: 0.95,
      valid: true,
    })
    session.observeHand(handAt(id, timestamp, x, y), timestamp)
  }
  session.lockPoint()
  for (let i = 0; i < 30; i++) feed(0.08)
  const first = session.getSnapshot().collection!.holds[0]
  session.startDepthSweep()
  for (let i = 0; i < 30; i++) feed(0.08 - i * 0.001)
  session.finishDepthSweep()
  expect(session.getSnapshot().depthSweep).toBeNull()
  session.lockPoint()
  for (let i = 0; i < 12; i++) feed(0.08, 0.15, 0.15)
  expect(session.getSnapshot().collection!.progress).toBeGreaterThan(0)
  const restartId = id
  session.retryCurrentPoint()
  expect(session.getSnapshot().collection).toMatchObject({
    armed: true,
    progress: 0,
    samples: 0,
    holds: [first],
  })
  for (let i = 0; i < 30; i++) feed(0.08, 0.15, 0.15)
  const { holds } = session.getSnapshot().collection!
  expect(holds).toHaveLength(2)
  expect(holds[0]).toBe(first)
  expect(holds[1].pairs.every((pair) => pair.sceneId > restartId)).toBe(true)
})
test("sustained weak pupil evidence discards the partial hold", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  for (let id = 1; id <= 30; id++) {
    const time = id * 50
    s.addEye({
      id,
      timestamp: time,
      feature: [0, 0],
      confidence: id <= 15 ? 0.9 : 0.68,
      valid: true,
    })
    s.observeHand(handAt(id, time), time)
    if (s.getSnapshot().collection?.canLock) s.lockPoint()
  }
  expect(s.getSnapshot().collection?.progress).toBe(0)
  expect(s.getSnapshot().collection?.holds).toHaveLength(0)
})
test("a rejected pupil frame reports the reason instead of an ambiguous waiting message", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  s.addEye({
    id: 1,
    timestamp: 50,
    feature: [0, 0],
    confidence: 0.68,
    valid: true,
  })
  s.observeHand(handAt(1, 50), 50)
  expect(s.getSnapshot().collection?.hint).toContain("68%")
  expect(s.getSnapshot().collection?.hint.toLowerCase()).toContain("pupil")
})
test("intervening pupil loss and sustained movement reset a hold before another hand arrives", () => {
  for (const interrupted of [null, [0.3, 0.3] as [number, number]]) {
    const s = new SceneSession()
    s.startCapture("calibration")
    for (let i = 1; i <= 15; i++) {
      s.addEye({
        id: i,
        timestamp: i * 50,
        feature: [0, 0],
        confidence: 0.9,
        valid: true,
      })
      s.observeHand(handAt(i, i * 50), i * 50)
      if (s.getSnapshot().collection?.canLock) s.lockPoint()
    }
    expect(s.getSnapshot().collection!.progress).toBeGreaterThan(0)
    for (let frame = 0; frame < (interrupted ? 5 : 1); frame++)
      s.addEye({
        id: 16 + frame,
        timestamp: 775 + frame * 50,
        feature: interrupted,
        confidence: interrupted ? 0.9 : 0,
        valid: !!interrupted,
      })
    expect(s.getSnapshot().collection!.progress).toBe(0)
    for (let i = 21; i <= 30; i++) {
      s.addEye({
        id: i,
        timestamp: 1000 + (i - 21) * 50,
        feature: [0, 0],
        confidence: 0.9,
        valid: true,
      })
      s.observeHand(handAt(i, 1000 + (i - 21) * 50), 1000 + (i - 21) * 50)
    }
    expect(s.getSnapshot().collection!.holds).toHaveLength(0)
  }
})
test("repeated eye evidence keeps its original measurement without fresh trace or log samples", () => {
  const { s, id, time } = calibrate()
  s.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0.1, 0.2],
    confidence: 0.9,
    valid: true,
  })
  s.measure(handAt(id + 1, time + 50).scene, time + 50)
  const original = s.getSnapshot().measurement
  const count = s.getSnapshot().trace.length
  s.measure(handAt(id + 2, time + 90).scene, time + 90)
  s.measure(handAt(id + 3, time + 130).scene, time + 130)
  expect(s.getSnapshot().measurement).toBe(original)
  expect(s.getSnapshot().trace).toHaveLength(count)
  s.measure(handAt(id + 4, time + 350).scene, time + 350)
  expect(s.getSnapshot().measurement!.valid).toBe(false)
})
test("eye arrival 200 to 500 ms after scene supports deferred calibration and live pairing", () => {
  for (const delay of [-200, -500]) {
    const s = new SceneSession()
    s.setDelay(delay)
    s.startCapture("calibration")
    const pending: { due: number; id: number; feature: [number, number] }[] = []
    let id = 0
    for (let now = 50; now <= 37000; now += 50) {
      const cell = Math.min(13, Math.floor((now - 50) / 2600))
      const [x, y] = [...CALIBRATION_TARGETS, ...VALIDATION_TARGETS][cell]
      const hand = handAt(++id, now, x, y)
      s.observeHand(hand, now)
      pending.push({ due: now - delay, id, feature: [x - 0.5, y - 0.5] })
      while (pending[0]?.due <= now) {
        const eye = pending.shift()!
        s.addEye({
          id: eye.id,
          timestamp: eye.due,
          feature: eye.feature,
          confidence: 0.9,
          valid: true,
        })
      }
      s.measure(hand.scene, now)
      s.checkCaptureFreshness(now)
      if (s.getSnapshot().collection?.canLock) s.lockPoint()
    }
    expect(s.getSnapshot().calibration).not.toBeNull()
    const m = s.getSnapshot().measurement!
    expect(m.valid).toBe(true)
    expect(m.eyeTimestamp! - m.sceneTimestamp!).toBe(-delay)
    expect(m.position![0]).toBeCloseTo(0.7, 6)
  }
})

test("a saved mapping resumes without collecting points and requires fresh paired camera evidence", () => {
  const original = calibrate().s.getSnapshot()
  const restored = new SceneSession()
  restored.restoreCalibration({
    calibration: original.calibration!,
    method: original.method,
    offset: [0.02, -0.03],
    delayMs: 0,
  })
  expect(restored.getSnapshot().capture).toBeNull()
  expect(restored.getSnapshot().validation).toBeNull()
  expect(restored.getSnapshot().measurement).toBeNull()
  restored.measure(handAt(1, 100).scene, 100)
  expect(restored.getSnapshot().measurement?.valid).toBe(false)
  restored.addEye({
    id: 2,
    timestamp: 150,
    feature: [0, 0],
    confidence: 0.95,
    valid: true,
  })
  restored.measure(handAt(2, 150).scene, 150)
  expect(restored.getSnapshot().measurement?.position![0]).toBeCloseTo(0.52)
  expect(restored.getSnapshot().measurement?.position![1]).toBeCloseTo(0.47)
  expect(restored.getSnapshot().measurement?.valid).toBe(true)
  expect(restored.getSnapshot().measurement?.estimated).toBe(true)
  restored.addEye({
    id: 3,
    timestamp: 200,
    feature: null,
    confidence: 0,
    valid: false,
  })
  restored.measure(handAt(3, 200).scene, 200)
  expect(restored.getSnapshot().measurement?.valid).toBe(false)
})

test("a failed fresh check cannot be overridden by a reused profile", () => {
  const original = calibrate().s.getSnapshot()
  const restored = new SceneSession()
  restored.restoreCalibration({
    calibration: original.calibration!,
    method: original.method,
    offset: [0, 0],
    delayMs: 0,
  })
  restored.startCapture("validation")
  const { id, time } = collectValidation(restored, 0, () => [0.25, 0.25])
  expect(restored.getSnapshot().validation?.passed).toBe(false)
  expect(restored.getSnapshot().reusedCalibration).toBe(false)
  restored.addEye({
    id: id + 1,
    timestamp: time + 50,
    feature: [0, 0],
    confidence: 0.95,
    valid: true,
  })
  restored.measure(handAt(id + 1, time + 50).scene, time + 50)
  expect(restored.getSnapshot().measurement?.valid).toBe(false)
})

test("cancelled recalibration preserves the accepted mapping and accuracy", () => {
  const { s, id } = calibrate(false)
  collectValidation(s, id, () => [0, 0])
  const before = s.getSnapshot()
  s.startCapture("calibration")
  s.cancelCapture()
  expect(s.getSnapshot().calibration).toBe(before.calibration)
  expect(s.getSnapshot().validation).toBe(before.validation)
  expect(s.getSnapshot().offset).toEqual(before.offset)
})

test("a singular replacement fit retains the accepted mapping and offset", () => {
  const { s, id } = calibrate()
  s.setOffset([0.02, -0.01])
  const before = s.getSnapshot()
  s.startCapture("calibration")
  collectValidation(
    s,
    id,
    (index) => [
      0.5 - CALIBRATION_TARGETS[index][0],
      0.5 - CALIBRATION_TARGETS[index][1],
    ],
    CALIBRATION_TARGETS
  )
  expect(s.getSnapshot().fitFailure).not.toBeNull()
  expect(s.getSnapshot().calibration).toBe(before.calibration)
  expect(s.getSnapshot().validation).toBe(before.validation)
  expect(s.getSnapshot().offset).toEqual(before.offset)
})
test("cancelling replacement validation restores the previous accepted mapping", () => {
  const { s, id } = calibrate()
  s.setOffset([0.02, -0.01])
  const before = s.getSnapshot()
  s.startCapture("calibration")
  collectValidation(s, id, () => [0.01, 0], CALIBRATION_TARGETS)
  expect(s.getSnapshot().capture).toBe("validation")
  expect(s.getSnapshot().calibration).not.toBe(before.calibration)
  s.cancelCapture()
  expect(s.getSnapshot().calibration).toBe(before.calibration)
  expect(s.getSnapshot().validation).toBe(before.validation)
  expect(s.getSnapshot().offset).toEqual(before.offset)
})

test("same camera reconnect preserves identity while different cameras invalidate it", () => {
  const source = {
    kind: "camera" as const,
    name: "USB camera",
    deviceId: "camera-a",
    key: "usb:camera-a:1",
  }
  expect(stableSceneCameraKey({ ...source, key: "usb:camera-a:2" })).toBe(
    stableSceneCameraKey(source)
  )
  expect(stableSceneCameraKey({ ...source, deviceId: "camera-b" })).not.toBe(
    stableSceneCameraKey(source)
  )
  const network = {
    kind: "network" as const,
    name: "IP camera",
    url: "https://camera-a/stream",
    key: "network:1",
  }
  expect(stableSceneCameraKey({ ...network, key: "network:2" })).toBe(
    stableSceneCameraKey(network)
  )
  expect(
    stableSceneCameraKey({ ...network, url: "https://camera-b/stream" })
  ).not.toBe(stableSceneCameraKey(network))
})

test("finite rejected fits can be explicitly previewed without verified measurements", () => {
  const s = new SceneSession()
  s.startCapture("calibration")
  const collected = collectValidation(
    s,
    0,
    (index) => (index === 0 ? [0.18, 0] : [0, 0]),
    CALIBRATION_TARGETS
  )
  expect(s.getSnapshot().fitFailure?.previewCalibration).toBeDefined()
  expect(s.getSnapshot().calibration).toBeNull()
  s.previewCalibrationCandidate()
  expect(s.getSnapshot().calibration).not.toBeNull()
  expect(s.getSnapshot().validation).toBeNull()
  s.addEye({
    id: collected.id + 1,
    timestamp: collected.time + 50,
    feature: [0, 0],
    confidence: 0.95,
    valid: true,
  })
  s.measure(
    handAt(collected.id + 1, collected.time + 50).scene,
    collected.time + 50
  )
  expect(s.getSnapshot().measurement?.preview).toBe(true)
  expect(s.getSnapshot().measurement?.valid).toBe(false)
  expect(s.getSnapshot().measurement?.estimated).toBe(false)
})

test("failed replacement validation restores accepted mapping and retains an explicit candidate preview", () => {
  const { s, id } = calibrate()
  const accepted = s.getSnapshot()
  s.startCapture("calibration")
  const candidate = collectValidation(
    s,
    id,
    () => [0.01, 0],
    CALIBRATION_TARGETS
  )
  const replacement = s.getSnapshot().calibration
  collectValidation(s, candidate.id, () => [0.1, 0])
  expect(s.getSnapshot().calibration).toBe(accepted.calibration)
  expect(s.getSnapshot().validation).toBe(accepted.validation)
  expect(s.getSnapshot().failedCandidate?.calibration).toBe(replacement)
  s.previewFailedCandidate()
  expect(s.getSnapshot().calibration).toBe(replacement)
  expect(s.getSnapshot().validation?.passed).toBe(false)
})
test("restoring accepted mapping after cancellation clears candidate measurements and trace", () => {
  const { s, id } = calibrate()
  s.startCapture("calibration")
  const candidate = collectValidation(
    s,
    id,
    () => [0.01, 0],
    CALIBRATION_TARGETS
  )
  const eye = {
    id: candidate.id + 1,
    timestamp: candidate.time + 50,
    feature: [0, 0] as [number, number],
    confidence: 0.95,
    valid: true,
  }
  s.addEye(eye)
  const scene = handAt(eye.id, eye.timestamp).scene
  s.measure(scene, eye.timestamp)
  expect(s.getSnapshot().trace.length).toBeGreaterThan(0)
  s.cancelCapture()
  expect(s.getSnapshot().measurement).toBeNull()
  expect(s.getSnapshot().trace).toEqual([])
  s.measure(scene, eye.timestamp)
  expect(s.getSnapshot().measurement?.valid).toBe(true)
})

test("persistent setup fingerprints use learned eye geometry rather than runtime revision or fit diagnostics", () => {
  const tracker = {
    source: { kind: "camera", deviceId: "eye-a" },
    settings: { locked: true, format: "classic" },
    dimensions: { width: 640, height: 480 },
    transform: DEFAULT_CAMERA_TRANSFORM,
  } as TrackerController
  const camera = {
    getSnapshot: () => ({
      source: { kind: "camera", deviceId: "scene-a" },
      transform: DEFAULT_CAMERA_TRANSFORM,
    }),
    rawCanvas: { width: 640, height: 480 },
  } as SceneCamera
  const model = {
    center: [320, 240] as [number, number],
    radius: 120,
    ready: true,
    residual: 1,
    samples: 100,
    coverage: 0.8,
  }
  const fingerprint = stableSceneSetupKey(tracker, camera, model)
  expect(fingerprint).not.toBeNull()
  expect(
    stableSceneSetupKey(tracker, camera, {
      ...model,
      samples: 200,
      residual: 2,
    })
  ).toBe(fingerprint)
  expect(
    stableSceneSetupKey(tracker, camera, { ...model, radius: 121 })
  ).not.toBe(fingerprint)
  expect(
    stableSceneSetupKey(tracker, camera, {
      ...model,
      center: [321, 240],
    })
  ).not.toBe(fingerprint)
  expect(stableSceneSetupKey(tracker, camera, null)).toBeNull()
  expect(
    stableSceneSetupKey(
      { ...tracker, settings: { ...tracker.settings, locked: false } },
      camera,
      model
    )
  ).toBeNull()
})
