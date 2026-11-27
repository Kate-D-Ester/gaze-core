import { inflateSync } from "node:zlib"
import { beforeAll, expect, test } from "bun:test"
import { loadOpenCv } from "../../apps/web/src/features/eye-tracking/opencv"
import {
  detectSpatialPupil,
  refineContour,
} from "../../apps/web/src/features/eye-tracking/detection"
import type {
  Ellipse,
  Point,
} from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
let cv: Awaited<ReturnType<typeof loadOpenCv>>["cv"]
beforeAll(async () => {
  cv = (await loadOpenCv()).cv
})
function frame(angle = 0.55, glint = false) {
  const width = 320,
    height = 240,
    data = new Uint8Array(width * height).fill(170),
    c = Math.cos(angle),
    s = Math.sin(angle)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = x - 158,
        dy = y - 117,
        u = dx * c + dy * s,
        v = -dx * s + dy * c
      if ((u * u) / 36 ** 2 + (v * v) / 23 ** 2 <= 1) data[y * width + x] = 20
      if (glint && (x - 152) ** 2 + (y - 113) ** 2 < 3 ** 2)
        data[y * width + x] = 250
    }
  return data
}
test("real OpenCV fits an unequal rotated ellipse and preserves threshold previews", () => {
  const result = detectSpatialPupil(cv, frame(), 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(result.previews).toHaveLength(3)
  expect(result.ellipse!.center[0]).toBeCloseTo(158, 0)
  expect(result.ellipse!.center[1]).toBeCloseTo(117, 0)
  expect(result.ellipse!.major).toBeGreaterThan(result.ellipse!.minor * 1.3)
  expect(Math.abs(Math.sin(result.ellipse!.angle - 0.55))).toBeLessThan(0.08)
  expect(result.ellipse!.confidence).toBeGreaterThan(0.85)
})
test("preview masks can be skipped without changing pupil detection", () => {
  const data = frame()
  const withMasks = detectSpatialPupil(cv, data, 320, 240, 0)
  const withoutMasks = detectSpatialPupil(cv, data, 320, 240, 0, {
    includePreviewMasks: false,
  })
  expect(withoutMasks.ellipse).toEqual(withMasks.ellipse)
  expect(withoutMasks.selected).toBe(withMasks.selected)
  expect(withoutMasks.previews.map((preview) => preview.threshold)).toEqual(
    withMasks.previews.map((preview) => preview.threshold)
  )
  expect(withMasks.previews.every((preview) => !!preview.mask)).toBe(true)
  expect(withoutMasks.previews.every((preview) => !preview.mask)).toBe(true)
})
test("preview visibility does not change threshold selection or exceed the comparison budget", () => {
  const previous = {
    center: [158, 117] as Point,
    major: 36,
    minor: 23,
    angle: 0.55,
    confidence: 0.99,
  }
  const countContours = () => {
    let calls = 0
    const instrumented = new Proxy(cv, {
      get(target, property) {
        const value = Reflect.get(target, property, target)
        if (property === "findContours")
          return (...args: unknown[]) => {
            calls++
            return value.apply(target, args)
          }
        return typeof value === "function" ? value.bind(target) : value
      },
    })
    return { cv: instrumented, calls: () => calls }
  }
  const complete = countContours()
  const fast = countContours()
  const fullResult = detectSpatialPupil(complete.cv, frame(), 320, 240, 0, {
    previous,
    previousSelected: 1,
    includePreviewMasks: true,
  })
  const fastResult = detectSpatialPupil(fast.cv, frame(), 320, 240, 0, {
    previous,
    previousSelected: 1,
    includePreviewMasks: false,
  })

  expect(complete.calls()).toBeLessThanOrEqual(4)
  expect(fast.calls()).toBeLessThanOrEqual(4)
  expect(fastResult.selected).toBe(fullResult.selected)
  expect(fastResult.ellipse?.center[0]).toBeCloseTo(
    fullResult.ellipse!.center[0],
    1
  )
  expect(fastResult.ellipse?.center[1]).toBeCloseTo(
    fullResult.ellipse!.center[1],
    1
  )
})
test("a small specular highlight does not displace the pupil center", () => {
  const result = detectSpatialPupil(cv, frame(0.55, true), 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 158, result.ellipse!.center[1] - 117)
  ).toBeLessThan(2)
})
test("automatic acquisition separates a dim pupil from a close-intensity iris", () => {
  const width = 320
  const height = 220
  const center: Point = [216, 91]
  const gray = Uint8Array.from({ length: width * height }, (_, index) => {
    const x = (index % width) - center[0]
    const y = Math.floor(index / width) - center[1]
    const pupilRadius = Math.hypot(x / 23, y / 18)
    const rim = Math.max(0, Math.min(1, (pupilRadius - 0.75) * 2))
    const illumination = Math.max(0, Math.abs(y) - 23) * 0.5
    return Math.round(49 + 15 * rim + illumination)
  })
  const result = detectSpatialPupil(cv, gray, width, height, 0, {
    thresholdMode: "auto",
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.ellipse!.center[0]).toBeCloseTo(center[0], 0)
  expect(result.ellipse!.center[1]).toBeCloseTo(center[1], 0)
  expect(result.ellipse!.major).toBeGreaterThan(20)
  expect(result.ellipse!.major).toBeLessThan(25)
})
test.each([
  [14, 0],
  [8, 0.6],
])(
  "automatic acquisition finds a dim off-axis pupil with minor radius %d",
  (minor, angle) => {
    const width = 640
    const height = 360
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const gray = Uint8Array.from({ length: width * height }, (_, index) => {
      const x = index % width
      const y = Math.floor(index / width)
      if (x < 72 || x >= 568) return 0
      const dx = x - 409
      const dy = y - 123
      const radius = Math.hypot(
        (dx * cos + dy * sin) / 20,
        (-dx * sin + dy * cos) / minor
      )
      const edge = Math.max(0, Math.min(1, (radius - 0.75) * 2))
      const iris = 56 + Math.abs(y - 125) * 0.37
      const glint = (x - 411) ** 2 + (y - 125) ** 2 <= 4
      return glint ? 230 : Math.round(iris - 17 * (1 - edge))
    })
    const result = detectSpatialPupil(cv, gray, width, height, 0, {
      thresholdMode: "auto",
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    const ellipse = result.ellipse!
    expect(
      Math.hypot(ellipse.center[0] - 409, ellipse.center[1] - 123)
    ).toBeLessThan(2)
    expect(Math.abs(ellipse.major - 20)).toBeLessThan(3)
    expect(Math.abs(ellipse.minor - minor)).toBeLessThan(3)
    expect(Math.abs(Math.sin(ellipse.angle - angle))).toBeLessThan(0.15)
  }
)
test.each([360, 174])(
  "reacquires a faint narrow pupil in a %d px high region",
  (height) => {
    const width = 640
    const cropped = height < 360
    const center: Point = [170, cropped ? 90 : 296]
    const gray = Uint8Array.from({ length: width * height }, (_, index) => {
      const x = index % width
      const y = Math.floor(index / width)
      if (x > 510) return 0
      const dx = x - center[0]
      const dy = y - center[1]
      const u = dx * 0.97 + dy * 0.24
      const v = -dx * 0.24 + dy * 0.97
      const radius = Math.hypot(u / 27, v / 9)
      const pupil = Math.max(0, Math.min(1, (1.27 - radius) / 0.55))
      const shadow = 29 * Math.exp(-(((dy - 0.23 * dx + 8) / 32) ** 2))
      return Math.round((cropped ? 85 : 55) - shadow - 15 * pupil)
    })
    const result = detectSpatialPupil(cv, gray, width, height, 0, {
      frameShortSide: 360,
      trackingAnchor: {
        center: [111, center[1] - 33],
        major: 29,
        minor: 18,
        angle: 0.9,
        confidence: 0.95,
      },
      trackingAnchorConfirmed: true,
      previousAgeMs: 800,
      pupilIntensity: cropped ? 48 : 18,
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    const ellipse = result.ellipse!
    expect(
      Math.hypot(ellipse.center[0] - center[0], ellipse.center[1] - center[1])
    ).toBeLessThan(4)
    expect(Math.abs(ellipse.major - 27)).toBeLessThan(6)
    expect(Math.abs(ellipse.minor - 9)).toBeLessThan(4)
  }
)
test.each([
  { intensity: 50, center: [213, 38], angle: 0.17, moved: false },
  { intensity: 92, center: [213, 38], angle: 0.17, moved: false },
  { intensity: 50, center: [342, 104], angle: 0.38, moved: true },
  { intensity: 92, center: [342, 104], angle: 0.38, moved: true },
])(
  "recovers a soft off-axis pupil at $center with intensity $intensity",
  ({ intensity, center, angle, moved }) => {
    const width = 432
    const height = 214
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const previous: Ellipse = {
      center: [center[0] - 17, center[1] - 7],
      major: 29,
      minor: 20,
      angle,
      confidence: 0.95,
    }
    const gray = Uint8Array.from({ length: width * height }, (_, index) => {
      const x = (index % width) - center[0]
      const y = Math.floor(index / width) - center[1]
      const radius = Math.hypot((x * c + y * s) / 28, (-x * s + y * c) / 10)
      const rim = Math.max(0, Math.min(1, (radius - 0.57) / 0.86))
      return Math.round(
        intensity +
          16 * rim +
          Math.max(-7, y * 0.35) -
          Math.max(0, x - 145) * 0.17
      )
    })
    const result = detectSpatialPupil(
      cv,
      gray,
      width,
      height,
      intensity === 92 ? -2 : 0,
      {
        frameShortSide: 480,
        trackingAnchor: previous,
        trackingAnchorConfirmed: true,
        previous: moved ? previous : null,
        previousAgeMs: moved ? 34 : 850,
        previousShapeAgeMs: moved ? 34 : 850,
        pupilIntensity: intensity,
        includePreviewMasks: false,
      }
    )
    expect(result.ellipse).not.toBeNull()
    const ellipse = result.ellipse!
    expect(
      Math.hypot(ellipse.center[0] - center[0], ellipse.center[1] - center[1])
    ).toBeLessThan(4)
    expect(Math.abs(ellipse.major - 28)).toBeLessThan(4)
    expect(Math.abs(ellipse.minor - 10)).toBeLessThan(3)
    expect(result.previews[result.selected]?.label).toBe("Soft rim recovery")
  }
)
test.each([3, 18])(
  "measures a faint rim from current pixels after a %d px shift",
  (shift) => {
    const width = 423
    const height = 214
    const center: Point = [221, 104]
    const previous: Ellipse = {
      center: [center[0] + shift, center[1] - 3],
      major: 29,
      minor: 21,
      angle: 0.14,
      confidence: 0.96,
    }
    const gray = Uint8Array.from({ length: width * height }, (_, index) => {
      const x = (index % width) - center[0]
      const y = Math.floor(index / width) - center[1]
      const c = Math.cos(0.1)
      const s = Math.sin(0.1)
      const radius = Math.hypot((x * c + y * s) / 28, (-x * s + y * c) / 20)
      const edge = Math.max(0, Math.min(1, 0.5 + (radius - 1) / 0.65))
      return Math.round(
        121 + 12 * edge + Math.max(-7, y * 0.38) - Math.max(0, x - 120) * 0.12
      )
    })
    const detect = (image: Uint8Array) =>
      detectSpatialPupil(cv, image, width, height, -2, {
        frameShortSide: 480,
        trackingAnchor: previous,
        previous,
        trackingAnchorConfirmed: true,
        previousAgeMs: 34,
        previousShapeAgeMs: 34,
        pupilIntensity: 121,
        includePreviewMasks: false,
      })
    const fit = detect(gray)
    expect(fit.ellipse).not.toBeNull()
    const ellipse = fit.ellipse!
    expect(
      Math.hypot(ellipse.center[0] - center[0], ellipse.center[1] - center[1])
    ).toBeLessThan(3)
    expect(Math.abs(ellipse.major - 28)).toBeLessThan(3)
    expect(detect(new Uint8Array(gray.length).fill(121)).ellipse).toBeNull()
  }
)
test.each([
  { center: [47, 40] as Point, verticalShift: -2 },
  { center: [179, 144] as Point, verticalShift: 1 },
])(
  "keeps an accurate pupil fit when the rim softens near $center",
  ({ center, verticalShift }) => {
    const width = 240
    const height = 180
    const major = 23
    const minor = 13
    const angle = 0.4
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const previous = {
      center: [center[0] - 1, center[1] - verticalShift] as Point,
      major,
      minor,
      angle,
      confidence: 0.95,
    }
    const detect = (pupilVisible: boolean) => {
      const gray = Uint8Array.from({ length: width * height }, (_, index) => {
        const x = (index % width) - center[0]
        const y = Math.floor(index / width) - center[1]
        const radius = Math.hypot(
          (c * x + s * y) / major,
          (c * y - s * x) / minor
        )
        const edge = Math.min(1, Math.max(0, 0.5 + (radius - 1) / 0.42))
        const lash = y < -9 && y > -15 && Math.abs(x + 5) < 23 ? -13 : 0
        const shade =
          Math.min(8, Math.max(-8, y * 0.22)) +
          3 * Math.sin(x * 0.14 + y * 0.08)
        const glint = (x - 4) ** 2 + (y + 4) ** 2 < 9 ? 50 : 0
        return Math.round(
          42 + 16 * (pupilVisible ? edge : 1) + lash + shade + glint
        )
      })
      return detectSpatialPupil(cv, gray, width, height, 0, {
        previous,
        previousAgeMs: 33,
        previousShapeAgeMs: 33,
        trackingAnchor: previous,
        trackingAnchorConfirmed: true,
        pupilIntensity: 44,
        includePreviewMasks: false,
      }).ellipse
    }
    const ellipse = detect(true)
    expect(ellipse).not.toBeNull()
    expect(
      Math.hypot(ellipse!.center[0] - center[0], ellipse!.center[1] - center[1])
    ).toBeLessThan(1)
    expect(Math.abs(ellipse!.major - major)).toBeLessThan(1)
    expect(Math.abs(ellipse!.minor - minor)).toBeLessThan(1)
    expect(detect(false)).toBeNull()
  }
)
test("near-eye low-light recovery measures a diffuse rim without admitting an absent pupil", () => {
  const width = 240,
    height = 180
  const center: Point = [120, 90]
  const previous: Ellipse = {
    center: [119, 89],
    major: 26,
    minor: 18,
    angle: 0.35,
    confidence: 0.95,
  }
  const image = (visible: boolean) =>
    Uint8Array.from({ length: width * height }, (_, i) => {
      const x = (i % width) - center[0],
        y = Math.floor(i / width) - center[1]
      const c = Math.cos(previous.angle),
        s = Math.sin(previous.angle)
      const radius = Math.hypot((c * x + s * y) / 26, (c * y - s * x) / 18)
      // Smooth defocus with a derivative peak at the actual pupil boundary.
      const edge = 0.5 + 0.5 * Math.tanh(((radius - 1) * 2) / 0.7)
      const shade = Math.max(-2, Math.min(2, y * 0.025))
      const glint = (x - 4) ** 2 + (y + 4) ** 2 < 4 ? 90 : 0
      const lash = y < -28 && y > -32 && Math.abs(x) < 40 ? -20 : 0
      return Math.round(35 + 12 * (visible ? edge : 1) + shade + glint + lash)
    })
  const options = {
    previous,
    previousAgeMs: 33,
    previousShapeAgeMs: 33,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 35,
    includePreviewMasks: false,
    lowLightTracking: true,
  }
  const fit = detectSpatialPupil(cv, image(true), width, height, 0, options)
  expect(
    detectSpatialPupil(cv, image(true), width, height, 0, {
      ...options,
      lowLightTracking: false,
    }).ellipse
  ).toBeNull()
  expect(fit.ellipse).not.toBeNull()
  expect(
    Math.hypot(fit.ellipse!.center[0] - 120, fit.ellipse!.center[1] - 90)
  ).toBeLessThan(1.5)
  expect(Math.abs(fit.ellipse!.major - 26)).toBeLessThan(1.5)
  expect(Math.abs(fit.ellipse!.minor - 18)).toBeLessThan(1.5)
  expect(
    detectSpatialPupil(cv, image(false), width, height, 0, options).ellipse
  ).toBeNull()
})
function noisyDimPupil(center: Point, phase = 0, visible = true) {
  return Uint8Array.from({ length: 240 * 180 }, (_, i) => {
    const x = i % 240
    const y = Math.floor(i / 240)
    const radius = Math.hypot((x - center[0]) / 26, (y - center[1]) / 15)
    const edge = 0.5 + 0.5 * Math.tanh((radius - 1) / 0.15)
    const noise =
      1.7 * Math.sin(x * 1.3 + y * 0.8 + phase) +
      1.5 * Math.cos(x * 0.7 - y * 1.1 - phase)
    return Math.round(36 + 8 * (visible ? edge : 1) + noise)
  })
}
const dimPupilAnchor: Ellipse = {
  center: [115, 90],
  major: 26,
  minor: 15,
  angle: 0,
  confidence: 0.95,
}
function reflectionRecoveryFrame(
  reflection: "inside" | "outside" | "broad" | "ring" | "none",
  pupilVisible = true
) {
  return Uint8Array.from({ length: 320 * 180 }, (_, index) => {
    const x = index % 320
    const y = Math.floor(index / 320)
    const oldRadius = Math.hypot((x - 95) / 20, (y - 90) / 12)
    const pupilRadius = Math.hypot((x - 190) / 20, (y - 90) / 12)
    const edge = (radius: number) => 0.5 + 0.5 * Math.tanh((radius - 1) / 0.15)
    const glintX = reflection === "outside" ? 214 : 194
    const glintRadius = Math.hypot(x - glintX, y - 95)
    if (
      ((reflection === "inside" || reflection === "outside") &&
        glintRadius < 2) ||
      (reflection === "broad" &&
        Math.abs(x - glintX) < 12 &&
        Math.abs(y - 95) < 12) ||
      (reflection === "ring" && Math.abs(glintRadius - 8) < 0.6)
    ) {
      return 230
    }
    const noise =
      1.7 * Math.sin(x * 1.3 + y * 0.8) + 1.5 * Math.cos(x * 0.7 - y * 1.1)
    return Math.round(
      125 +
        Math.min(
          8 * edge(oldRadius),
          pupilVisible ? 12 * edge(pupilRadius) - 4 : 8
        ) +
        noise
    )
  })
}
function detectReflectionRecovery(gray: Uint8Array) {
  const previous: Ellipse = {
    center: [95, 90],
    major: 20,
    minor: 12,
    angle: 0,
    confidence: 0.95,
  }
  return detectSpatialPupil(cv, gray, 320, 180, 0, {
    previous,
    previousAgeMs: 200,
    previousShapeAgeMs: 200,
    trackingAnchor: { ...previous, center: [190, 90] },
    trackingAnchorConfirmed: true,
    pupilIntensity: 125,
    lowLightTracking: true,
    includePreviewMasks: false,
  }).ellipse
}
test.each(["inside", "outside"] as const)(
  "a compact reflection %s the pupil supports its measured rim over a faint old-position lookalike",
  (reflection) => {
    const ellipse = detectReflectionRecovery(
      reflectionRecoveryFrame(reflection)
    )
    expect(ellipse).not.toBeNull()
    expect(
      Math.hypot(ellipse!.center[0] - 190, ellipse!.center[1] - 90)
    ).toBeLessThan(2)
    expect(Math.abs(ellipse!.major - 20)).toBeLessThan(2)
    expect(Math.abs(ellipse!.minor - 12)).toBeLessThan(2)
  }
)
test.each(["none", "broad", "ring"] as const)(
  "a %s reflection cannot by itself redirect an ambiguous faint track",
  (reflection) => {
    const ellipse = detectReflectionRecovery(
      reflectionRecoveryFrame(reflection)
    )
    expect(ellipse).not.toBeNull()
    expect(
      Math.hypot(ellipse!.center[0] - 95, ellipse!.center[1] - 90)
    ).toBeLessThan(2)
  }
)
test("a compact highlight without a pupil rim cannot redirect recovery", () => {
  const ellipse = detectReflectionRecovery(
    reflectionRecoveryFrame("inside", false)
  )
  expect(ellipse).not.toBeNull()
  expect(
    Math.hypot(ellipse!.center[0] - 95, ellipse!.center[1] - 90)
  ).toBeLessThan(2)
})
test("near-eye recovery follows current noisy pupil pixels instead of holding the old center", () => {
  let previous = dimPupilAnchor
  for (let frame = 0; frame < 12; frame++) {
    const center: Point = [118 + frame * 0.8, 88 - frame * 0.25]
    const result = detectSpatialPupil(
      cv,
      noisyDimPupil(center, frame),
      240,
      180,
      0,
      {
        lowLightTracking: true,
        previous,
        previousAgeMs: 33,
        trackingAnchor: dimPupilAnchor,
        trackingAnchorConfirmed: true,
        pupilIntensity: 36,
        includePreviewMasks: false,
      }
    )
    expect(result.ellipse).not.toBeNull()
    expect(
      Math.hypot(
        result.ellipse!.center[0] - center[0],
        result.ellipse!.center[1] - center[1]
      )
    ).toBeLessThan(2)
    expect(Math.abs(result.ellipse!.major - 26)).toBeLessThan(3)
    expect(Math.abs(result.ellipse!.minor - 15)).toBeLessThan(3)
    previous = result.ellipse!
  }
})
test("near-eye recovery reacquires a faint pupil outside its expired position window", () => {
  const center: Point = [190, 70]
  const data = noisyDimPupil(center)
  const options = {
    previous: null,
    previousAgeMs: 800,
    trackingAnchor: dimPupilAnchor,
    trackingAnchorConfirmed: true,
    pupilIntensity: 36,
    includePreviewMasks: false,
  }
  expect(detectSpatialPupil(cv, data, 240, 180, 0, options).ellipse).toBeNull()
  const result = detectSpatialPupil(cv, data, 240, 180, 0, {
    ...options,
    lowLightTracking: true,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).not.toBe(false)
  expect(
    Math.hypot(result.ellipse!.center[0] - 190, result.ellipse!.center[1] - 70)
  ).toBeLessThan(2)
})
test("faint pupil recovery tolerates camera exposure and auto bias without changing the fit", () => {
  for (const offset of [0, 80, 140]) {
    for (const bias of [-2, 0]) {
      const center: Point = [190, 70]
      const data = noisyDimPupil(center).map((value) => value + offset)
      const result = detectSpatialPupil(cv, data, 240, 180, bias, {
        thresholdMode: "auto",
        lowLightTracking: true,
        previous: null,
        previousAgeMs: 800,
        trackingAnchor: dimPupilAnchor,
        trackingAnchorConfirmed: true,
        pupilIntensity: 36 + offset,
        includePreviewMasks: false,
      })
      expect(result.ellipse).not.toBeNull()
      expect(result.shapeObserved).not.toBe(false)
      expect(
        Math.hypot(
          result.ellipse!.center[0] - 190,
          result.ellipse!.center[1] - 70
        )
      ).toBeLessThan(2)
      expect(Math.abs(result.ellipse!.major - 26)).toBeLessThan(3)
      expect(Math.abs(result.ellipse!.minor - 15)).toBeLessThan(3)
    }
  }
})
test("faint recovery does not jump to a distant lookalike while pupil position is remembered", () => {
  const previous: Ellipse = { ...dimPupilAnchor, center: [60, 90] }
  const result = detectSpatialPupil(cv, noisyDimPupil([190, 70]), 240, 180, 0, {
    lowLightTracking: true,
    previous,
    previousAgeMs: 200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 36,
    includePreviewMasks: false,
  })
  expect(result.ellipse).toBeNull()
})
test("a shifted faint pupil measures its narrower current rim after recentering", () => {
  const data = Uint8Array.from({ length: 240 * 180 }, (_, i) => {
    const x = i % 240
    const y = Math.floor(i / 240)
    const radius = Math.hypot((x - 137) / 26, (y - 90) / 12)
    const edge = 0.5 + 0.5 * Math.tanh((radius - 1) / 0.18)
    const noise =
      1.7 * Math.sin(x * 1.3 + y * 0.8) + 1.5 * Math.cos(x * 0.7 - y * 1.1)
    return Math.round(36 + 8 * edge + noise)
  })
  const anchor: Ellipse = { ...dimPupilAnchor, center: [125, 90] }
  const result = detectSpatialPupil(cv, data, 240, 180, 0, {
    lowLightTracking: true,
    previous: anchor,
    previousAgeMs: 33,
    trackingAnchor: anchor,
    trackingAnchorConfirmed: true,
    pupilIntensity: 36,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).not.toBe(false)
  expect(
    Math.hypot(result.ellipse!.center[0] - 137, result.ellipse!.center[1] - 90)
  ).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.major - 26)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 12)).toBeLessThan(1)
})
test("near-eye low-light recovery rejects noise and eyelash bands after the pupil disappears", () => {
  for (const lash of [false, true]) {
    const data = noisyDimPupil([115, 90], 0, false)
    if (lash) {
      for (let y = 0; y < 180; y++) {
        for (let x = 0; x < 240; x++) {
          if (Math.abs(y - 85 - (x - 115) * 0.15) < 2) {
            data[y * 240 + x] = 30
          }
        }
      }
    }
    const result = detectSpatialPupil(cv, data, 240, 180, 0, {
      lowLightTracking: true,
      previous: dimPupilAnchor,
      previousAgeMs: 33,
      trackingAnchor: dimPupilAnchor,
      trackingAnchorConfirmed: true,
      pupilIntensity: 36,
      includePreviewMasks: false,
    })
    expect(result.ellipse).toBeNull()
  }
})
test("a faint pupil can brighten across the image while retaining its measured rim", () => {
  const data = Uint8Array.from({ length: 240 * 180 }, (_, i) => {
    const x = i % 240
    const y = Math.floor(i / 240)
    const radius = Math.hypot((x - 190) / 26, (y - 70) / 12)
    const edge = 0.5 + 0.5 * Math.tanh((radius - 1) / 0.15)
    return Math.round(
      42 +
        11 * edge +
        1.7 * Math.sin(x * 1.3 + y * 0.8) +
        1.5 * Math.cos(x * 0.7 - y * 1.1)
    )
  })
  const result = detectSpatialPupil(cv, data, 240, 180, 0, {
    lowLightTracking: true,
    previous: null,
    previousAgeMs: 800,
    trackingAnchor: dimPupilAnchor,
    trackingAnchorConfirmed: true,
    pupilIntensity: 36,
    pupilIntensityLow: 35,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 190, result.ellipse!.center[1] - 70)
  ).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 26)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 12)).toBeLessThan(2)
})
test("dim recovery rejects a brighter iris patch even when it has a faint elliptical rim", () => {
  const data = noisyDimPupil([190, 70]).map((value) => value + 8)
  const result = detectSpatialPupil(cv, data, 240, 180, 0, {
    lowLightTracking: true,
    previous: null,
    previousAgeMs: 800,
    trackingAnchor: dimPupilAnchor,
    trackingAnchorConfirmed: true,
    pupilIntensity: 36,
    pupilIntensityLow: 35,
    includePreviewMasks: false,
  })
  expect(result.ellipse).toBeNull()
})
test("local contrast correction recovers a faint rim beside glare", () => {
  const width = 290
  const height = 156
  const center: Point = [163, 98]
  const intensity = 122.1
  const major = 21.5
  const minor = 9.65
  const angle = 0.04
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const previous: Ellipse = {
    center: [center[0] - 6.3, center[1] - 3.3],
    major: major * 1.02,
    minor: minor * 1.02,
    angle: angle + 0.08,
    confidence: 0.96,
  }
  const gray = Uint8Array.from({ length: width * height }, (_, i) => {
    const x = (i % width) - center[0]
    const y = Math.floor(i / width) - center[1]
    const radius = Math.hypot(
      (x * cos + y * sin) / major,
      (-x * sin + y * cos) / minor
    )
    const rim = Math.max(0, Math.min(1, 0.5 + (radius - 1) / 1.19))
    const glare = 66 * Math.exp(-((x - 8.6) ** 2 + (y - 12.3) ** 2) / 24)
    const shade = 22.2 * (1 - Math.exp(-(((y - 4) / 30) ** 2)))
    return Math.round(
      intensity + 18.2 * rim + Math.max(-8, y * 0.325) + glare + shade
    )
  })
  const fit = detectSpatialPupil(cv, gray, width, height, -2, {
    frameShortSide: 360,
    trackingAnchor: previous,
    previous,
    trackingAnchorConfirmed: true,
    previousAgeMs: 34,
    previousShapeAgeMs: 34,
    pupilIntensity: intensity,
    includePreviewMasks: false,
  })
  expect(fit.ellipse).not.toBeNull()
  const ellipse = fit.ellipse!
  expect(
    Math.hypot(ellipse.center[0] - center[0], ellipse.center[1] - center[1])
  ).toBeLessThan(3)
  expect(Math.abs(ellipse.major - major)).toBeLessThan(2)
})
test.each([360, 174])(
  "recovers a dim red-channel pupil in a %d px high region",
  (height) => {
    const width = 640
    const cropped = height < 360
    const center: Point = [147, cropped ? 30 : 296]
    const gray = new Uint8Array(width * height)
    const red = new Uint8Array(gray.length)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = x - center[0]
        const dy = (y - center[1]) * (cropped ? -1 : 1)
        const u = dx * 0.97 + dy * 0.24
        const v = -dx * 0.24 + dy * 0.97
        const radius = Math.hypot(u / 27, v / 8)
        const pupil = Math.max(0, Math.min(1, (1.27 - radius) / 0.55))
        const shadow = 19 * Math.exp(-(((dy - 0.23 * dx + 8) / 32) ** 2))
        const index = y * width + x
        gray[index] = x > 510 ? 0 : Math.round(34 - shadow - 9 * pupil)
        red[index] = x > 510 ? 0 : Math.round(70 - shadow - 34 * pupil)
      }
    }
    const result = detectSpatialPupil(cv, gray, width, height, 0, {
      frameShortSide: 360,
      sampleRed: (x, y) => red[y * width + x],
      trackingAnchor: {
        center: [120, cropped ? 63 : 263],
        major: 29,
        minor: 18,
        angle: cropped ? -0.9 : 0.9,
        confidence: 0.95,
      },
      trackingAnchorConfirmed: true,
      previousAgeMs: 800,
      pupilIntensity: 10,
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    const ellipse = result.ellipse!
    expect(
      Math.hypot(ellipse.center[0] - center[0], ellipse.center[1] - center[1])
    ).toBeLessThan(4)
    expect(Math.abs(ellipse.major - 27)).toBeLessThan(5)
    expect(Math.abs(ellipse.minor - 8)).toBeLessThan(3)
  }
)
test("uniform frames and clipped blobs return no pupil", () => {
  for (const value of [0, 20, 170, 255])
    expect(
      detectSpatialPupil(cv, new Uint8Array(320 * 240).fill(value), 320, 240, 0)
        .ellipse
    ).toBeNull()
  const data = new Uint8Array(320 * 240).fill(180)
  for (let y = 0; y < 80; y++)
    for (let x = 0; x < 80; x++) data[y * 320 + x] = 10
  expect(detectSpatialPupil(cv, data, 320, 240, 0).ellipse).toBeNull()
})
test("lost acquisition remains bounded to four threshold passes and one edge pass", () => {
  let contourCalls = 0,
    edgeCalls = 0
  const instrumented = new Proxy(cv, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (property === "findContours" || property === "Canny")
        return (...args: unknown[]) => {
          if (property === "findContours") contourCalls++
          else edgeCalls++
          return value.apply(target, args)
        }
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  const result = detectSpatialPupil(
    instrumented,
    new Uint8Array(320 * 240).fill(170),
    320,
    240,
    0,
    {
      includePreviewMasks: false,
    }
  )
  expect(result.ellipse).toBeNull()
  expect(
    result.previews.filter((preview) => preview.method === "global")
  ).toHaveLength(4)
  expect(contourCalls).toBeLessThanOrEqual(5)
  expect(edgeCalls).toBeLessThanOrEqual(1)
  expect(result.previews.every((preview) => !preview.mask)).toBe(true)
})
test("inward contour test is invariant to translation and scaling", () => {
  const points: Point[] = Array.from({ length: 100 }, (_, i) => [
    30 * Math.cos((i * 2 * Math.PI) / 100),
    20 * Math.sin((i * 2 * Math.PI) / 100),
  ])
  const a = refineContour(points),
    b = refineContour(points.map(([x, y]) => [10 * x + 500, 10 * y + 1000]))
  expect(a.length).toBe(points.length)
  expect(b.length).toBe(a.length)
  expect(
    refineContour([
      [0, 0],
      [0, 0],
      [0, 0],
    ])
  ).toEqual([])
})

function movingEye(cx: number, cy: number, pupilValue = 45, lash = true) {
  const data = new Uint8Array(320 * 240).fill(185)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if (lash && x > 12 && x < 305 && y > 8 && y < 24) data[y * 320 + x] = 5
      if ((x - cx) ** 2 / 17 ** 2 + (y - cy) ** 2 / 11 ** 2 <= 1)
        data[y * 320 + x] = pupilValue
    }
  return data
}
test("a darker eyelash does not limit pupil detection to one corner of the ROI", () => {
  for (const [x, y] of [
    [45, 65],
    [160, 65],
    [275, 65],
    [45, 185],
    [160, 185],
    [275, 185],
  ]) {
    const result = detectSpatialPupil(cv, movingEye(x, y), 320, 240, 0)
    expect(result.ellipse).not.toBeNull()
    expect(
      Math.hypot(result.ellipse!.center[0] - x, result.ellipse!.center[1] - y)
    ).toBeLessThan(2)
  }
})
test("candidate selection stays with the pupil when a larger dark reflection distractor exists", () => {
  const data = movingEye(225, 160, 45, false)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if ((x - 65) ** 2 / 33 ** 2 + (y - 65) ** 2 / 23 ** 2 <= 1)
        data[y * 320 + x] = 5
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous: {
      center: [222, 160],
      major: 17,
      minor: 11,
      angle: 0,
      confidence: 0.95,
    },
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 225, result.ellipse!.center[1] - 160)
  ).toBeLessThan(2)
})
test("manual threshold is the displayed absolute grayscale cutoff", () => {
  const data = movingEye(160, 120, 65, false)
  const low = detectSpatialPupil(cv, data, 320, 240, 40, {
    thresholdMode: "manual",
  })
  expect(low.ellipse).toBeNull()
  const high = detectSpatialPupil(cv, data, 320, 240, 90, {
    thresholdMode: "manual",
  })
  expect(high.ellipse).not.toBeNull()
  expect(high.previews).toHaveLength(1)
  expect(high.previews[0].threshold).toBe(90)
  expect(high.ellipse!.major).toBeCloseTo(17, 0)
})

