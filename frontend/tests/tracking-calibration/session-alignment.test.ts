import { expect, test } from "bun:test"
import {
  areaTargets,
  assessAreaCorrection,
  applyAreaCorrections,
  fitAreaCorrection,
  fitAllQuarters,
  fitSessionAlignment,
  applySessionAlignment,
  evaluateReturnCheck,
  evaluatePersonalResidual,
  evaluateCenterRecenter,
  retainResponsiveAreaCorrections,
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
function fiveDotReference(bias: [number, number] = [0, 0]) {
  const targets: [number, number][] = [
    [0.12, 0.12],
    [0.88, 0.12],
    [0.12, 0.88],
    [0.88, 0.88],
    [0.5, 0.5],
  ]
  return targets.flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      point: [target[0] + bias[0], target[1] + bias[1]] as [number, number],
      timestamp: targetId * 2000 + frame * 60,
    }))
  )
}
test("recenter keeps the map when a repeatable center bias does not extend to the corners", () => {
  const verticalBias = [-0.045, -0.045, 0.025, -0.03, -0.08]
  const reference = fiveDotReference().map((reading) => ({
    ...reading,
    point: [
      reading.point[0],
      reading.point[1] + verticalBias[reading.targetId]!,
    ] as [number, number],
  }))
  expect(
    evaluateCenterRecenter(
      centerHold([0.5, 0.42]),
      viewport,
      [0, 0],
      {},
      reference
    )
  ).toEqual({ status: "unstable", reason: "area-checks" })
  expect(
    evaluateCenterRecenter(
      centerHold([0.5, 0.42]),
      viewport,
      [0, 0],
      {},
      fiveDotReference([0, -0.08])
    ).status
  ).toBe("adjusted")
  expect(
    evaluateCenterRecenter(
      centerHold([0.5, 0.55]),
      viewport,
      [0, 0],
      {},
      reference
    ).status
  ).toBe("adjusted")
})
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
  expect(result.fixation).toEqual([0.5, 0.5])
  expect(
    evaluateCenterRecenter(
      centerHold([0.5002, 0.4998]),
      viewport,
      result.offset
    )
  ).toEqual({ status: "aligned", fixation: [0.5002, 0.4998] })
})
test("one-dot recenter removes both large drift and a small visible offset", () => {
  for (const point of [
    [0.81, 0.25],
    [0.505, 0.498],
  ] as const) {
    const offset: [number, number] = [0.04, -0.03]
    const adjusted = evaluateCenterRecenter(
      centerHold([...point]),
      viewport,
      offset
    )
    expect(adjusted.status).toBe("adjusted")
    if (adjusted.status !== "adjusted") throw new Error("expected an offset")
    expect(point[0] + adjusted.offset[0] - offset[0]).toBeCloseTo(0.5, 8)
    expect(point[1] + adjusted.offset[1] - offset[1]).toBeCloseTo(0.5, 8)
  }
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
    evaluateCenterRecenter(centerHold([-0.6, 0.5]), viewport, [0, 0]).status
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
test("reusing a target ID cannot leak a held-out location into the return fit", () => {
  const readings = samples.map((sample, index) => ({
    ...sample,
    targetId: 0,
    point: index === 2 ? ([0.42, 0.65] as [number, number]) : sample.predicted,
  }))
  const result = evaluateReturnCheck(readings, viewport)
  expect(result.offset?.[0]).toBeCloseTo(0.1)
  expect(result.metrics.targets[2]?.rmsPixels).toBeCloseTo(20)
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

test("five local dots repair a repeatable bias only in the selected quarter", () => {
  const targets = areaTargets("bottom-left")
  const readings = targets.flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      timestamp: targetId * 2000 + frame * 60,
      point: [target[0] + 0.04, target[1] + 0.03] as [number, number],
    }))
  )
  const fit = fitAreaCorrection("bottom-left", readings, viewport, {})
  expect(fit?.beforePx).toBeCloseTo(Math.hypot(40, 24), 4)
  expect(fit?.afterPx).toBeLessThan(1)
  const areas = { "bottom-left": fit!.shifts }
  expect(applyAreaCorrections([0.24, 0.73], areas)![0]).toBeCloseTo(0.2)
  expect(applyAreaCorrections([0.24, 0.73], areas)![1]).toBeCloseTo(0.7)
  for (const p of [
    [0.2, 0.3],
    [0.8, 0.3],
    [0.8, 0.7],
    [0.5, 0.7],
    [0.2, 0.5],
  ] as [number, number][]) {
    expect(applyAreaCorrections(p, areas)).toEqual(p)
  }
  expect(applyAreaCorrections([0.499999, 0.7], areas)![0]).toBeCloseTo(0.5, 5)
  expect(fitAreaCorrection("bottom-left", readings, viewport, areas)).toBeNull()
  expect(
    fitAreaCorrection(
      "bottom-left",
      readings.filter((r) => r.targetId !== 4),
      viewport,
      {}
    )
  ).toBeNull()
  expect(
    fitAreaCorrection(
      "bottom-left",
      readings.map((r) => (r.targetId === 4 ? { ...r, point: r.target } : r)),
      viewport,
      {}
    )
  ).toBeNull()
})

