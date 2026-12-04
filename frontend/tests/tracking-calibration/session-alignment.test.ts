import { expect, test } from "bun:test"
import {
  fitSessionAlignment,
  applySessionAlignment,
  evaluateReturnCheck,
  evaluatePersonalResidual,
  evaluateCenterRecenter,
} from "../../apps/web/src/features/tracking-calibration/session-alignment"
import type { AlignmentSample } from "../../apps/web/src/features/tracking-calibration/session-alignment.types"
import { advanceCalibrationReuse } from "../../research/calibration/calibration-reuse"
const samples: AlignmentSample[] = [
  { predicted: [0.2, 0.3], target: [0.3, 0.35], targetId: 0, timestamp: 1 },
  { predicted: [0.6, 0.3], target: [0.7, 0.35], targetId: 1, timestamp: 2 },
  { predicted: [0.4, 0.65], target: [0.5, 0.7], targetId: 2, timestamp: 3 },
]
const viewport = { width: 1000, height: 800 }
function centerHold(point: [number, number]) {
  return Array.from({ length: 8 }, (_, index) => ({
    timestamp: index * 100,
    target: [0.5, 0.5] as [number, number],
    targetId: 0,
    point,
  }))
}
test("one-dot recenter adds residual bias once and ignores a negligible shift", () => {
  const result = evaluateCenterRecenter(
    centerHold([0.46, 0.54]),
    viewport,
    [0.02, 0]
  )
  expect(result.status).toBe("adjusted")
  if (result.status !== "adjusted") throw new Error("expected an offset")
  expect(result.offset[0]).toBeCloseTo(0.06)
  expect(result.offset[1]).toBeCloseTo(-0.04)
  expect(
    evaluateCenterRecenter(centerHold([0.501, 0.499]), viewport, result.offset)
      .status
  ).toBe("aligned")
})
test("one-dot recenter rejects unstable, short, discontinuous and implausible holds", () => {
  const hold = centerHold([0.48, 0.5])
  for (const readings of [
    [],
    hold.slice(0, 2),
    hold.map((r) => ({ ...r, timestamp: 10 })),
    hold.map((r, i) => ({ ...r, timestamp: i * 510 })),
    hold.map((r, i) => ({
      ...r,
      point: i % 2 ? ([0.4, 0.5] as [number, number]) : r.point,
    })),
    [...hold.slice(0, -1), { ...hold.at(-1)!, point: null, reason: "blink" }],
  ]) {
    expect(evaluateCenterRecenter(readings, viewport, [0, 0]).status).toBe(
      "unstable"
    )
  }
  expect(
    evaluateCenterRecenter(centerHold([0.1, 0.1]), viewport, [0, 0]).status
  ).toBe("too-far")
  expect(evaluateCenterRecenter(hold, viewport, [0.99, 0]).status).toBe(
    "too-far"
  )
})
test("one labelled target determines only translation, never affine", () => {
  const translation = fitSessionAlignment(samples.slice(0, 1), "translation")!
  expect(applySessionAlignment([0.4, 0.5], translation)![0]).toBeCloseTo(0.5)
  expect(fitSessionAlignment(samples.slice(0, 1), "affine")).toBeNull()
  expect(translation.verified).toBe(false)
})
test("affine uses existing QR and rejects collinear geometry", () => {
  const affine = fitSessionAlignment(samples, "affine")!
  expect(applySessionAlignment([0.4, 0.5], affine)![0]).toBeCloseTo(0.5)
  expect(
    fitSessionAlignment(
      samples.map((sample) => ({
        ...sample,
        predicted: [sample.predicted[0], 0.3],
      })),
      "affine"
    )
  ).toBeNull()
  expect(affine.verified).toBe(false)
})
test("a short return check tests translation on an independent third target", () => {
  const readings = samples.map((sample) => ({
    ...sample,
    point: sample.predicted,
  }))
  const result = evaluateReturnCheck(readings, { width: 1000, height: 1000 })
  expect(result.offset?.[0]).toBeCloseTo(0.1)
  expect(result.offset?.[1]).toBeCloseTo(0.05)
  const rotated = readings.map((sample, index) => ({
    ...sample,
    point: [sample.point[0], sample.point[1] + index * 0.1] as [number, number],
  }))
  expect(
    evaluateReturnCheck(rotated, { width: 1000, height: 1000 }).offset
  ).toBeNull()
})
test("failed validation or interruption preserves accepted correction", () => {
  const accepted = fitSessionAlignment(samples, "translation")!
  let state = advanceCalibrationReuse(
    { phase: "restored", accepted, candidate: null },
    { type: "check" }
  )
  state = advanceCalibrationReuse(state, {
    type: "candidate",
    alignment: accepted,
  })
  state = advanceCalibrationReuse(state, { type: "pause" })
  expect(state.accepted).toBe(accepted)
  state = advanceCalibrationReuse(state, { type: "failed" })
  expect(state.phase).toBe("needs-calibration")
  expect(state.accepted).toBe(accepted)
  expect(state.candidate).toBeNull()
})

test("five-target residual repairs a supported base map without refitting eye or head geometry", () => {
  const targets = [
    [0.5, 0.5],
    [0.2, 0.2],
    [0.8, 0.2],
    [0.8, 0.8],
    [0.2, 0.8],
  ] as [number, number][]
  const readings = targets.map((target, index) => ({
    timestamp: index,
    targetId: index,
    target,
    point: [(target[0] - 0.03) / 1.1, (target[1] + 0.02) / 0.9] as [
      number,
      number,
    ],
  }))
  const fitted = evaluatePersonalResidual(
    readings,
    { width: 1000, height: 1000 },
    true
  )
  expect(fitted.alignment?.method).toBe("affine")
  expect(fitted.metrics.rmsPixels).toBeLessThan(0.001)
  expect(
    evaluatePersonalResidual(readings, { width: 1000, height: 1000 }, false)
      .alignment
  ).toBeNull()
  readings[4]!.point = [0.9, 0.1]
  expect(
    evaluatePersonalResidual(readings, { width: 1000, height: 1000 }, true)
      .alignment
  ).toBeNull()
})