test("automatic thresholds select the pupil rather than the enclosing iris", () => {
  const data = new Uint8Array(320 * 240).fill(200)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      const q = (x - 160) ** 2 / 44 ** 2 + (y - 120) ** 2 / 35 ** 2
      if (q <= 1) data[y * 320 + x] = 100
      if ((x - 160) ** 2 / 20 ** 2 + (y - 120) ** 2 / 16 ** 2 <= 1)
        data[y * 320 + x] = 20
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(Math.abs(result.ellipse!.major - 20)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.minor - 16)).toBeLessThan(1)
})

test("an edge-connected glint does not pull the ellipse away from the pupil rim", () => {
  const data = new Uint8Array(320 * 240).fill(180)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 50 ** 2 + (y - 120) ** 2 / 45 ** 2 <= 1)
        data[y * 320 + x] = 80
      if (
        (x - 152) ** 2 + (y - 161) ** 2 < 14 ** 2 ||
        (x - 172) ** 2 + (y - 161) ** 2 < 12 ** 2
      )
        data[y * 320 + x] = 245
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 110, {
    thresholdMode: "manual",
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 160, result.ellipse!.center[1] - 120)
  ).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 50)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 45)).toBeLessThan(2)
  expect(result.ellipse!.confidence).toBeGreaterThanOrEqual(0.82)
})

