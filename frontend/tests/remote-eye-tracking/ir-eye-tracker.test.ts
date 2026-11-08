import { beforeAll, expect, test } from "bun:test"
import {
  IrBinocularPupilRefiner,
  IrEyeTracker,
  IrEyeTrack,
} from "../../apps/web/src/features/remote-eye-tracking/ir-eye-tracker"
import { PupilTracker } from "../../apps/web/src/features/eye-tracking/pupil-tracker"
import { loadOpenCv } from "../../apps/web/src/features/eye-tracking/opencv"

let cv: Awaited<ReturnType<typeof loadOpenCv>>["cv"]
beforeAll(async () => {
  cv = (await loadOpenCv()).cv
})
const width = 320,
  height = 240
function pupil(
  cx = 160,
  cy = 120,
  scale = 1,
  angle = 0,
  occluded = false,
  bright = false,
  background = 170,
  intensity = 126
) {
  const gray = new Uint8Array(width * height)
  const c = Math.cos(angle),
    s = Math.sin(angle)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = x - cx,
        dy = y - cy
      const u = (dx * c + dy * s) / scale,
        v = (-dx * s + dy * c) / scale
      let value = (u / 30) ** 2 + (v / 20) ** 2 <= 1 ? intensity : background
      if (occluded && v < 1) value = 12
      gray[y * width + x] = bright ? 255 - value : value
    }
  return gray
}

function reflectedPupil(
  cx: number,
  cy: number,
  gx: number,
  gy: number,
  scale = 1,
  angle = 0
) {
  const gray = pupil(cx, cy, scale, angle, false, false, 175, 25)
  for (let y = gy - 3; y <= gy + 3; y++) {
    for (let x = gx - 3; x <= gx + 3; x++) {
      if ((x - gx) ** 2 + (y - gy) ** 2 <= 9) gray[y * width + x] = 252
    }
  }
  return gray
}

const seededBounds = {
  expectedCenter: [160, 120] as [number, number],
  centerRadius: 20,
  maxRadius: 35,
  centerRegion: [
    [100, 65],
    [270, 65],
    [270, 180],
    [100, 180],
  ] as [number, number][],
}
const recoveryBounds = { ...seededBounds, centerRadius: 120, maxRadius: 50 }

test.each([false, true])(
  "fresh pixel tracking survives a misplaced iris proposal (bright=%s)",
  (bright) => {
    const tracker = new IrEyeTrack(cv)
    const coordinates = {
      origin: [160, 120] as [number, number],
      scale: 150,
      angle: 0,
    }
    const image = (x = 160) => pupil(x, 120, 1, 0, false, bright, 175, 25)
    for (const timestamp of [100, 150]) {
      expect(
        tracker.process(
          image(),
          width,
          height,
          0,
          timestamp,
          seededBounds,
          coordinates
        ).pupil
      ).not.toBeNull()
    }
    const misplaced = {
      ...seededBounds,
      expectedCenter: [120, 120] as [number, number],
    }
    const measured = tracker.process(
      image(170),
      width,
      height,
      0,
      200,
      misplaced,
      coordinates
    )
    expect(measured.pupil).not.toBeNull()
    expect(measured.polarity).toBe(bright ? "bright" : "dark")
    expect(measured.pupil!.center[0]).toBeCloseTo(170, 0)
    expect(measured.pupil!.center[1]).toBeCloseTo(120, 0)
    const blank = new Uint8Array(width * height).fill(bright ? 80 : 175)
    expect(
      tracker.process(blank, width, height, 0, 250, misplaced, coordinates)
        .pupil
    ).toBeNull()
  }
)

test("a stale pupil cannot bypass the current iris proposal", () => {
  const tracker = new IrEyeTrack(cv)
  const coordinates = {
    origin: [160, 120] as [number, number],
    scale: 150,
    angle: 0,
  }
  const image = pupil(160, 120, 1, 0, false, false, 175, 25)
  expect(
    tracker.process(image, width, height, 0, 100, seededBounds, coordinates)
      .pupil
  ).not.toBeNull()
  expect(
    tracker.process(
      image,
      width,
      height,
      0,
      500,
      { ...seededBounds, expectedCenter: [120, 120] },
      coordinates
    ).pupil
  ).toBeNull()
})

test("pixel-seeded recovery uses the current head frame rather than the previous crop", () => {
  const tracker = new IrEyeTrack(cv)
  const initial = {
    origin: [160, 120] as [number, number],
    scale: 150,
    angle: 0,
  }
  for (const timestamp of [100, 150]) {
    expect(
      tracker.process(
        pupil(160, 120, 1, 0, false, false, 175, 25),
        width,
        height,
        0,
        timestamp,
        seededBounds,
        initial
      ).pupil
    ).not.toBeNull()
  }
  const measured = tracker.process(
    pupil(191, 127, 1.1, 0.2, false, false, 175, 25),
    width,
    height,
    0,
    200,
    {
      ...seededBounds,
      expectedCenter: [135, 125],
      maxRadius: 39,
      centerRadius: 22,
    },
    { origin: [180, 125], scale: 165, angle: 0.2 }
  )
  expect(measured.pupil).not.toBeNull()
  expect(measured.pupil!.center[0]).toBeCloseTo(191, 0)
  expect(measured.pupil!.center[1]).toBeCloseTo(127, 0)
})

