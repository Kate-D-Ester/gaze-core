import { expect, test } from "bun:test"
import { screenGazeMeasurement } from "../../apps/web/src/features/gaze-recording/screen-recording"
import { remoteRecordingReason } from "../../apps/web/src/features/remote-eye-tracking/observation-status"

test("records calibrated screen coordinates and preserves the source time", () => {
  const sample = screenGazeMeasurement([0.25, 0.75], 1234, true)
  expect(sample.timestamp).toBe(1234)
  expect(sample.position).toEqual([0.25, 0.75])
  expect(sample.valid).toBe(true)
})

test("marks missing or outside-screen samples invalid", () => {
  expect(screenGazeMeasurement(null, 100, false).valid).toBe(false)
  expect(screenGazeMeasurement([1.2, 0.5], 200, true).valid).toBe(false)
})

test.each([
  {
    reason: "blink",
    signal: false,
    point: null,
    supported: false,
    expected: "blink",
  },
  {
    reason: null,
    signal: false,
    point: null,
    supported: false,
    expected: "eye-signal-unavailable",
  },
  {
    reason: null,
    signal: true,
    point: null,
    supported: true,
    expected: "mapping-unavailable",
  },
  {
    reason: null,
    signal: true,
    point: [0.5, 0.5],
    supported: false,
    expected: "outside-calibrated-head-range",
  },
  {
    reason: null,
    signal: true,
    point: [1.2, 0.5],
    supported: true,
    expected: "outside-screen",
  },
] as const)(
  "keeps $expected in remote recording while preserving signal loss",
  ({ reason, signal, point, supported, expected }) => {
    const coordinates = point ? ([...point] as [number, number]) : null
    const invalidReason = remoteRecordingReason(
      reason,
      signal,
      coordinates,
      supported
    )
    const measurement = screenGazeMeasurement(
      coordinates,
      200,
      signal && supported && !!point,
      0.9,
      invalidReason
    )
    expect(measurement.valid).toBe(false)
    expect(measurement.position).toBeNull()
    expect(measurement.confidence).toBe(0)
    expect(measurement.reason).toBe(expected)
  }
)