test("a crescent with most of the pupil missing cannot become a confident eye", () => {
  const data = new Uint8Array(320 * 240).fill(180)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 50 ** 2 + (y - 120) ** 2 / 45 ** 2 <= 1)
        data[y * 320 + x] = 80
      if ((x - 180) ** 2 + (y - 120) ** 2 < 48 ** 2) data[y * 320 + x] = 245
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 110, {
    thresholdMode: "manual",
  })
  expect(result.ellipse?.confidence ?? 0).toBeLessThan(0.82)
})

test("auto preview keeps its previous threshold when candidates are equivalent or lost", () => {
  const options = { previousSelected: 2 }
  const found = detectSpatialPupil(cv, frame(), 320, 240, 0, options)
  expect(found.ellipse).not.toBeNull()
  expect(found.selected).toBe(2)
  const lost = detectSpatialPupil(
    cv,
    new Uint8Array(320 * 240).fill(180),
    320,
    240,
    0,
    options
  )
  expect(lost.ellipse).toBeNull()
  expect(lost.selected).toBe(2)
})

function shadedPupil(
  width: number,
  height: number,
  center: Point,
  major: number,
  minor: number,
  background: (x: number, y: number) => number = () => 185,
  contrast = 130
) {
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside =
        ((x - center[0]) / major) ** 2 + ((y - center[1]) / minor) ** 2 <= 1
      data[y * width + x] = Math.max(
        0,
        Math.round(background(x, y) - (inside ? contrast : 0))
      )
    }
  return data
}