test("close-up tracking without an independent head frame retains its explicit search bounds", () => {
  const tracker = new IrEyeTrack(cv)
  const image = pupil(160, 120, 1, 0, false, false, 175, 25)
  expect(
    tracker.process(image, width, height, 0, 100, seededBounds).pupil
  ).not.toBeNull()
  expect(
    tracker.process(image, width, height, 0, 150, {
      ...seededBounds,
      expectedCenter: [120, 120],
    }).pupil
  ).toBeNull()
})

test("pixel-seeded recovery cannot override a requested pupil polarity", () => {
  const tracker = new IrEyeTrack(cv)
  const coordinates = {
    origin: [160, 120] as [number, number],
    scale: 150,
    angle: 0,
  }
  const image = pupil(160, 120, 1, 0, false, false, 175, 25)
  expect(
    tracker.process(image, width, height, 0, 100, seededBounds, coordinates)
      .pupil
  ).not.toBeNull()
  expect(
    tracker.process(
      image,
      width,
      height,
      0,
      150,
      { ...seededBounds, expectedCenter: [120, 120], polarity: "bright" },
      coordinates
    ).pupil
  ).toBeNull()
})

test.each(["dark", "bright"] as const)(
  "explicit %s polarity retains its original search bounds",
  (polarity) => {
    const tracker = new IrEyeTrack(cv)
    const coordinates = {
      origin: [160, 120] as [number, number],
      scale: 150,
      angle: 0,
    }
    const image = pupil(160, 120, 1, 0, false, polarity === "bright", 175, 25)
    const options = { ...seededBounds, polarity }
    expect(
      tracker.process(image, width, height, 0, 100, options, coordinates).pupil
    ).not.toBeNull()
    expect(
      tracker.process(
        image,
        width,
        height,
        0,
        150,
        { ...options, expectedCenter: [120, 120] },
        coordinates
      ).pupil
    ).toBeNull()
  }
)

test("an incomplete rim cannot extend tracking beyond the current iris proposal", () => {
  const tracker = new IrEyeTrack(cv)
  const coordinates = {
    origin: [160, 120] as [number, number],
    scale: 150,
    angle: 0,
  }
  for (const timestamp of [100, 150]) {
    expect(
      tracker.process(
        pupil(160, 120, 1, 0, false, false, 175, 25),
        width,
        height,
        0,
        timestamp,
        seededBounds,
        coordinates
      ).pupil
    ).not.toBeNull()
  }
  expect(
    tracker.process(
      pupil(170, 120, 1, 0, true, false, 175, 25),
      width,
      height,
      0,
      200,
      { ...seededBounds, expectedCenter: [120, 120] },
      coordinates
    ).pupil
  ).toBeNull()
})

test("a pupil outside a biased iris proposal requires two fresh recovery measurements", () => {
  const tracker = new IrEyeTracker(cv)
  const first = tracker.process(
    reflectedPupil(210, 120, 204, 114),
    width,
    height,
    0,
    100,
    seededBounds,
    undefined,
    recoveryBounds
  )
  expect(first.pupil).toBeNull()
  const confirmed = tracker.process(
    reflectedPupil(210, 120, 204, 114),
    width,
    height,
    0,
    200,
    seededBounds,
    undefined,
    recoveryBounds
  )
  expect(confirmed.pupil).not.toBeNull()
  expect(confirmed.pupil!.center[0]).toBeCloseTo(210, 0)
  expect(confirmed.pupil!.center[1]).toBeCloseTo(120, 0)
})

test("recovery cannot displace a supported pupil with another dark ellipse", () => {
  const tracker = new IrEyeTracker(cv)
  const frame = pupil()
  const competing = pupil(235, 120, 0.7)
  for (let i = 0; i < frame.length; i++)
    frame[i] = Math.min(frame[i], competing[i])
  for (const timestamp of [100, 200, 300]) {
    const result = tracker.process(
      frame,
      width,
      height,
      0,
      timestamp,
      seededBounds,
      undefined,
      recoveryBounds
    )
    expect(result.pupil).not.toBeNull()
    expect(result.pupil!.center[0]).toBeCloseTo(160, 0)
  }
})

test.each(["loss", "reset", "gap"] as const)(
  "%s clears pending IR acquisition evidence",
  (change) => {
    const tracker = new IrEyeTracker(cv)
    const measure = (
      timestamp: number,
      frame = reflectedPupil(210, 120, 204, 114)
    ) =>
      tracker.process(
        frame,
        width,
        height,
        0,
        timestamp,
        seededBounds,
        undefined,
        recoveryBounds
      )
    expect(measure(100).pupil).toBeNull()
    let timestamp = 300
    if (change === "loss")
      expect(
        measure(200, new Uint8Array(width * height).fill(170)).pupil
      ).toBeNull()
    if (change === "reset") tracker.reset()
    if (change === "gap") timestamp = 1000
    expect(measure(timestamp).pupil).toBeNull()
    expect(measure(timestamp + 100).pupil).not.toBeNull()
  }
)

test("head translation, scale and roll preserve confirmation of a recovered ocular position", () => {
  const tracker = new IrEyeTracker(cv)
  const first = tracker.process(
    reflectedPupil(210, 120, 204, 114),
    width,
    height,
    0,
    100,
    seededBounds,
    { origin: [160, 120], scale: 150, angle: 0 },
    recoveryBounds
  )
  expect(first.pupil).toBeNull()
  const bounds = {
    ...seededBounds,
    expectedCenter: [180, 125] as [number, number],
    maxRadius: 50,
  }
  const wide = { ...bounds, centerRadius: 120 }
  const result = tracker.process(
    reflectedPupil(240, 131, 233, 123, 1.2, 0.1),
    width,
    height,
    0,
    200,
    bounds,
    { origin: [180, 125], scale: 180, angle: 0.1 },
    wide
  )
  expect(result.pupil).not.toBeNull()
  expect(result.pupil!.center[0]).toBeCloseTo(240, 0)
  expect(result.pupil!.center[1]).toBeCloseTo(131, 0)
})

