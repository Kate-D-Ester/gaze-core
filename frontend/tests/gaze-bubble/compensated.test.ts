import { expect, test } from "bun:test"
import { GazeBubbleProcessor } from "../../apps/web/src/features/gaze-bubble/gaze-bubble"
import { webcamMotion } from "../../apps/web/src/features/remote-eye-tracking/calibration"
import type {
  Point,
  RemoteObservation,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import { measurement } from "../../apps/web/src/features/remote-eye-tracking/preview"

const options = {
  width: 1440,
  height: 900,
  profile: "remote-webcam" as const,
  errorRadiusPx: null,
  verified: false,
  stabilize: false,
}
function input(point: Point, timestamp: number, stabilized: boolean) {
  const observation = {
    serviceStabilized: stabilized,
    timestamp,
    pose: {
      kind: "face",
      yaw: 0.55,
      pitch: 0,
      roll: 0,
      scale: 0.1,
      x: 0.5,
      y: 0.5,
    },
    feature: Array(29).fill(0),
  } as RemoteObservation
  expect(measurement(observation)).not.toHaveProperty("serviceStabilized")
  return { point, timestamp, motion: webcamMotion(observation) }
}

test("stabilized gaze follows both axes through a held turn on web and the serialized desktop bridge", () => {
  const web = new GazeBubbleProcessor(),
    desktop = new GazeBubbleProcessor()
  const sequence: Point[] = [
    [0.5, 0.5],
    [0.83, 0.5],
    [0.83, 0.18],
    [0.83, 0.8],
    [0.18, 0.8],
    [0.18, 0.2],
  ]
  for (const [i, point] of sequence.entries()) {
    const t = i * 40
    const sample = input(point, t, true)
    for (const result of [
      web.update(sample, options, t),
      desktop.update(JSON.parse(JSON.stringify(sample)), options, t),
    ]) {
      expect(result?.center[0]).toBeCloseTo(point[0], 8)
      expect(result?.center[1]).toBeCloseTo(point[1], 8)
    }
  }
})
test("switching to and from server stabilization clears history and preserves expiry and loss handling", () => {
  const filter = new GazeBubbleProcessor()
  const center: Point = [0.5, 0.5],
    edge: Point = [0.9, 0.2]
  filter.update(input(center, 0, false), options, 0)
  expect(
    filter.update(input(edge, 40, false), options, 40)?.center
  ).not.toEqual(edge)
  expect(filter.update(input(edge, 80, true), options, 80)?.center).toEqual(
    edge
  )
  expect(filter.update(null, options, 90)).toBeNull()
  expect(
    filter.update(input(center, 120, false), options, 120)?.center
  ).toEqual(center)
  expect(filter.update(input(edge, 160, true), options, 520)).toBeNull()
  expect(filter.update(input([NaN, 0.5], 560, true), options, 560)).toBeNull()
})

test("large server jumps land immediately while the ring animates and clears on loss", async () => {
  const { BubbleAnimator } =
    await import("../../apps/web/src/features/gaze-bubble/bubble-motion")
  let position: Point | undefined
  let shape = ""
  const animator = new BubbleAnimator((x, y, transform) => {
    shape = transform
    position = [x, y]
  })
  const filter = new GazeBubbleProcessor()
  const original = globalThis.requestAnimationFrame
  const cancel = globalThis.cancelAnimationFrame
  let pending = false
  try {
    globalThis.requestAnimationFrame = () => {
      pending = true
      return 1
    }
    globalThis.cancelAnimationFrame = () => {
      pending = false
    }
    animator.move(0, 0)
    animator.move(100, 100)
    for (const [i, point] of (
      [
        [0.85, 0.2],
        [0.1, 0.9],
      ] as Point[]
    ).entries()) {
      const state = filter.update(input(point, i * 50, true), options, i * 50)!
      animator.move(
        state.center[0] * 1440,
        state.center[1] * 900,
        1,
        state.serviceStabilized
      )
      expect(position).toEqual([point[0] * 1440, point[1] * 900])
      if (i === 0) expect(pending).toBe(false)
      else {
        expect(pending).toBe(true)
        expect(shape).toContain("scale(1,0.")
        animator.clear()
        expect(pending).toBe(false)
      }
    }
  } finally {
    animator.clear()
    globalThis.requestAnimationFrame = original
    globalThis.cancelAnimationFrame = cancel
  }
})