test("auto fits the whole pupil across an illumination gradient in one frame", () => {
  const data = shadedPupil(
    320,
    240,
    [180, 120],
    50,
    30,
    (x) => 40 + 0.65 * x,
    35
  )
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 180, result.ellipse!.center[1] - 120)
  ).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 50)).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.minor - 30)).toBeLessThan(3)
})

test("a wide pupil that fits a shallow ROI is not rejected by its major axis", () => {
  const result = detectSpatialPupil(
    cv,
    shadedPupil(240, 100, [120, 50], 70, 30),
    240,
    100,
    0
  )
  expect(result.ellipse).not.toBeNull()
  expect(Math.abs(result.ellipse!.major - 70)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 30)).toBeLessThan(2)
})

test("lash cleanup preserves a small pupil in a large eye ROI", () => {
  const result = detectSpatialPupil(
    cv,
    shadedPupil(960, 720, [480, 360], 6, 4),
    960,
    720,
    0
  )
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 480, result.ellipse!.center[1] - 360)
  ).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.major - 6)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.minor - 4)).toBeLessThan(1)
})

test("visible pupil arcs survive connection to a dark eyelid at the ROI border", () => {
  const data = shadedPupil(320, 240, [160, 85], 27, 21)
  for (let y = 20; y <= 74; y++) data.fill(35, y * 320, (y + 1) * 320)
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 160, result.ellipse!.center[1] - 85)
  ).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.major - 27)).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.minor - 21)).toBeLessThan(3)
})