test.each([false, true])(
  "wide acquisition cannot certify a dark ellipse using an absent or external reflection (external=%s)",
  (external) => {
    const tracker = new IrEyeTracker(cv)
    const frame = external ? reflectedPupil(210, 120, 243, 120) : pupil(210)
    for (const timestamp of [100, 200, 300, 400]) {
      expect(
        tracker.process(
          frame,
          width,
          height,
          0,
          timestamp,
          seededBounds,
          undefined,
          recoveryBounds
        ).pupil
      ).toBeNull()
    }
  }
)

test.each([0, 20])(
  "head-remapped reflection association does not follow pupil rotation (translation=%s)",
  (translation) => {
    const tracker = new IrEyeTrack(cv)
    const first = tracker.process(
      reflectedPupil(160, 120, 154, 114),
      width,
      height,
      0,
      100,
      {},
      { origin: [160, 120], scale: 150, angle: 0 }
    )
    expect(first.glint).not.toBeNull()
    const next = tracker.process(
      reflectedPupil(184 + translation, 120, 154 + translation, 114),
      width,
      height,
      0,
      140,
      {},
      { origin: [160 + translation, 120], scale: 150, angle: 0 }
    )
    expect(next.pupil).not.toBeNull()
    expect(next.glint).not.toBeNull()
    expect(next.glint![0]).toBeCloseTo(154 + translation, 1)
    expect(next.pupil!.center[0]).toBeCloseTo(184 + translation, 0)
  }
)

test("independent head scale and roll remap pupil history while current partial arcs measure its center", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 4; i++) {
    const result = tracker.process(
      pupil(),
      width,
      height,
      0,
      i * 40,
      {},
      { origin: [160, 120], scale: 150, angle: 0 }
    )
    expect(result.pupil).not.toBeNull()
  }
  for (let i = 4; i < 16; i++) {
    const result = tracker.process(
      pupil(172, 125, 1.35, 0.2, true),
      width,
      height,
      0,
      i * 40,
      {},
      { origin: [172, 125], scale: 202.5, angle: 0.2 }
    )
    expect(result.pupil).not.toBeNull()
    expect(Math.abs(result.pupil!.center[0] - 172)).toBeLessThan(2)
    expect(Math.abs(result.pupil!.center[1] - 125)).toBeLessThan(2)
    expect(Math.abs(result.pupil!.major - 40.5)).toBeLessThan(2)
  }
})

test("a blink clears the current pupil and expired memory cannot fabricate an occluded measurement", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 4; i++) tracker.process(pupil(), width, height, 0, i * 40)
  const closed = tracker.process(
    new Uint8Array(width * height).fill(170),
    width,
    height,
    0,
    160
  )
  expect(closed.pupil).toBeNull()
  expect(closed.reference).toBeNull()
  const stale = tracker.process(
    pupil(160, 120, 1, 0, true),
    width,
    height,
    0,
    1200
  )
  expect(stale.pupil).toBeNull()
  expect(stale.reference).toBeNull()
  const fresh = tracker.process(pupil(162, 121), width, height, 0, 1240)
  expect(fresh.pupil).not.toBeNull()
  expect(Math.abs(fresh.pupil!.center[0] - 162)).toBeLessThan(2)
})

test("a fresh contrast reversal reacquires the pupil without reusing the opposite intensity template", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 4; i++) tracker.process(pupil(), width, height, 0, i * 40)
  const bright = tracker.process(
    pupil(165, 120, 1, 0, false, true),
    width,
    height,
    0,
    160
  )
  expect(bright.pupil).not.toBeNull()
  expect(Math.abs(bright.pupil!.major - 30)).toBeLessThan(2)
  expect(Math.abs(bright.pupil!.center[0] - 165)).toBeLessThan(2)
  const partial = tracker.process(
    pupil(166, 120, 1, 0, true, true),
    width,
    height,
    0,
    200
  )
  expect(partial.pupil).not.toBeNull()
  expect(Math.abs(partial.pupil!.center[0] - 166)).toBeLessThan(2)
})

function brightPupilWithDarkIris(
  pupilX = 70,
  closedTop = false,
  iris = 70,
  radius = 11
) {
  const gray = new Uint8Array(140 * 72).fill(180)
  for (let y = 0; y < 72; y++)
    for (let x = 0; x < 140; x++) {
      if ((x - 70) ** 2 + (y - 36) ** 2 <= 22 ** 2) gray[y * 140 + x] = iris
      if ((x - pupilX) ** 2 + (y - 36) ** 2 <= radius ** 2)
        gray[y * 140 + x] = 225
      if (closedTop && y < 37) gray[y * 140 + x] = 12
    }
  return gray
}