test("area refinement preserves an accurate spot beside biased spots in the same quarter", () => {
  const targets = areaTargets("bottom-left")
  const shifts = [0.04, 0, 0.03, 0.018, 0.034]
  const readings = targets.flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, i) => ({
      target,
      targetId,
      timestamp: targetId * 2000 + i * 60,
      point: [target[0] + shifts[targetId]!, target[1]] as [number, number],
    }))
  )
  const fitted = fitAreaCorrection("bottom-left", readings, viewport, {})
  expect(fitted).not.toBeNull()
  const areas = { "bottom-left": fitted!.shifts }
  expect(applyAreaCorrections(targets[1]!, areas)![0]).toBeCloseTo(
    targets[1]![0],
    5
  )
  expect(fitted!.afterPx).toBeLessThan(8)
})

test("repeatable quarter bias can be refined through jitter, while a drifting hold is declined", () => {
  const readings = (drifting: boolean) =>
    areaTargets("bottom-left").flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        timestamp: targetId * 2000 + frame * 60,
        point: [
          target[0] + 0.055,
          target[1] +
            ((drifting ? frame < 10 : frame % 2 === 0) ? 0.03 : -0.03),
        ] as [number, number],
      }))
    )
  expect(
    fitAreaCorrection("bottom-left", readings(false), viewport, {})?.afterPx
  ).toBeLessThan(30)
  expect(
    fitAreaCorrection("bottom-left", readings(true), viewport, {})
  ).toBeNull()
})

test("quarter refinement protects the error tail on independent check dots", () => {
  const targets = areaTargets("bottom-left")
  const readings = targets.flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      timestamp: targetId * 2000 + frame * 60,
      point: [
        target[0] + (targetId === 3 && frame % 10 === 0 ? -0.015 : 0.035),
        target[1],
      ] as [number, number],
    }))
  )
  const result = assessAreaCorrection("bottom-left", readings, viewport, {})
  expect(result.shifts).toBeUndefined()
  expect(result.decision).toMatchObject({ reason: "worse-dot", dot: 4 })
})

test("recenter measures drift through the accepted quarter map and lands on the shared center", () => {
  const areas = {
    "bottom-left": [
      [0.04, -0.02],
      [0.04, -0.02],
      [0.04, -0.02],
    ] as [number, number][],
  }
  const result = evaluateCenterRecenter(
    centerHold([0.36, 0.68]),
    viewport,
    [0.01, -0.02],
    areas
  )
  expect(result.status).toBe("adjusted")
  if (result.status !== "adjusted") throw Error("expected a correction")
  expect(result.shiftPixels).toBeCloseTo(Math.hypot(100, 128))
  expect(result.offset[0]).toBeCloseTo(0.15)
  expect(result.offset[1]).toBeCloseTo(-0.2)
})

test("a whole-screen pass separates global drift and skips a missing quarter", () => {
  const dots = areaTargets("all")
  const readings = dots.slice(0, 20).flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      timestamp: targetId * 2000 + frame * 60,
      point:
        targetId >= 15
          ? null
          : ([
              target[0] + 0.04 + (targetId < 5 ? 0.025 : 0),
              target[1] - 0.02,
            ] as [number, number]),
    }))
  )
  const center = centerHold([0.54, 0.48])
  const previous = {
    "bottom-right": [
      [0.025, 0],
      [0.025, 0],
      [0.025, 0],
    ] as [number, number][],
  }
  const fitted = fitAllQuarters(
    readings,
    center,
    viewport,
    [0, 0],
    previous,
    fiveDotReference([0.04, -0.02])
  )
  expect(fitted?.improved).toEqual(["top-left"])
  expect(fitted?.areas["bottom-right"]).toEqual(previous["bottom-right"])
  expect(fitted?.areas["top-left"]?.[0]?.[0]).toBeCloseTo(-0.025)
  expect(fitted?.recenter.status).toBe("adjusted")
  expect(Object.keys(previous)).toEqual(["bottom-right"])
})