test("a stronger pupil can win after movement while a weak oval remains nearby", () => {
  const data = shadedPupil(320, 240, [245, 140], 19, 13)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if (((x - 100) / 19) ** 2 + ((y - 120) / 13) ** 2 <= 1)
        data[y * 320 + x] = 172
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous: {
      center: [100, 120],
      major: 19,
      minor: 13,
      angle: 0,
      confidence: 0.95,
    },
    previousSelected: 2,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 245, result.ellipse!.center[1] - 140)
  ).toBeLessThan(2)
})

test("a weak observed pupil remains tracked when no stronger candidate exists", () => {
  const data = shadedPupil(320, 240, [100, 120], 19, 13, () => 185, 13)
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous: {
      center: [100, 120],
      major: 19,
      minor: 13,
      angle: 0,
      confidence: 0.95,
    },
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 100, result.ellipse!.center[1] - 120)
  ).toBeLessThan(2)
})

test("fresh pupil evidence can replace a much smaller remembered shape", () => {
  const previous = {
    center: [40, 40] as Point,
    major: 6,
    minor: 4,
    angle: 0,
    confidence: 0.95,
  }
  const result = detectSpatialPupil(cv, frame(), 320, 240, 0, {
    previous,
    trackingAnchor: previous,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 158, result.ellipse!.center[1] - 117)
  ).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 36)).toBeLessThan(2)
})

test("a closed eyelid and crossing lash strands do not produce a pupil", () => {
  const data = new Uint8Array(320 * 240).fill(180)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if (
        Math.abs(y - (90 + 0.0008 * (x - 160) ** 2)) < 4 ||
        (y > 60 &&
          y < 135 &&
          (Math.abs(x - 100 - 0.4 * y) < 2 || Math.abs(x - 210 + 0.3 * y) < 2))
      )
        data[y * 320 + x] = 15
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).toBeNull()
})

test("a clipped pupil is reconstructed only when enough visible rim remains", () => {
  const visible = detectSpatialPupil(
    cv,
    shadedPupil(180, 140, [90, 14], 28, 20),
    180,
    140,
    0
  )
  expect(visible.ellipse).not.toBeNull()
  expect(
    Math.hypot(visible.ellipse!.center[0] - 90, visible.ellipse!.center[1] - 14)
  ).toBeLessThan(3)
  const hidden = detectSpatialPupil(
    cv,
    shadedPupil(180, 140, [90, -12], 28, 20),
    180,
    140,
    0
  )
  expect(hidden.ellipse?.confidence ?? 0).toBeLessThan(0.82)
})

test("current pupil evidence wins over a previously selected enclosing iris mask", () => {
  const data = shadedPupil(320, 240, [160, 120], 29, 23, () => 185, 105)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if (((x - 160) / 20) ** 2 + ((y - 120) / 16) ** 2 <= 1)
        data[y * 320 + x] = 65
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous: {
      center: [160, 120],
      major: 20,
      minor: 16,
      angle: 0,
      confidence: 0.95,
    },
    previousSelected: 2,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(Math.abs(result.ellipse!.major - 20)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 16)).toBeLessThan(2)
})

test("lighting gradients without a pupil do not become detections", () => {
  for (const background of [
    (x: number, y: number) => 25 + x * 0.6 + y * 0.1,
    (x: number, y: number) => 210 - x * 0.4 - y * 0.2,
  ]) {
    const data = shadedPupil(320, 240, [160, 120], 30, 20, background, 0)
    expect(detectSpatialPupil(cv, data, 320, 240, 0).ellipse).toBeNull()
  }
})

test("an unconfirmed tracked iris is replaced by its darker nested pupil", () => {
  const data = shadedPupil(320, 240, [160, 120], 78, 65, () => 165, 105)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if (((x - 160) / 35) ** 2 + ((y - 120) / 29) ** 2 <= 1)
        data[y * 320 + x] = 20
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous: {
      center: [160, 120],
      major: 78,
      minor: 65,
      angle: 0,
      confidence: 0.99,
    },
    previousAgeMs: 0,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(Math.abs(result.ellipse!.major - 35)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 29)).toBeLessThan(2)
})

test("a confirmed track still checks a darker pupil inside an iris sized rim", () => {
  const data = shadedPupil(320, 240, [160, 120], 65, 50, () => 165, 75)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if (((x - 160) / 35) ** 2 + ((y - 120) / 29) ** 2 <= 1)
        data[y * 320 + x] = 20
  const previous = {
    center: [160, 120] as Point,
    major: 65,
    minor: 50,
    angle: 0,
    confidence: 0.99,
  }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    trackingAnchor: { ...previous, major: 55, minor: 44 },
    trackingAnchorConfirmed: true,
    previousAgeMs: 40,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(Math.abs(result.ellipse!.major - 35)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 29)).toBeLessThan(2)
})

test("an enlarged enclosing iris is withheld when its dark core cannot support a pupil fit", () => {
  const data = shadedPupil(320, 240, [160, 120], 65, 50, () => 165, 75)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if (((x - 160) / 25) ** 2 + ((y - 120) / 20) ** 2 <= 1)
        data[y * 320 + x] = 20
  const previous = {
    center: [160, 120] as Point,
    major: 55,
    minor: 44,
    angle: 0,
    confidence: 0.99,
  }
  expect(
    detectSpatialPupil(cv, data, 320, 240, 0, {
      previous,
      previousAgeMs: 40,
      trackingAnchor: previous,
      trackingAnchorConfirmed: true,
      includePreviewMasks: false,
    }).ellipse
  ).toBeNull()
})

test("a reflection stripe splitting the dark core preserves the whole pupil fit", () => {
  const data = frame(0)
  for (let y = 112; y <= 120; y++)
    for (let x = 120; x <= 195; x++)
      if (data[y * 320 + x] === 20) data[y * 320 + x] = 245
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 158, result.ellipse!.center[1] - 117)
  ).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 36)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 23)).toBeLessThan(2)
  expect(result.ellipse!.confidence).toBeGreaterThanOrEqual(0.82)
})

function reflectedPupil(
  reflection: (y: number) => boolean,
  background: (x: number, y: number) => number = () => 190
) {
  const data = new Uint8Array(320 * 240)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      let value = background(x, y)
      if (((x - 160) / 72) ** 2 + ((y - 120) / 58) ** 2 <= 1)
        value = 48 + ((x * 17 + y * 29) % 70)
      if (((x - 160) / 32) ** 2 + ((y - 120) / 25) ** 2 <= 1)
        value = reflection(y) ? 245 : 25
      data[y * 320 + x] = value
    }
  return data
}

test("iris texture cannot replace a larger pupil split by reflected light", () => {
  const data = reflectedPupil(
    (y) => y >= 115 && y <= 123,
    (x, y) => 155 + Math.round(x * 0.22 + y * 0.08)
  )
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 160, result.ellipse!.center[1] - 120)
  ).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.major - 32)).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.minor - 25)).toBeLessThan(3)
  expect(result.ellipse!.confidence).toBeGreaterThanOrEqual(0.82)
})

test("multiple reflection bands cannot promote the enclosing iris", () => {
  const data = reflectedPupil(
    (y) => (y >= 107 && y <= 111) || (y >= 126 && y <= 130)
  )
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 160, result.ellipse!.center[1] - 120)
  ).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.major - 32)).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.minor - 25)).toBeLessThan(3)
})

test("a stale local intensity estimate cannot hide a new reflected pupil", () => {
  const data = reflectedPupil((y) => y >= 115 && y <= 123)
  const previous = {
    center: [260, 160] as Point,
    major: 80,
    minor: 60,
    angle: 0,
    confidence: 0.95,
  }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    trackingAnchor: previous,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 160, result.ellipse!.center[1] - 120)
  ).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.major - 32)).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.minor - 25)).toBeLessThan(3)
})

test("a low contrast pupil remains distinct from its much darker enclosing iris", () => {
  const data = new Uint8Array(320 * 240).fill(165)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 80 ** 2 + (y - 120) ** 2 / 65 ** 2 <= 1)
        data[y * 320 + x] = 20
      if ((x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 25 ** 2 <= 1)
        data[y * 320 + x] = 8
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(Math.abs(result.ellipse!.major - 30)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.minor - 25)).toBeLessThan(1)
})

