import { expect, test } from "bun:test"
import { Steering } from "../../apps/web/src/features/reef/steering"
import type { DiveInput } from "../../apps/web/src/features/reef/reef.types"
import { CatchTracker } from "../../apps/web/src/features/reef/catch"

const fish = (x: number, id = 1) => ({ id, x, y: 100, radius: 50 })

test("following a fish in either direction earns one catch after 700 ms", () => {
  for (const direction of [-1, 1]) {
    const tracker = new CatchTracker()
    for (let i = 0; i < 7; i++) {
      const x = 300 + direction * i * 9
      expect(tracker.update([x, 100], i * 100, [fish(x)])).toBeNull()
    }
    const x = 300 + direction * 63
    expect(tracker.update([x, 100], 700, [fish(x)])).toEqual(fish(x))
    expect(tracker.update([x, 100], 700, [fish(x)])).toBeNull()
  }
})

test("stationary eyes, lost gaze and switching fish cannot complete pursuit", () => {
  const tracker = new CatchTracker()
  for (let i = 0; i < 10; i++) {
    expect(tracker.update([100, 100], i * 100, [fish(85 + i * 4)])).toBeNull()
  }
  tracker.update(null, 1000, [])
  expect(tracker.target).toBeNull()
  tracker.update([100, 100], 1100, [fish(100)])
  tracker.update([120, 100], 1300, [fish(120)])
  expect(tracker.progress).toBeGreaterThan(0)
  tracker.update([130, 100], 1400, [fish(130, 2)])
  expect(tracker.progress).toBe(0)
  expect(tracker.update([150, 100], 2200, [fish(150, 2)])).toBeNull()
  expect(tracker.progress).toBe(0)
})

test("camera modes isolate steering without suppressing eye catches", () => {
  const input: DiveInput = {
    mode: "head",
    gaze: [0.99, 0.1],
    head: [0, 0, 0],
    angles: [0, 0, 0],
    playing: true,
    round: 1,
    timestamp: 0,
  }
  const view = new Steering()
  view.update(input, 0.5, false)
  expect(view.pan).toBe(0)
  expect(view.tilt).toBe(0)
  expect(input.gaze).toEqual([0.99, 0.1])
  input.angles = [0.2, 0.1, 0]
  view.update(input, 0.5, false)
  expect(view.pan).toBeGreaterThan(0.15)
  expect(view.tilt).toBeLessThan(0)
  input.mode = "eyes"
  input.head = [1, 1, 1]
  expect(view.update(input, 1, false)).toEqual([0, 0, 0])
  expect(view.pan).toBeLessThan(-0.15)
  expect(view.tilt).toBeGreaterThan(0)
  input.mode = "both"
  input.gaze = [0.5, 0.5]
  expect(view.update(input, 1, false)).toEqual(input.head)
  expect(view.pan).toBeGreaterThan(0.1)
})

test("catch ring reaches full only on confirmed pursuit and clears on loss", () => {
  const tracker = new CatchTracker()
  for (let i = 0; i <= 7; i++) {
    tracker.update([100, 100], i * 100, [fish(100 + i * 3)])
    expect(tracker.progress).toBe(0)
  }
  expect(tracker.update([124, 100], 800, [fish(124)])).toEqual(fish(124))
  expect(tracker.progress).toBe(1)
  tracker.update(null, 900, [])
  expect(tracker.progress).toBe(0)
})