test("a small bright pupil retains its independently measured enclosing iris across frames", () => {
  const tracker = new IrEyeTracker(cv)
  const options = {
    maxRadius: 14,
    expectedCenter: [70, 36] as [number, number],
    centerRegion: [
      [40, 10],
      [100, 10],
      [100, 62],
      [40, 62],
    ] as [number, number][],
  }
  for (let frame = 1; frame <= 12; frame++) {
    const result = tracker.process(
      brightPupilWithDarkIris(70, false, 70, 6),
      140,
      72,
      0,
      frame * 100,
      options
    )
    expect(result.pupil).not.toBeNull()
    expect(Math.abs(result.pupil!.major - 6)).toBeLessThan(1)
  }
})

test("a moving bright pupil beneath a separately dark lid does not collapse into its visible cap", () => {
  const tracker = new IrEyeTracker(cv)
  const options = {
    maxRadius: 24,
    expectedCenter: [70, 36] as [number, number],
  }
  for (let i = 0; i < 4; i++)
    expect(
      tracker.process(brightPupilWithDarkIris(), 140, 72, 0, i * 40, options)
        .pupil
    ).not.toBeNull()
  for (let i = 4; i < 16; i++) {
    const x = 70 + Math.round(3 * Math.sin((i - 4) / 3))
    const result = tracker.process(
      brightPupilWithDarkIris(x, true),
      140,
      72,
      0,
      i * 40,
      options
    )
    expect(result.pupil).not.toBeNull()
    expect(Math.abs(result.pupil!.center[0] - x)).toBeLessThan(1.5)
    expect(Math.abs(result.pupil!.center[1] - 36)).toBeLessThan(1.5)
    expect(Math.abs(result.pupil!.major - 11)).toBeLessThan(1.5)
    expect(Math.abs(result.pupil!.minor - 11)).toBeLessThan(1.5)
  }
})

test.each([
  [0, 126],
  [4, 126],
  [8, 126],
  [4, 145],
  [8, 145],
])(
  "a complete current pupil immediately recovers after simultaneous movement and illumination changes (%s)",
  (movement, intensity) => {
    const tracker = new IrEyeTracker(cv)
    for (let i = 0; i < 12; i++)
      expect(
        tracker.process(pupil(160, 120, 1, 0, i >= 4), width, height, 0, i * 40)
          .pupil
      ).not.toBeNull()
    for (let i = 12; i < 16; i++) {
      const result = tracker.process(
        pupil(160 + movement, 120, 1, 0, false, false, 210, intensity),
        width,
        height,
        0,
        i * 40
      )
      expect(result.pupil).not.toBeNull()
      expect(Math.abs(result.pupil!.center[0] - 160 - movement)).toBeLessThan(
        1.5
      )
      expect(Math.abs(result.pupil!.major - 30)).toBeLessThan(1.5)
    }
  }
)

test("an independently validated full fit refreshes its glare ceiling from current pixels", () => {
  const tracker = new PupilTracker(cv)
  const measure = (x: number, closed: boolean, iris: number, time: number) => {
    const pixels = brightPupilWithDarkIris(x, closed, iris).map(
      (value) => 255 - value
    )
    return tracker.accept(
      tracker.detect(pixels, 140, 72, 0, time, { includePreviewMasks: false }),
      time,
      140,
      72
    )
  }
  for (let i = 0; i < 12; i++)
    expect(measure(70, i >= 4, 70, i * 40).ellipse).not.toBeNull()
  const fresh = measure(78, false, 125, 480)
  expect(fresh.ellipse).not.toBeNull()
  expect(fresh.shapeObserved).not.toBe(false)
  expect(fresh.strongEvidence).toBe(true)
  expect(fresh.previews[fresh.selected]?.method).toBe("global")
  expect(fresh.pupilReflectionLimit).toBeGreaterThan(125)
  expect(fresh.pupilReflectionLimit).toBeLessThan(200)
})

function faintEye(cx: number, visible = true) {
  const width = 96,
    height = 48,
    gray = new Uint8Array(width * height)
  let random = 17
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0
      const noise = (random % 5) - 2
      const inside = visible && ((x - cx) / 8) ** 2 + ((y - 23) / 6) ** 2 <= 1
      gray[y * width + x] =
        145 + Math.round(x * 0.04) + noise - (inside ? 7 : 0)
    }
  return gray
}
const opening = [
  [14, 23],
  [28, 12],
  [67, 12],
  [82, 23],
  [67, 34],
  [28, 34],
] as [number, number][]

function changingContrastEye(
  contrast: number,
  occluded = false,
  cx = 48,
  radius = 10
) {
  const gray = new Uint8Array(96 * 48).fill(175)
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 96; x++) {
      const inside =
        ((x - cx) / radius) ** 2 + ((y - 23) / (radius * 0.8)) ** 2 <= 1
      const illumination = 0.04 * x + Math.sin(x * 13 + y * 19)
      let value = 175 + illumination
      if (inside) value -= contrast
      if (occluded && y < 18) value = 35
      gray[y * 96 + x] = Math.round(value)
    }
  }
  return gray
}