test("a brief lost track cannot acquire a tiny iris feature as the pupil", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 36,
    minor: 23,
    angle: 0.55,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if ((x - 250) ** 2 / 5 ** 2 + (y - 180) ** 2 / 4 ** 2 <= 1)
        data[y * 320 + x] = 20
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous: null,
    previousAgeMs: 900,
    trackingAnchor: previous,
  })
  expect(result.ellipse).toBeNull()
})

test("an iris sized rim at a new location cannot replace a confirmed pupil", () => {
  const previous = {
    center: [65, 70] as Point,
    major: 25,
    minor: 20,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if ((x - 210) ** 2 / 65 ** 2 + (y - 145) ** 2 / 50 ** 2 <= 1)
        data[y * 320 + x] = 20
  expect(
    detectSpatialPupil(cv, data, 320, 240, 0, {
      previous,
      previousAgeMs: 200,
      trackingAnchor: previous,
      trackingAnchorConfirmed: true,
    }).ellipse
  ).toBeNull()
})

test("loss of the local candidate reacquires the dark pupil at its new position", () => {
  const previous = {
    center: [60, 110] as Point,
    major: 25,
    minor: 20,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 240) ** 2 / 60 ** 2 + (y - 130) ** 2 / 50 ** 2 <= 1)
        data[y * 320 + x] = 50
      if ((x - 240) ** 2 / 25 ** 2 + (y - 130) ** 2 / 20 ** 2 <= 1)
        data[y * 320 + x] = 20
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 40,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.ellipse!.center[0]).toBeCloseTo(240, 0)
  expect(result.ellipse!.center[1]).toBeCloseTo(130, 0)
  expect(Math.abs(result.ellipse!.major - 25)).toBeLessThan(2)
  const recovery = result.previews.find(
    (preview) => preview.label === "Reacquire"
  )
  expect(recovery?.threshold).toBe(35)
})

test("an occluded rim cannot retain an unobserved pupil shape indefinitely", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 30,
    minor: 20,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 20 ** 2 <= 1)
        data[y * 320 + x] = 20
      if (y < 121) data[y * 320 + x] = 12
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 40,
    previousShapeAgeMs: 1000,
    trackingAnchor: previous,
  })
  expect(result.ellipse === null || result.shapeObserved !== false).toBe(true)
})

test("a confirmed pupil retains its center during sustained visible-rim occlusion", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 30,
    minor: 20,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 20 ** 2 <= 1)
        data[y * 320 + x] = 20
      if (y < 121) data[y * 320 + x] = 12
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 40,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 30)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.minor - 20)).toBeLessThan(1)
})

test("sustained partial tracking measures size change without fitting the eyelid", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 33,
    minor: 22,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 20 ** 2 <= 1)
        data[y * 320 + x] = 20
      if (y > 119) data[y * 320 + x] = 170
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 40,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 30)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 20)).toBeLessThan(2)
})

test("a stronger diffuse reflection cannot hide the true rim during sustained partial tracking", () => {
  const width = 320,
    height = 240,
    previous = {
      center: [160, 120] as Point,
      major: 40,
      minor: 35,
      angle: 0,
      confidence: 0.99,
    },
    pupilCenter = [163, 118] as Point
  for (const reflected of [false, true]) {
    const data = new Uint8Array(width * height).fill(90)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const radius = Math.sqrt(
          (x - pupilCenter[0]) ** 2 / 40 ** 2 +
            (y - pupilCenter[1]) ** 2 / 35 ** 2
        )
        if (radius <= 1) {
          let value = 20
          // A soft ring reflection has a 60-level halo and peaks at 150,
          // below the glint cutoff. Its 90-level rise exceeds the real rim's 70.
          if (reflected && radius >= 0.5 && radius <= 0.85) {
            value = radius < 0.7 ? 60 : 150
            if (radius >= 0.7 && radius < 0.74)
              value = 60 + (90 * (radius - 0.7)) / 0.04
            if (radius > 0.81) value = 20 + (130 * (0.85 - radius)) / 0.04
          }
          data[y * width + x] = Math.round(value)
        }
        // The lower lid hides half of the current pupil.
        if (y >= pupilCenter[1]) data[y * width + x] = 90
      }
    const result = detectSpatialPupil(cv, data, width, height, 0, {
      previous,
      previousAgeMs: 42,
      previousShapeAgeMs: 1200,
      trackingAnchor: previous,
      trackingAnchorConfirmed: true,
      pupilIntensity: 20,
      refreshShape: false,
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    expect(result.shapeObserved).toBe(false)
    expect(Math.abs(result.ellipse!.center[0] - pupilCenter[0])).toBeLessThan(1)
    expect(Math.abs(result.ellipse!.center[1] - pupilCenter[1])).toBeLessThan(1)
    expect(Math.abs(result.ellipse!.major - 40)).toBeLessThan(1)
    expect(Math.abs(result.ellipse!.minor - 35)).toBeLessThan(1)
  }
})

function pupilWithReflectedCap(reflectionMajor: number, farGlint = false) {
  const width = 320,
    height = 240,
    previous = {
      center: [160, 120] as Point,
      major: 40,
      minor: 35,
      angle: 0,
      confidence: 0.99,
    },
    data = new Uint8Array(width * height).fill(170)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pupil = (x - 160) ** 2 / 40 ** 2 + (y - 120) ** 2 / 35 ** 2,
        reflectionRadius = Math.sqrt(
          (x - 160) ** 2 / reflectionMajor ** 2 + (y - 104) ** 2 / 20 ** 2
        )
      if (pupil <= 1) {
        data[y * width + x] = 20
        // A diffuse band isolates an upper fragment within the actual pupil.
        if (reflectionRadius > 1 && reflectionRadius < 1.25)
          data[y * width + x] = 100
        if (farGlint && reflectionRadius > 1.4 && reflectionRadius < 1.9)
          data[y * width + x] = 255
      }
      if (y >= 126) data[y * width + x] = 170
    }
  return { width, height, previous, data }
}

test("a weak sustained partial still searches for a stronger pupil before refresh is due", () => {
  for (const farGlint of [false, true]) {
    const { width, height, previous, data } = pupilWithReflectedCap(
      farGlint ? 30 : 32,
      farGlint
    )
    const result = detectSpatialPupil(cv, data, width, height, 0, {
      previous,
      previousAgeMs: 42,
      previousShapeAgeMs: 1200,
      trackingAnchor: previous,
      trackingAnchorConfirmed: true,
      pupilIntensity: 20,
      refreshShape: false,
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    expect(result.shapeObserved).toBe(false)
    expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
    expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
    expect(Math.abs(result.ellipse!.major - 40)).toBeLessThan(2)
    expect(Math.abs(result.ellipse!.minor - 35)).toBeLessThan(2)
    if (farGlint) {
      expect(result.ellipse!.confidence).toBeLessThan(0.8)
      expect(result.fullShapeSearched).toBe(true)
    } else {
      expect(result.ellipse!.confidence).toBe(0.8)
      expect(result.fullShapeSearched).toBe(false)
    }
  }
})

test("a bright far reflection cannot establish persistence for an internal pupil fragment", () => {
  const { width, height, previous, data } = pupilWithReflectedCap(30, true)
  const result = detectSpatialPupil(cv, data, width, height, 0, {
    previous,
    previousAgeMs: 42,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 20,
    refreshShape: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 40)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 35)).toBeLessThan(2)
})

test("a diffuse reflected cap cannot skip the darker pupil before reaching the iris", () => {
  const { width, height, previous, data } = pupilWithReflectedCap(32)
  const result = detectSpatialPupil(cv, data, width, height, 0, {
    previous,
    previousAgeMs: 42,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 20,
    refreshShape: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 40)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 35)).toBeLessThan(2)
})

test("a learned darker pupil quantile identifies low-intensity returns outside a reflected cap", () => {
  const { width, height, previous, data } = pupilWithReflectedCap(32)
  const result = detectSpatialPupil(cv, data, width, height, 0, {
    previous,
    previousAgeMs: 42,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    // The learned full pupil included dark regions at 20 and brighter regions
    // at 40. A return to 20 still belongs to that pupil's intensity range.
    pupilIntensity: 40,
    pupilIntensityLow: 20,
    refreshShape: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.major - 40)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.minor - 35)).toBeLessThan(2)
  expect(result.pupilIntensity).toBeUndefined()
  expect(result.pupilIntensityLow).toBeUndefined()
})

test("sustained partial tracking cannot follow an iris arc around a smaller dark pupil", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 30,
    minor: 20,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 20 ** 2 <= 1)
        data[y * 320 + x] = 80
      if ((x - 160) ** 2 + (y - 114) ** 2 <= 7 ** 2) data[y * 320 + x] = 20
      if (y > 119) data[y * 320 + x] = 170
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 40,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    includePreviewMasks: false,
  })
  expect(result.ellipse).toBeNull()
})