test("a missing or unstable center still applies verified quarter corrections", () => {
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        timestamp: targetId * 2000 + frame * 60,
        point: [target[0], target[1] + (targetId >= 15 ? 0.045 : 0)] as [
          number,
          number,
        ],
      }))
    )
  const offset: [number, number] = [-0.02, 0.01]
  const unsteady = centerHold([0.5, 0.5]).map((reading, index) => ({
    ...reading,
    point: [0.5, index % 2 ? 0.4 : 0.6] as [number, number],
  }))
  for (const [hold, reason] of [
    [[], "insufficient-frames"],
    [unsteady, "variable-estimate"],
  ] as const) {
    const result = fitAllQuarters(readings, [...hold], viewport, offset, {})
    expect(result.recenter).toEqual({ status: "kept", reason })
    expect(result?.improved).toEqual(["bottom-right"])
    expect(result?.areas["bottom-right"]?.[0]?.[1]).toBeCloseTo(-0.045)
  }
})

test("one inconsistent center cannot displace four accurate quarters", () => {
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        point: target,
        timestamp: targetId * 2000 + frame * 60,
      }))
    )
  const fitted = fitAllQuarters(
    readings,
    centerHold([0.63, 0.38]),
    viewport,
    [0, 0],
    {}
  )
  expect(fitted?.recenter.status).toBe("kept")
  expect(fitted?.improved).toEqual([])
})

test("improving all quarters preserves movement between check dots", () => {
  const screen = { width: 1512, height: 949 }
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        point: [target[0] + (target[0] < 0.5 ? -0.12 : 0.12), target[1]] as [
          number,
          number,
        ],
        timestamp: targetId * 2000 + frame * 60,
      }))
    )
  const fitted = fitAllQuarters(
    readings,
    centerHold([0.5, 0.5]),
    screen,
    [0, 0],
    {}
  )
  expect(fitted.improved).toHaveLength(4)
  const first = applyAreaCorrections([839 / screen.width, 0.25], fitted.areas)!
  const last = applyAreaCorrections([964 / screen.width, 0.25], fitted.areas)!
  expect((last[0] - first[0]) * screen.width).toBeGreaterThan(62.5)
  const nearEdge = applyAreaCorrections(
    [125 / screen.width - 0.12, 0.38],
    fitted.areas
  )!
  expect(nearEdge[0] * screen.width).toBeGreaterThan(16)
})

test("improving all quarters declines a warp that compresses gaze away from its check dots", () => {
  const readingsAtTopLeft: [number, number][] = [
    [-0.05, 0.1],
    [0.48, 0.12],
    [0.24, 0.37],
    [0.362, 0.34],
    [-0.086, 0.06],
  ]
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        point: readingsAtTopLeft[targetId] ?? target,
        timestamp: targetId * 2000 + frame * 60,
      }))
    )
  const screen = { width: 1512, height: 949 }
  const fitted = fitAllQuarters(
    readings,
    centerHold([0.5, 0.5]),
    screen,
    [0, 0],
    {}
  )
  expect(fitted.areas["top-left"]).toBeUndefined()
  expect(fitted.decisions[0]?.reason).toBe("compressed-response")
  const stored = {
    "top-left": areaTargets("top-left")
      .slice(0, 3)
      .map(([x, y], i): [number, number] => [
        x - readingsAtTopLeft[i]![0],
        y - readingsAtTopLeft[i]![1],
      ]),
    "bottom-right": Array.from({ length: 3 }, (): [number, number] => [
      0.02, 0,
    ]),
  }
  expect(retainResponsiveAreaCorrections(stored, screen)).toEqual({
    "bottom-right": stored["bottom-right"],
  })
})

test("an outward quarter correction preserves on-screen motion near a side edge", () => {
  const areas = {
    "top-left": Array.from({ length: 3 }, (): [number, number] => [-0.12, 0]),
  }
  const first = applyAreaCorrections([0.01, 0.25], areas)!
  const last = applyAreaCorrections([0.09, 0.25], areas)!
  expect(first[0]).toBeGreaterThan(0)
  expect(last[0] - first[0]).toBeGreaterThan(0.032)
})

test("whole-screen refinement checks diagonal movement in screen pixels", () => {
  const topLeft: [number, number][] = [
    [0.185, 0.154],
    [0.3105, 0.2424],
    [0.3169, 0.2439],
    [0.3638, 0.338],
    [0.1111, 0.1029],
  ]
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        point: topLeft[targetId] ?? target,
        timestamp: targetId * 2000 + frame * 60,
      }))
    )
  const fitted = fitAllQuarters(
    readings,
    centerHold([0.5, 0.5]),
    { width: 1512, height: 949 },
    [0, 0],
    {}
  )
  expect(fitted.decisions[0]?.reason).toBe("compressed-response")
  expect(fitted.areas["top-left"]).toBeUndefined()
})