test("contrast recovery cannot replace a recent small pupil with a much larger faint outline", () => {
  const tracker = new IrEyeTracker(cv)
  const options = {
    centerRegion: opening,
    expectedCenter: [48, 23] as [number, number],
    centerRadius: 25,
    maxRadius: 18,
  }
  const coordinates = {
    origin: [48, 23] as [number, number],
    scale: 68,
    angle: 0,
  }
  for (const timestamp of [100, 200]) {
    expect(
      tracker.process(
        changingContrastEye(65, false, 48, 6),
        96,
        48,
        0,
        timestamp,
        options,
        coordinates
      ).pupil
    ).not.toBeNull()
  }
  for (const timestamp of [300, 400]) {
    expect(
      tracker.process(
        changingContrastEye(5, false, 48, 13),
        96,
        48,
        0,
        timestamp,
        options,
        coordinates
      ).pupil
    ).toBeNull()
  }
  const recovered = tracker.process(
    changingContrastEye(65, false, 48, 6),
    96,
    48,
    0,
    500,
    options,
    coordinates
  )
  expect(recovered.pupil).not.toBeNull()
  expect(recovered.pupil!.major).toBeLessThan(7)
  // Shape history is a short-lived search constraint, never permanent anatomy.
  const acquired = tracker.process(
    changingContrastEye(65, false, 48, 13),
    96,
    48,
    0,
    4000,
    options,
    coordinates
  )
  expect(acquired.pupil).not.toBeNull()
  expect(acquired.pupil!.major).toBeGreaterThan(11)
})

test("shared IR size evidence permits gradual dilation and independent camera-scale changes", () => {
  const tracker = new IrEyeTracker(cv)
  const options = {
    centerRegion: opening,
    expectedCenter: [48, 23] as [number, number],
    centerRadius: 25,
    maxRadius: 18,
  }
  for (let frame = 0; frame < 10; frame++) {
    const radius = 6 * 1.05 ** frame
    const result = tracker.process(
      changingContrastEye(65, false, 48, radius),
      96,
      48,
      0,
      100 + frame * 100,
      options,
      { origin: [48, 23], scale: 68, angle: 0 }
    )
    expect(result.pupil).not.toBeNull()
    expect(Math.abs(result.pupil!.major - radius)).toBeLessThan(1)
  }
  const zoomed = tracker.process(
    changingContrastEye(65, false, 48, 14),
    96,
    48,
    0,
    1100,
    options,
    { origin: [48, 23], scale: 136, angle: 0 }
  )
  expect(zoomed.pupil).not.toBeNull()
  expect(zoomed.pupil!.major).toBeGreaterThan(12)
})

test("a recent size bound follows prolonged low-contrast dilation", () => {
  const tracker = new IrEyeTracker(cv)
  const options = {
    centerRegion: opening,
    expectedCenter: [48, 23] as [number, number],
    centerRadius: 25,
    maxRadius: 18,
  }
  for (let frame = 0; frame <= 48; frame++) {
    const radius = 6 + (5 * frame) / 48
    const result = tracker.process(
      changingContrastEye(frame === 0 ? 65 : 10, false, 48, radius),
      96,
      48,
      0,
      100 + frame * 100,
      options,
      { origin: [48, 23], scale: 68, angle: 0 }
    )
    expect(result.pupil).not.toBeNull()
    expect(Math.abs(result.pupil!.major - radius)).toBeLessThan(1.2)
  }
  expect(
    tracker.process(
      new Uint8Array(96 * 48).fill(175),
      96,
      48,
      0,
      5000,
      options,
      { origin: [48, 23], scale: 68, angle: 0 }
    ).pupil
  ).toBeNull()
})

test("native success keeps contrast recovery ready for a newly faint partially covered pupil", () => {
  const tracker = new IrEyeTracker(cv)
  const options = {
    centerRegion: opening,
    expectedCenter: [48, 23] as [number, number],
    centerRadius: 25,
    maxRadius: 14,
  }
  for (let frame = 0; frame < 6; frame++) {
    expect(
      tracker.process(changingContrastEye(65), 96, 48, 0, frame * 40, options)
        .pupil
    ).not.toBeNull()
  }
  const centers: number[] = []
  for (let frame = 6; frame < 10; frame++) {
    const center = 48 + (frame - 6) * 0.4
    const result = tracker.process(
      changingContrastEye(10, true, center),
      96,
      48,
      0,
      frame * 40,
      options
    )
    expect(result.pupil).not.toBeNull()
    expect(
      Math.hypot(result.pupil!.center[0] - center, result.pupil!.center[1] - 23)
    ).toBeLessThan(2)
    expect(result.pupil!.major).toBeGreaterThan(8)
    centers.push(result.pupil!.center[0])
  }
  expect(centers.at(-1)! - centers[0]!).toBeGreaterThan(0.5)
  const blank = tracker.process(
    new Uint8Array(96 * 48).fill(175),
    96,
    48,
    0,
    500,
    options
  )
  expect(blank.pupil).toBeNull()
})
test("automatic full-face IR tracks a faint moving pupil without a manual cutoff", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 12; i++) {
    const x = 43 + i
    const result = tracker.process(faintEye(x), 96, 48, 0, i * 40, {
      centerRegion: opening,
      expectedCenter: [48, 23],
      centerRadius: 26,
      maxRadius: 12,
    })
    expect(result.pupil).not.toBeNull()
    expect(
      Math.hypot(result.pupil!.center[0] - x, result.pupil!.center[1] - 23)
    ).toBeLessThan(2)
  }
  expect(
    tracker.process(faintEye(43, false), 96, 48, 0, 480, {
      centerRegion: opening,
      maxRadius: 12,
    }).pupil
  ).toBeNull()
})

test("native full-face evidence remains unchanged when enhancement is available", () => {
  const native = new IrEyeTracker(cv),
    automatic = new IrEyeTracker(cv)
  const frame = pupil()
  const plain = native.process(frame, width, height, 0, 0)
  const bounded = automatic.process(frame, width, height, 0, 0, {
    centerRegion: [
      [50, 50],
      [270, 50],
      [270, 200],
      [50, 200],
    ],
  })
  expect(bounded.pupil).toEqual(plain.pupil)
})