test("an enclosing iris cannot borrow a moderately smaller pupil's dark core", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 40,
    minor: 80 / 3,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(170)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      const iris = (x - 160) ** 2 / 40 ** 2 + (y - 120) ** 2 / (80 / 3) ** 2,
        pupil = (x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 20 ** 2
      if (iris <= 1) data[y * 320 + x] = 80
      if (pupil <= 1) data[y * 320 + x] = 20
      if (y < 110) data[y * 320 + x] = 10
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 42,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 20,
    refreshShape: false,
    includePreviewMasks: false,
  })
  // Withholding an uncertain pupil is allowed; reporting the enclosing iris is not.
  if (result.ellipse) {
    expect(Math.abs(result.ellipse.center[0] - 160)).toBeLessThan(2)
    expect(Math.abs(result.ellipse.center[1] - 120)).toBeLessThan(2)
    expect(Math.abs(result.ellipse.major - 30)).toBeLessThan(3)
    expect(Math.abs(result.ellipse.minor - 20)).toBeLessThan(3)
  }
})

function pupilWithDetachedRim(pupilCenter: Point = [80, 60]) {
  const width = 160,
    height = 120,
    previous = {
      center: [80, 60] as Point,
      major: 24,
      minor: 14,
      angle: 0,
      confidence: 0.99,
    },
    data = new Uint8Array(width * height).fill(170)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const oldRim = (x - 80) ** 2 / 24 ** 2 + (y - 60) ** 2 / 14 ** 2,
        pupil =
          (x - pupilCenter[0]) ** 2 / 17 ** 2 +
          (y - pupilCenter[1]) ** 2 / 10 ** 2
      if (pupil <= 1) data[y * width + x] = 110
      // A detached dark crescent supports part of the remembered larger rim.
      else if (y > 64 && oldRim < 1 && oldRim > 0.75) data[y * width + x] = 100
      if (x >= 12 && x <= 25 && y >= 15 && y <= 50) data[y * width + x] = 20
    }
  return { width, height, previous, data }
}

test("a weak sustained partial cannot hide a strong pupil at its new position", () => {
  const { width, height, previous, data } = pupilWithDetachedRim([72, 54])
  const result = detectSpatialPupil(cv, data, width, height, 0, {
    previous,
    previousAgeMs: 42,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 110,
    refreshShape: false,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.fullShapeSearched).toBe(true)
  expect(result.strongEvidence).toBe(true)
  expect(result.shapeObserved).not.toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 72)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.center[1] - 54)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.major - 17)).toBeLessThan(1)
  expect(Math.abs(result.ellipse!.minor - 10)).toBeLessThan(1)
})

test("a periodic refresh promotes a strong full pupil over a favored partial rim", () => {
  const { width, height, previous, data } = pupilWithDetachedRim()
  const options = {
    previous,
    previousAgeMs: 42,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 110,
    includePreviewMasks: false,
  }
  const partial = detectSpatialPupil(cv, data, width, height, 0, {
    ...options,
    refreshShape: false,
  })
  expect(partial.ellipse).not.toBeNull()
  expect(partial.shapeObserved).toBe(false)

  const refreshed = detectSpatialPupil(cv, data, width, height, 0, {
    ...options,
    refreshShape: true,
  })
  expect(refreshed.ellipse).not.toBeNull()
  expect(refreshed.fullShapeSearched).toBe(true)
  expect(refreshed.strongEvidence).toBe(true)
  expect(refreshed.shapeObserved).not.toBe(false)
  expect(Math.abs(refreshed.ellipse!.center[0] - 80)).toBeLessThan(1)
  expect(Math.abs(refreshed.ellipse!.center[1] - 60)).toBeLessThan(1)
  expect(Math.abs(refreshed.ellipse!.major - 17)).toBeLessThan(1)
  expect(Math.abs(refreshed.ellipse!.minor - 10)).toBeLessThan(1)
})

test("full-frame acquisition finds a soft pupil beside black padding and lens shadow", () => {
  const width = 640,
    height = 360,
    data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let value = 150
      if ((x - 320) ** 2 / 22 ** 2 + (y - 220) ** 2 / 14 ** 2 <= 1) value = 126
      if (x < 180) value = 25 + Math.round(x * 0.4)
      if (x >= 534) value = 0
      data[y * width + x] = value
    }
  const source = new cv.Mat(height, width, cv.CV_8UC1),
    blurred = new cv.Mat()
  try {
    source.data.set(data)
    cv.GaussianBlur(source, blurred, new cv.Size(17, 17), 3.5)
    const result = detectSpatialPupil(cv, blurred.data, width, height, 0, {
      thresholdMode: "auto",
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    expect(Math.abs(result.ellipse!.center[0] - 320)).toBeLessThan(2)
    expect(Math.abs(result.ellipse!.center[1] - 220)).toBeLessThan(2)
    expect(Math.abs(result.ellipse!.major - 22)).toBeLessThan(3)
    expect(Math.abs(result.ellipse!.minor - 14)).toBeLessThan(3)
    expect(result.ellipse!.confidence).toBeGreaterThanOrEqual(0.82)
    expect(
      result.previews.filter((preview) => preview.method === "global").length
    ).toBeLessThanOrEqual(4)
  } finally {
    blurred.delete()
    source.delete()
  }
})

test("foreground acquisition cannot accept an iris enclosing a darker pupil", () => {
  const width = 320,
    height = 240,
    data = new Uint8Array(width * height).fill(170)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (x < 100) data[y * width + x] = 25 + Math.round(x * 0.8)
      if (x >= 260) data[y * width + x] = 0
      if ((x - 175) ** 2 / 42 ** 2 + (y - 120) ** 2 / 30 ** 2 <= 1)
        data[y * width + x] = 130
      if ((x - 175) ** 2 / 18 ** 2 + (y - 120) ** 2 / 13 ** 2 <= 1)
        data[y * width + x] = 110
    }
  const result = detectSpatialPupil(cv, data, width, height, 0, {
    thresholdMode: "auto",
    includePreviewMasks: false,
  })
  // A withheld fit is preferable to reporting the enclosing iris as the pupil.
  if (result.ellipse) {
    expect(
      Math.hypot(result.ellipse.center[0] - 175, result.ellipse.center[1] - 120)
    ).toBeLessThan(2)
    expect(Math.abs(result.ellipse.major - 18)).toBeLessThan(3)
    expect(Math.abs(result.ellipse.minor - 13)).toBeLessThan(3)
  }
})

test("a darker external lash cannot imitate pupil darkness through interpolation", () => {
  const width = 160,
    height = 120,
    previous = {
      center: [78, 59] as Point,
      major: 17,
      minor: 10,
      angle: 0,
      confidence: 0.99,
    }
  for (const lash of [false, true]) {
    const data = new Uint8Array(width * height).fill(170)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const pupil = (x - 80) ** 2 / 17 ** 2 + (y - 60) ** 2 / 10 ** 2,
          outerLash = (x - 80) ** 2 / 24 ** 2 + (y - 60) ** 2 / 14 ** 2
        if (pupil <= 1) data[y * width + x] = 110
        // The detached lash is darker than the learned pupil. Interpolating
        // its 100-level pixels with iris 170 must not invent pupil 110 outside.
        else if (lash && y > 64 && outerLash > 0.75 && outerLash < 1)
          data[y * width + x] = 100
      }
    const result = detectSpatialPupil(cv, data, width, height, 0, {
      previous,
      previousAgeMs: 42,
      previousShapeAgeMs: 1200,
      trackingAnchor: previous,
      trackingAnchorConfirmed: true,
      pupilIntensity: 110,
      refreshShape: true,
      includePreviewMasks: false,
    })
    expect(result.ellipse).not.toBeNull()
    expect(result.strongEvidence).toBe(true)
    expect(result.shapeObserved).not.toBe(false)
    expect(Math.abs(result.ellipse!.center[0] - 80)).toBeLessThan(1)
    expect(Math.abs(result.ellipse!.center[1] - 60)).toBeLessThan(1)
    expect(Math.abs(result.ellipse!.major - 17)).toBeLessThan(1)
    expect(Math.abs(result.ellipse!.minor - 10)).toBeLessThan(1)
  }
})

test("sustained partial tracking uses the measured pupil brightness despite a darker lash", () => {
  const previous = {
    center: [160, 120] as Point,
    major: 30,
    minor: 20,
    angle: 0,
    confidence: 0.99,
  }
  const data = new Uint8Array(320 * 240).fill(180)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 30 ** 2 + (y - 120) ** 2 / 20 ** 2 <= 1)
        data[y * 320 + x] = 126
      if (y < 121) data[y * 320 + x] = 180
      if (x >= 25 && x <= 39 && y >= 20 && y <= 80) data[y * 320 + x] = 10
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    previousAgeMs: 40,
    previousShapeAgeMs: 1200,
    trackingAnchor: previous,
    trackingAnchorConfirmed: true,
    pupilIntensity: 126,
    includePreviewMasks: false,
  })
  expect(result.ellipse).not.toBeNull()
  expect(result.shapeObserved).toBe(false)
  expect(Math.abs(result.ellipse!.center[0] - 160)).toBeLessThan(2)
  expect(Math.abs(result.ellipse!.center[1] - 120)).toBeLessThan(2)
})

test("a broad reflection cannot turn a pupil fragment into a displaced ellipse", () => {
  const data = new Uint8Array(320 * 240).fill(165)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 160) ** 2 / 78 ** 2 + (y - 120) ** 2 / 65 ** 2 <= 1)
        data[y * 320 + x] = 60
      if ((x - 160) ** 2 / 35 ** 2 + (y - 120) ** 2 / 29 ** 2 <= 1)
        data[y * 320 + x] = 20
      if (x > 150 && x < 180 && y > 104 && y < 119) data[y * 320 + x] = 230
      if (x > 173 && x < 195 && y > 114 && y < 121) data[y * 320 + x] = 230
    }
  const result = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 160, result.ellipse!.center[1] - 120)
  ).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.major - 35)).toBeLessThan(3)
  expect(Math.abs(result.ellipse!.minor - 29)).toBeLessThan(3)
})