test("an all-quarters center shift must preserve an independent five-dot check", () => {
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => ({
        target,
        targetId,
        point: [target[0], target[1] + 0.07] as [number, number],
        timestamp: targetId * 2000 + frame * 60,
      }))
    )
  const previousCheck = fiveDotReference()
  const result = fitAllQuarters(
    readings,
    centerHold([0.5, 0.57]),
    viewport,
    [0, 0],
    {},
    previousCheck
  )
  expect(result.recenter).toEqual({ status: "kept", reason: "area-checks" })
  expect(result?.improved).toEqual([])
  expect(
    fitAllQuarters(readings, centerHold([0.5, 0.57]), viewport, [0, 0], {})
      .recenter
  ).toEqual({ status: "kept", reason: "missing-reference" })
  expect(
    fitAllQuarters(
      readings,
      centerHold([0.5, 0.57]),
      viewport,
      [0, 0],
      {},
      fiveDotReference([0, 0.07])
    )?.recenter.status
  ).toBe("adjusted")
})

test("a good fit on the refinement dots cannot degrade a previously accurate corner", () => {
  const readings = areaTargets("bottom-left").flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      point: [target[0] + 0.06, target[1]] as [number, number],
      timestamp: targetId * 2000 + frame * 60,
    }))
  )
  expect(
    fitAreaCorrection("bottom-left", readings, viewport, {})
  ).not.toBeNull()
  const guarded = assessAreaCorrection(
    "bottom-left",
    readings,
    viewport,
    {},
    fiveDotReference()
  )
  expect(guarded.shifts).toBeUndefined()
  expect(guarded.decision.reason).toBe("worse-reference")
})

test("a quarter correction cannot worsen a neighboring check dot projected across the midline", () => {
  const readings = areaTargets("all")
    .slice(0, 20)
    .flatMap((target, targetId) =>
      Array.from({ length: 20 }, (_, frame) => {
        let x = target[0]
        if (targetId < 5) x += 0.05
        if (targetId === 8) x = 0.38
        if (targetId >= 15) x -= 0.03
        return {
          target,
          targetId,
          point: [x, target[1]] as [number, number],
          timestamp: targetId * 2000 + frame * 60,
        }
      })
    )
  const fitted = fitAllQuarters(
    readings,
    centerHold([0.5, 0.5]),
    viewport,
    [0, 0],
    {}
  )
  expect(fitted?.improved).toEqual(["bottom-right"])
  expect(fitted?.decisions[0]?.reason).toBe("worse-other-area")
})

test("quarter checks score the same pose-weighted correction as the live cursor", () => {
  const readings = areaTargets("top-left").flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      timestamp: targetId * 2000 + frame * 60,
      point: [target[0] - 0.025, target[1]] as [number, number],
      areaWeight: targetId < 3 ? 1 : 0.5,
    }))
  )
  const fit = assessAreaCorrection("top-left", readings, viewport, {})
  expect(fit.decision.reason).toBe("applied")
  expect(fit.decision.beforePx).toBeCloseTo(25)
  expect(fit.decision.afterPx).toBeCloseTo(12.5)
  const unsupported = readings.map((r) => ({ ...r, areaWeight: 0 }))
  expect(
    assessAreaCorrection("top-left", unsupported, viewport, {}).decision.reason
  ).toBe("no-gain")
  const heldBack = readings.map((r) => ({
    ...r,
    point: [r.target[0] + (r.targetId >= 3 ? 0.025 : -0.025), r.target[1]] as [
      number,
      number,
    ],
  }))
  expect(
    assessAreaCorrection("top-left", heldBack, viewport, {}).shifts
  ).toBeUndefined()
})

test("compensated corner residuals leave the last stretch of travel to the eyes", () => {
  const areas = {
    "top-left": Array.from(
      { length: 3 },
      () => [-0.05, -0.05] as [number, number]
    ),
  }
  expect(applyAreaCorrections([0.04, 0.05], areas, 1)).toEqual([0.04, 0.05])
  let last = -1
  for (let i = 0; i <= 200; i++) {
    const x = i / 500
    const next = applyAreaCorrections([x, 0.15], areas, 1)![0]
    expect(next).toBeGreaterThan(last)
    last = next
  }
})

test("partial head-turn support cannot hide an overshoot when returning to neutral", () => {
  const samples = areaTargets("top-left").flatMap((target, targetId) =>
    Array.from({ length: 20 }, (_, frame) => ({
      target,
      targetId,
      timestamp: targetId * 2000 + frame * 60,
      point: [target[0] - (targetId < 3 ? 0.04 : 0.012), target[1]] as [
        number,
        number,
      ],
      areaWeight: 0.3,
    }))
  )
  expect(
    assessAreaCorrection("top-left", samples, viewport, {}).decision.reason
  ).toBe("worse-dot")
})