test("a local glare fit cannot displace a supported dark pupil in a small IR crop", () => {
  const cropWidth = 80
  const cropHeight = 38
  const pupilCenter = [54.04, 15.52] as const
  const bounds = {
    maxRadius: 12,
    centerRadius: 16,
    expectedCenter: [51, 16],
    centerRegion: [
      [10, 23],
      [24, 12],
      [40, 10],
      [56, 10],
      [70, 20],
      [55, 24],
      [30, 26],
    ],
  } satisfies NonNullable<Parameters<IrEyeTracker["process"]>[5]>
  const tracker = new IrEyeTracker(cv)
  const spot = (
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    falloff: number
  ) => Math.exp(-falloff * ((x / radiusX) ** 2 + (y / radiusY) ** 2))
  let measured: ReturnType<IrEyeTracker["process"]>["pupil"] = null
  for (const [frame, glareStrength] of [0, 0.1, 0.3, 1].entries()) {
    let noiseSeed = 43 + frame
    const gray = new Uint8Array(cropWidth * cropHeight)
    for (let y = 0; y < cropHeight; y++) {
      for (let x = 0; x < cropWidth; x++) {
        noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0
        const noise = (noiseSeed / 4294967296 - 0.5) * 5
        const pupil = spot(
          x - pupilCenter[0],
          y - pupilCenter[1],
          5.33,
          3.86,
          0.8
        )
        const glare = spot(x - 45.24, y - 19.4, 4.5, 3.2, 0.9)
        const lid = spot(x - 48, y - 13 + 0.08 * (x - 48), 23, 6, 0.7)
        const cheek = spot(x - 30, y - 28, 32, 10, 0.8)
        const ambient = 25 + 2.94 * Math.sin(y * 2) + 0.1 * (x - 40)
        const intensity =
          ambient -
          8 * lid +
          10 * cheek -
          18.44 * pupil +
          34.69 * glare * glareStrength +
          noise
        gray[y * cropWidth + x] = Math.max(
          0,
          Math.min(255, Math.round(intensity))
        )
      }
    }
    measured = tracker.process(
      gray,
      cropWidth,
      cropHeight,
      0,
      100 + 100 * frame,
      bounds,
      { origin: [40, 20], scale: 145, angle: -0.08 }
    ).pupil
  }
  expect(measured).not.toBeNull()
  expect(
    Math.hypot(
      measured!.center[0] - pupilCenter[0],
      measured!.center[1] - pupilCenter[1]
    )
  ).toBeLessThan(2.5)
})

test("a brighter scleral patch cannot hide a faint dark pupil in a full-face eye", () => {
  const gray = faintEye(43)
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 96; x++)
      if (((x - 70) / 8) ** 2 + ((y - 23) / 6) ** 2 <= 1) gray[y * 96 + x] = 190
  const tracker = new IrEyeTracker(cv)
  const result = tracker.process(gray, 96, 48, 0, 0, {
    centerRegion: opening,
    expectedCenter: [48, 23],
    centerRadius: 30,
    maxRadius: 12,
  })
  expect(result.pupil).not.toBeNull()
  expect(
    Math.hypot(result.pupil!.center[0] - 43, result.pupil!.center[1] - 23)
  ).toBeLessThan(2)
})

test.each([
  [60, 180, 126],
  [150, 190, 165],
  [150, 180, 160],
])(
  "a remote shadow cannot veto a locally supported full-face pupil (%s)",
  (shadow, background, intensity) => {
    const gray = new Uint8Array(96 * 48)
    for (let y = 0; y < 48; y++)
      for (let x = 0; x < 96; x++)
        gray[y * 96 + x] =
          x < 42
            ? shadow
            : ((x - 63) / 8) ** 2 + ((y - 23) / 6) ** 2 <= 1
              ? intensity
              : background
    const tracker = new IrEyeTracker(cv)
    const result = tracker.process(gray, 96, 48, 0, 0, {
      centerRegion: opening,
      expectedCenter: [48, 23],
      centerRadius: 30,
      maxRadius: 12,
    })
    expect(result.pupil).not.toBeNull()
    expect(
      Math.hypot(result.pupil!.center[0] - 63, result.pupil!.center[1] - 23)
    ).toBeLessThan(2)
  }
)

test.each([3, 5, 7])(
  "full-face IR follows a small pupil through local illumination and glare (%s)",
  (contrast) => {
    const tracker = new IrEyeTracker(cv)
    for (let i = 0; i < 12; i++) {
      const x = 43 + i,
        gray = new Uint8Array(96 * 48)
      let random = 17
      for (let y = 0; y < 48; y++)
        for (let px = 0; px < 96; px++) {
          random = (Math.imul(random, 1664525) + 1013904223) >>> 0
          const inside = ((px - x) / 7) ** 2 + ((y - 23) / 5) ** 2 <= 1
          gray[y * 96 + px] = Math.round(
            125 +
              px * 0.25 +
              y * 0.1 +
              (random % 5) -
              2 -
              (inside ? contrast : 0)
          )
          if ((px - x - 2) ** 2 + (y - 24) ** 2 <= 2) gray[y * 96 + px] = 230
        }
      const result = tracker.process(gray, 96, 48, 0, i * 40, {
        centerRegion: opening,
        expectedCenter: [48, 23],
        centerRadius: 30,
        maxRadius: 12,
      })
      expect(result.pupil).not.toBeNull()
      expect(
        Math.hypot(result.pupil!.center[0] - x, result.pupil!.center[1] - 23)
      ).toBeLessThan(2)
      expect(result.pupil!.major).toBeGreaterThan(5)
      expect(result.pupil!.major).toBeLessThan(9)
    }
  }
)