test("anatomical bounds exclude stronger distractors before choosing the pupil", () => {
  const data = movingEye(210, 150, 60, false)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++) {
      if ((x - 120) ** 2 / 35 ** 2 + (y - 120) ** 2 / 24 ** 2 <= 1)
        data[y * 320 + x] = 5
    }
  const unbounded = detectSpatialPupil(cv, data, 320, 240, 0)
  expect(unbounded.ellipse!.center[0]).toBeLessThan(150)
  for (const bounds of [
    { maxRadius: 22 },
    { expectedCenter: [190, 145] as Point, centerRadius: 45 },
  ]) {
    const result = detectSpatialPupil(cv, data, 320, 240, 0, bounds)
    expect(result.ellipse).not.toBeNull()
    expect(
      Math.hypot(
        result.ellipse!.center[0] - 210,
        result.ellipse!.center[1] - 150
      )
    ).toBeLessThan(2)
  }
})

test("anatomical bounds also apply to a recently tracked pupil", () => {
  const data = movingEye(160, 120, 45, false)
  const previous = detectSpatialPupil(cv, data, 320, 240, 0).ellipse!
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    previous,
    maxRadius: 10,
    expectedCenter: [60, 60],
    centerRadius: 25,
  })
  expect(result.ellipse).toBeNull()
})

test("current eye aperture excludes an eyelid shadow without hiding a pupil", () => {
  const data = movingEye(190, 145, 60, false)
  for (let y = 0; y < 240; y++)
    for (let x = 0; x < 320; x++)
      if ((x - 165) ** 2 / 28 ** 2 + (y - 90) ** 2 / 17 ** 2 <= 1)
        data[y * 320 + x] = 5
  const result = detectSpatialPupil(cv, data, 320, 240, 0, {
    centerRegion: [
      [90, 135],
      [150, 113],
      [220, 116],
      [265, 135],
      [220, 175],
      [150, 175],
    ],
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 190, result.ellipse!.center[1] - 145)
  ).toBeLessThan(2)
})

test("a source-resolution distant pupil survives mask cleanup in a small eye crop", () => {
  const width = 84,
    height = 36,
    data = new Uint8Array(width * height).fill(170)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (((x - 42) / 4.5) ** 2 + ((y - 18) / 3.5) ** 2 <= 1)
        data[y * width + x] = 130
  const result = detectSpatialPupil(cv, data, width, height, 0, {
    maxRadius: 13,
    expectedCenter: [42, 18],
    centerRadius: 20,
  })
  expect(result.ellipse).not.toBeNull()
  expect(
    Math.hypot(result.ellipse!.center[0] - 42, result.ellipse!.center[1] - 18)
  ).toBeLessThan(1)
})

// 100 x 100 grayscale crop from 23-06-21.mov at 21.90 s (x=276, y=111).
// Captured before overlay rendering. The pupil is at (70, 49), with glints
// crossing its interior; the dark lid at (39, 22) is not the pupil.
// Deflate keeps this real-image regression small and independent of local videos.
const glareOcclusionPixels = Uint8Array.from(
  inflateSync(
    Buffer.from(
      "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" +
        "gjk/Pp6P/wNCWnBu",
      "base64"
    )
  )
)
const glareOcclusionPrevious: Ellipse = {
  center: [50.289031982421875, 50.09257507324219],
  major: 16.3048095703125,
  minor: 15.045975685119629,
  angle: 0.055235425746842814,
  confidence: 0.8524590163934426,
}
const glareOcclusionOptions = {
  lowLightTracking: true,
  includePreviewMasks: false,
  frameShortSide: 360,
  previous: glareOcclusionPrevious,
  previousAgeMs: 33,
  previousShapeAgeMs: 33,
  pupilIntensity: 55,
  pupilIntensityLow: 52,
  pupilReflectionLimit: 151.65,
  trackingAnchor: {
    ...glareOcclusionPrevious,
    center: [57.55242919921875, 48.67283630371094] as Point,
    major: 17.28441013802407,
    minor: 16.438338163768233,
    angle: 2.9979432091295184,
    confidence: 0.9278688524590164,
  },
  trackingAnchorConfirmed: true,
}
test("a dim pupil split by glints retains its whole shape instead of the upper lid", () => {
  const result = detectSpatialPupil(
    cv,
    glareOcclusionPixels,
    100,
    100,
    0,
    glareOcclusionOptions
  )
  expect(result.ellipse).not.toBeNull()
  const ellipse = result.ellipse!
  expect(
    Math.hypot(ellipse.center[0] - 70, ellipse.center[1] - 49)
  ).toBeLessThan(3)
  expect(Math.abs(ellipse.major - 16.3)).toBeLessThan(1)
  expect(Math.abs(ellipse.minor - 15)).toBeLessThan(1)
  expect(result.shapeObserved).toBe(false)
  expect(result.pupilIntensity).toBeUndefined()
})
test("compact highlights without a visible pupil cannot keep an occluded track alive", () => {
  const blank = Uint8Array.from(glareOcclusionPixels, (value) =>
    value > 180 ? value : 85
  )
  const result = detectSpatialPupil(
    cv,
    blank,
    100,
    100,
    0,
    glareOcclusionOptions
  )
  expect(result.ellipse).toBeNull()
})
test("near-eye glare recovery leaves other tracker clients unchanged", () => {
  const result = detectSpatialPupil(cv, glareOcclusionPixels, 100, 100, 0, {
    ...glareOcclusionOptions,
    lowLightTracking: false,
  })
  expect(result.ellipse).toBeNull()
})
test("a pupil beside a dark lighting gradient is recovered through a compact glint", () => {
  const width = 360
  const height = 480
  const center: Point = [244, 325]
  const major = 21
  const minor = 17
  const withPupil = new Uint8Array(width * height)
  const withoutPupil = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - center[0]
      const dy = y - center[1]
      const radius = Math.hypot(dx / major, dy / minor)
      const pupilDarkness = 30 / (1 + Math.exp((radius - 1) * 10))
      const illumination = 29 + 130 / (1 + Math.exp(-(y + 0.14 * x - 251) / 33))
      const shadow = 28 * Math.exp(-(((dy - 0.19 * dx + 29) / 17) ** 2))
      const glint = 102 * Math.exp(-((dx + 5) ** 2 + (dy + 2) ** 2) / 12)
      const value =
        illumination - shadow + glint + ((17 * x + 29 * y) % 7) * 0.45
      const index = y * width + x
      withPupil[index] = Math.min(255, Math.round(value - pupilDarkness))
      withoutPupil[index] = Math.min(255, Math.round(value))
    }
  }
  const options = {
    lowLightTracking: true,
    includePreviewMasks: false,
    pupilIntensity: 94,
    trackingAnchorConfirmed: true,
    trackingAnchor: {
      center: [287, 272] as Point,
      major: 22,
      minor: 16,
      angle: 0,
      confidence: 0.95,
    },
  }

  const { ellipse, shapeObserved } = detectSpatialPupil(
    cv,
    withPupil,
    width,
    height,
    0,
    options
  )
  expect(ellipse).not.toBeNull()
  expect(shapeObserved).toBe(true)
  expect(
    Math.hypot(ellipse!.center[0] - center[0], ellipse!.center[1] - center[1])
  ).toBeLessThan(2)
  expect(Math.abs(ellipse!.major - major)).toBeLessThan(3)
  expect(Math.abs(ellipse!.minor - minor)).toBeLessThan(3)
  expect(
    detectSpatialPupil(cv, withoutPupil, width, height, 0, options).ellipse
  ).toBeNull()
})

test("local rim recovery fits a glare-split pupil and rejects an oversized shadow", () => {
  const width = 320
  const height = 260
  const center: Point = [210, 168]
  const pupil = new Uint8Array(width * height)
  const shadow = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - center[0]
      const dy = y - center[1]
      const illumination = 28 + 132 / (1 + Math.exp(-(x + 0.3 * y - 166) / 33))
      const background = illumination + ((17 * x + 29 * y) % 7) * 0.45
      const reflection =
        99 * Math.exp(-((dx + 4) ** 2 / 15 + (dy - 5) ** 2 / 20))
      const pupilDepth =
        32 / (1 + Math.exp((Math.hypot(dx / 20, dy / 15) - 1) / 0.34))
      const shadowDepth =
        24 / (1 + Math.exp((Math.hypot(dx / 26, dy / 22) - 1) / 0.12))
      pupil[y * width + x] = Math.min(
        255,
        Math.round(background - pupilDepth + reflection)
      )
      shadow[y * width + x] = Math.round(background - shadowDepth)
    }
  }
  const options = {
    lowLightTracking: true,
    includePreviewMasks: false,
    pupilIntensity: 107,
    trackingAnchorConfirmed: true,
    trackingAnchor: {
      center: [104, 120] as Point,
      major: 18,
      minor: 13,
      angle: 0,
      confidence: 0.95,
    },
  }
  const result = detectSpatialPupil(cv, pupil, width, height, 0, options)
  expect(result.ellipse).not.toBeNull()
  const ellipse = result.ellipse!
  expect(
    Math.hypot(ellipse.center[0] - center[0], ellipse.center[1] - center[1])
  ).toBeLessThan(4)
  expect(Math.abs(ellipse.major - 20)).toBeLessThan(3)
  expect(Math.abs(ellipse.minor - 15)).toBeLessThan(3)
  expect(
    detectSpatialPupil(cv, shadow, width, height, 0, options).ellipse
  ).toBeNull()
})