test.each([3, 5, 8])(
  "local illumination recovery cannot turn isolated glare into a pupil (%s)",
  (radius) => {
    const tracker = new IrEyeTracker(cv)
    for (let i = 0; i < 12; i++) {
      const gray = new Uint8Array(96 * 48),
        x = 43 + i
      let random = 17
      for (let y = 0; y < 48; y++)
        for (let px = 0; px < 96; px++) {
          random = (Math.imul(random, 1664525) + 1013904223) >>> 0
          gray[y * 96 + px] = Math.round(
            125 + px * 0.25 + y * 0.1 + (random % 5) - 2
          )
          if ((px - x - 2) ** 2 + (y - 24) ** 2 <= radius ** 2)
            gray[y * 96 + px] = 230
        }
      expect(
        tracker.process(gray, 96, 48, 0, i * 40, {
          centerRegion: opening,
          expectedCenter: [48, 23],
          centerRadius: 30,
          maxRadius: 12,
        }).pupil
      ).toBeNull()
    }
  }
)

function slopedEye(
  slope: number,
  visible: boolean,
  glareRadius: number,
  noiseRange = 5,
  seed = 17,
  verticalSlope = 0.1
) {
  const gray = new Uint8Array(96 * 48)
  let random = seed
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 96; x++) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0
      const inside = visible && ((x - 48) / 7) ** 2 + ((y - 23) / 5) ** 2 <= 1
      gray[y * 96 + x] = Math.round(
        135 +
          slope * (x - 48) +
          verticalSlope * (y - 23) +
          (random % noiseRange) -
          Math.floor(noiseRange / 2) -
          (inside ? 5 : 0)
      )
      if (glareRadius > 0 && (x - 50) ** 2 + (y - 24) ** 2 <= glareRadius ** 2)
        gray[y * 96 + x] = 230
    }
  return gray
}
const slopedOptions = {
  centerRegion: opening,
  expectedCenter: [48, 23] as [number, number],
  centerRadius: 30,
  maxRadius: 12,
}
test("illumination slope cannot maintain pupil history after the pupil disappears", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 8; i++)
    expect(
      tracker.process(
        slopedEye(0.6, true, Math.SQRT2),
        96,
        48,
        0,
        i * 40,
        slopedOptions
      ).pupil
    ).not.toBeNull()
  for (let i = 8; i < 12; i++)
    expect(
      tracker.process(
        slopedEye(0.6, false, 0),
        96,
        48,
        0,
        i * 40,
        slopedOptions
      ).pupil
    ).toBeNull()
})
test("a steep illumination slope and isolated glare cannot establish a pupil", () => {
  expect(
    new IrEyeTracker(cv).process(
      slopedEye(1, false, 5),
      96,
      48,
      0,
      0,
      slopedOptions
    ).pupil
  ).toBeNull()
})
test("invalid fractional crop dimensions fail without allocating a recovery image", () => {
  expect(
    new IrEyeTracker(cv).process(
      new Uint8Array(4632),
      96.5,
      48,
      0,
      0,
      slopedOptions
    ).pupil
  ).toBeNull()
})

test.each([0, 0.25])(
  "noise cannot maintain a disappeared pupil (slope%s)",
  (slope) => {
    const tracker = new IrEyeTracker(cv)
    for (let i = 0; i < 8; i++)
      expect(
        tracker.process(
          slopedEye(slope, true, 1.4, 11),
          96,
          48,
          0,
          i * 40,
          slopedOptions
        ).pupil
      ).not.toBeNull()
    for (let i = 8; i < 16; i++)
      expect(
        tracker.process(
          slopedEye(slope, false, 0, 11),
          96,
          48,
          0,
          i * 40,
          slopedOptions
        ).pupil
      ).toBeNull()
  }
)
test("noisy flat pixels and a compact glint cannot cold acquire a pupil", () => {
  expect(
    new IrEyeTracker(cv).process(
      slopedEye(0, false, 1.4, 11),
      96,
      48,
      0,
      0,
      slopedOptions
    ).pupil
  ).toBeNull()
})
test("remaining glare cannot sustain a pupil after it disappears", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 8; i++)
    expect(
      tracker.process(
        slopedEye(0.6, true, 1.4),
        96,
        48,
        0,
        i * 40,
        slopedOptions
      ).pupil
    ).not.toBeNull()
  for (let i = 8; i < 12; i++)
    expect(
      tracker.process(
        slopedEye(0.6, false, 8),
        96,
        48,
        0,
        i * 40,
        slopedOptions
      ).pupil
    ).toBeNull()
})

test("a brighter distant reflection cannot hide broad local glare", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 8; i++)
    expect(
      tracker.process(
        slopedEye(0.6, true, 1.4),
        96,
        48,
        0,
        i * 40,
        slopedOptions
      ).pupil
    ).not.toBeNull()
  const gray = slopedEye(0.6, false, 8)
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 96; x++) {
      if ((x - 50) ** 2 + (y - 24) ** 2 <= 64) gray[y * 96 + x] = 190
      if ((x - 71) ** 2 + (y - 24) ** 2 <= 2) gray[y * 96 + x] = 255
    }
  expect(tracker.process(gray, 96, 48, 0, 320, slopedOptions).pupil).toBeNull()
})

test("global enhancement cannot maintain a pupil using noisy vertical lighting and remaining glare", () => {
  const tracker = new IrEyeTracker(cv)
  for (let i = 0; i < 8; i++)
    expect(
      tracker.process(
        slopedEye(0, true, 1.4, 11, 123, 0.6),
        96,
        48,
        0,
        i * 40,
        slopedOptions
      ).pupil
    ).not.toBeNull()
  expect(
    tracker.process(
      slopedEye(0, false, 5, 11, 123, 0.6),
      96,
      48,
      0,
      320,
      slopedOptions
    ).pupil
  ).toBeNull()
})

type RefinerTestEye = {
  center: [number, number]
  radius: number
  strongEvidence: boolean
  origin: [number, number]
  span: number
  angle: number
}

function refinementEye(
  x: number,
  y: number,
  strongEvidence = true
): RefinerTestEye {
  return {
    center: [x, y],
    radius: 8,
    strongEvidence,
    origin: [44, 30],
    span: 80,
    angle: 0,
  }
}

function refinementPatch(cx: number, cy: number, present = true) {
  const width = 96
  const height = 64
  const gray = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx
      const dy = y - cy
      const dark = present && (dx / 8) ** 2 + (dy / 7.4) ** 2 <= 1
      const glint = present && (dx - 3) ** 2 + (dy - 3) ** 2 < 2
      gray[y * width + x] = glint
        ? 226
        : Math.round((dark ? 67 : 103) + x * 0.09)
    }
  }
  return { gray, width, height, x: 0, y: 0, scaleX: 1, scaleY: 1 }
}

test("a fresh pupil template repairs an unsupported one-eye jump from current pixels", () => {
  const refiner = new IrBinocularPupilRefiner()
  const previous = [refinementEye(44, 30), refinementEye(44, 30)] as const
  const patch = refinementPatch(44, 30)
  expect(refiner.refine(previous, 100, () => patch)).toEqual([
    [44, 30],
    [44, 30],
  ])
  const wrong = [refinementEye(37, 22, false), previous[1]] as const
  expect(refiner.refine(wrong, 100, () => patch)).toEqual([
    [37, 22],
    [44, 30],
  ])
  const corrected = refiner.refine(wrong, 230, () => patch)
  expect(Math.hypot(corrected[0]![0] - 44, corrected[0]![1] - 30)).toBeLessThan(
    1.5
  )
  expect(corrected[1]).toEqual([44, 30])
  expect(wrong[0].center).toEqual([37, 22])
})

test("pupil refinement preserves binocular movement and cannot use a stale or unsupported template", () => {
  const refiner = new IrBinocularPupilRefiner()
  const previous = [refinementEye(44, 30), refinementEye(44, 30)] as const
  const patch = refinementPatch(44, 30)
  refiner.refine(previous, 100, () => patch)
  const moved = [
    refinementEye(55, 33, false),
    refinementEye(55, 33, false),
  ] as const
  const movedPatch = refinementPatch(55, 33)
  expect(refiner.refine(moved, 230, () => movedPatch)).toEqual([
    [55, 33],
    [55, 33],
  ])
  const jump = [refinementEye(37, 22, false), moved[1]] as const
  const flat = refinementPatch(55, 33, false)
  expect(
    refiner.refine(jump, 330, (eye) => (eye === 0 ? flat : movedPatch))
  ).toEqual([
    [37, 22],
    [55, 33],
  ])
  refiner.reset()
  refiner.refine(previous, 400, () => patch)
  const stale = [refinementEye(37, 22, false), previous[1]] as const
  expect(refiner.refine(stale, 751, () => patch)).toEqual([
    [37, 22],
    [44, 30],
  ])
})

test("missing pupils clear the template and strong fits remain unchanged", () => {
  const refiner = new IrBinocularPupilRefiner()
  const previous = [refinementEye(44, 30), refinementEye(44, 30)] as const
  const patch = refinementPatch(44, 30)
  refiner.refine(previous, 100, () => patch)
  const strong = [refinementEye(37, 22), previous[1]] as const
  expect(refiner.refine(strong, 200, () => patch)).toEqual([
    [37, 22],
    [44, 30],
  ])
  expect(refiner.refine([null, previous[1]], 300, () => patch)).toEqual([
    null,
    [44, 30],
  ])
  const weak = [refinementEye(37, 22, false), previous[1]] as const
  expect(refiner.refine(weak, 400, () => patch)).toEqual([
    [37, 22],
    [44, 30],
  ])
})

test("dark pupil refinement bypasses bright eyes and clears their template", () => {
  const refiner = new IrBinocularPupilRefiner()
  const previous = [refinementEye(44, 30), refinementEye(44, 30)] as const
  const patch = refinementPatch(44, 30)
  refiner.refine(previous, 100, () => patch)
  const weak = refinementEye(37, 22, false)
  expect(
    refiner.refine(
      [{ ...weak, polarity: "bright" }, previous[1]],
      230,
      () => patch
    )
  ).toEqual([
    [37, 22],
    [44, 30],
  ])
  expect(refiner.refine([weak, previous[1]], 330, () => patch)).toEqual([
    [37, 22],
    [44, 30],
  ])
})
