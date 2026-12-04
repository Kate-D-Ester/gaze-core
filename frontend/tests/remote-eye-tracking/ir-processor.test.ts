import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { IrBinocularPupilRefiner } from "../../apps/web/src/features/remote-eye-tracking/ir-eye-tracker"
import { createIrProcessor } from "../../apps/web/src/features/remote-eye-tracking/ir-processor"
import { face } from "./face-fixture"
import type { RemoteSettings } from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"

// Bun has no worker canvas. This adapter supplies real cropped pixel data to the real OpenCV processor.
type Pixels = ImageBitmap & { pixels: Uint8ClampedArray }
const nativeCanvas = globalThis.OffscreenCanvas
class PixelCanvas {
  width: number
  height: number
  private image: Uint8ClampedArray = new Uint8ClampedArray()
  constructor(width: number, height: number) {
    this.width = width
    this.height = height
  }
  getContext() {
    return {
      drawImage: (
        source: Pixels,
        sx: number,
        sy: number,
        sw: number,
        sh: number,
        _dx: number,
        _dy: number,
        dw: number,
        dh: number
      ) => {
        this.image = new Uint8ClampedArray(this.width * this.height * 4)
        for (let y = 0; y < dh; y++)
          for (let x = 0; x < dw; x++) {
            const sourceX = Math.min(
              source.width - 1,
              Math.floor(sx + (x * sw) / dw)
            )
            const sourceY = Math.min(
              source.height - 1,
              Math.floor(sy + (y * sh) / dh)
            )
            const sourceIndex = (sourceY * source.width + sourceX) * 4
            this.image.set(
              source.pixels.subarray(sourceIndex, sourceIndex + 4),
              (y * this.width + x) * 4
            )
          }
      },
      getImageData: () => ({ data: this.image }),
    }
  }
}
beforeAll(() => {
  globalThis.OffscreenCanvas = PixelCanvas as unknown as typeof OffscreenCanvas
})
afterAll(() => {
  globalThis.OffscreenCanvas = nativeCanvas
})
function bitmap(glint = true): ImageBitmap {
  const width = 640,
    height = 480,
    pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let value = 175
      if ((x - 390) ** 2 / 30 ** 2 + (y - 280) ** 2 / 23 ** 2 <= 1) value = 25
      if (glint && (x - 384) ** 2 + (y - 274) ** 2 <= 3 ** 2) value = 252
      const index = (y * width + x) * 4
      pixels[index] = pixels[index + 1] = pixels[index + 2] = value
      pixels[index + 3] = 255
    }
  return { width, height, pixels } as Pixels
}
const settings: RemoteSettings = {
  roi: { x: 0.45, y: 0.4, width: 0.4, height: 0.4 },
  threshold: 0,
}

test("IR processing converts normalized ROI measurements to original frame coordinates", async () => {
  const processor = await createIrProcessor({ faceLocator: null })
  try {
    const observation = await processor.process(bitmap(), 100, settings)
    expect(observation.feature).not.toBeNull()
    expect(observation.quality).toBeGreaterThan(0.8)
    expect(observation.eyes).toHaveLength(1)
    expect(observation.eyes[0].center[0]).toBeCloseTo(390, 0)
    expect(observation.eyes[0].center[1]).toBeCloseTo(280, 0)
    expect(observation.faceBox).toEqual({
      x: 288,
      y: 192,
      width: 256,
      height: 192,
    })
    expect(observation.pose!.x).toBeCloseTo(0.6, 3)
    expect(observation.pose!.y).toBeCloseTo(274 / 480, 3)
    expect(observation.pose!.yaw).toBeNull()
    expect(observation.width).toBe(640)
    expect(observation.height).toBe(480)
    expect(observation.timestamp).toBe(100)
    expect(observation.vectors).toBeUndefined()
  } finally {
    processor.dispose()
  }
})

test("an IR frame without its current reflection clears calibrated input immediately", async () => {
  const processor = await createIrProcessor({ faceLocator: null })
  try {
    expect(
      (await processor.process(bitmap(), 100, settings)).feature
    ).not.toBeNull()
    const lost = await processor.process(bitmap(false), 140, settings)
    expect(lost.feature).toBeNull()
    expect(lost.pose).toBeNull()
    expect(lost.basePoint).toBeNull()
    expect(lost.quality).toBe(0)
    expect(lost.vectors).toBeUndefined()
  } finally {
    processor.dispose()
  }
})

test("invalid ROI and disposed processors return no feature", async () => {
  const processor = await createIrProcessor({ faceLocator: null })
  const invalid = await processor.process(bitmap(), 100, {
    ...settings,
    roi: { ...settings.roi, width: 0 },
  })
  expect(invalid.feature).toBeNull()
  expect(invalid.quality).toBe(0)
  processor.dispose()
  expect((await processor.process(bitmap(), 140, settings)).feature).toBeNull()
})

function fullFaceFrame(
  pupils = true,
  bright = false,
  reflection = false
): ImageBitmap {
  const width = 1920,
    height = 1440,
    pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let value = bright ? 70 : 175
      for (const cx of [749, 1171]) {
        if (pupils && (x - cx) ** 2 / 11 ** 2 + (y - 605) ** 2 / 9 ** 2 <= 1)
          value = bright ? 235 : 25
        if (pupils && reflection && (x - cx + 3) ** 2 + (y - 602) ** 2 <= 4)
          value = 252
      }
      const index = (y * width + x) * 4
      pixels[index] = pixels[index + 1] = pixels[index + 2] = value
      pixels[index + 3] = 255
    }
  return { width, height, pixels } as Pixels
}
const automaticSettings: RemoteSettings = {
  roi: { x: 0, y: 0, width: 1, height: 1 },
  threshold: 0,
}
test("a verified IR pupil correction reaches every gaze representation and retains raw evidence", async () => {
  const refine = spyOn(
    IrBinocularPupilRefiner.prototype,
    "refine"
  ).mockImplementation((eyes) => [
    eyes[0] ? [eyes[0].center[0] + 3, eyes[0].center[1] + 2] : null,
    eyes[1]?.center ?? null,
  ])
  const detectedFace = face()
  detectedFace.facialTransformationMatrixes[0]!.data[14] = -45
  const processor = await createIrProcessor({
    faceLocator: locator(detectedFace),
  })
  try {
    const result = await processor.process(fullFaceFrame(), 100, {
      ...automaticSettings,
      irRollCompensation: true,
    })
    const corrected = result.eyes[0].center
    expect(corrected[0]).toBeCloseTo(752, 0)
    expect(corrected[1]).toBeCloseTo(607, 0)
    expect(result.vectors?.rightEye?.center).toEqual(corrected)
    expect(result.binocularGeometry?.pupils[0]?.center).toEqual(corrected)
    expect(result.cameraOcularOffsets?.slice(0, 2)).toEqual(
      result.vectors?.rightEye?.camera
    )
    expect(result.feature?.slice(4, 6)).toEqual(
      result.vectors?.rightEye?.camera
    )
    expect(result.irPupilRefinement?.rawCenters[0]?.[0]).toBeCloseTo(749, 0)
    expect(result.irPupilRefinement?.corrected).toEqual([true, false])
    expect(result.reason).toBeNull()
    const manual = await processor.process(fullFaceFrame(), 200, {
      ...automaticSettings,
      threshold: 80,
    })
    expect(manual.eyes[0].center[0]).toBeCloseTo(749, 0)
    expect(manual.irPupilRefinement?.corrected).toEqual([false, false])
    expect(refine).toHaveBeenCalledTimes(1)
    refine.mockImplementation((eyes) => [[0, 0], eyes[1]?.center ?? null])
    const outside = await processor.process(
      fullFaceFrame(),
      300,
      automaticSettings
    )
    expect(outside.eyes[0].center[0]).toBeCloseTo(749, 0)
    expect(outside.irPupilRefinement?.corrected).toEqual([false, false])
  } finally {
    processor.dispose()
    refine.mockRestore()
  }
})
function locator(result = face()) {
  return {
    detect: (_frame: ImageBitmap, _timestamp: number) => result,
    dispose: () => {},
  }
}
test("an unavailable optional IR refinement crop preserves fresh native measurements", async () => {
  const originalContext = PixelCanvas.prototype.getContext
  const canvasContext = spyOn(
    PixelCanvas.prototype,
    "getContext"
  ).mockImplementation(function (this: PixelCanvas) {
    const context = originalContext.call(this)
    const drawImage = context.drawImage
    let reads = 0
    context.drawImage = (...args) => {
      if (++reads > 2) {
        throw new Error("Optional expanded crop unavailable")
      }
      drawImage(...args)
    }
    return context
  })
  const refine = spyOn(
    IrBinocularPupilRefiner.prototype,
    "refine"
  ).mockImplementation((eyes, _timestamp, getPatch) => {
    expect(getPatch(0, 8)).toBeNull()
    return [eyes[0]?.center ?? null, eyes[1]?.center ?? null]
  })
  const processor = await createIrProcessor({ faceLocator: locator() })
  try {
    const result = await processor.process(
      fullFaceFrame(),
      100,
      automaticSettings
    )
    expect(result.reason).toBeNull()
    expect(result.feature).not.toBeNull()
    expect(result.eyes[0].center[0]).toBeCloseTo(749, 0)
  } finally {
    processor.dispose()
    refine.mockRestore()
    canvasContext.mockRestore()
  }
})
test("automatic full-face IR finds real small pupils without glints at source resolution", async () => {
  const processor = await createIrProcessor({ faceLocator: locator() })
  try {
    const result = await processor.process(
      fullFaceFrame(),
      100,
      automaticSettings
    )
    expect(result.feature).not.toBeNull()
    expect(result.eyes).toHaveLength(2)
    expect(result.eyes[0].center[0]).toBeCloseTo(749, 0)
    expect(result.eyes[1].center[0]).toBeCloseTo(1171, 0)
    expect(result.eyes[0].reticleRadius).toBeGreaterThan(result.eyes[0].radius)
    expect(result.eyes[1].reticleRadius).toBeGreaterThan(result.eyes[1].radius)
    expect(result.pose?.kind).toBe("face")
    expect(result.quality).toBeGreaterThan(0.45)
    expect(result.glints).toEqual([])
    expect(result.eyeRegions).toHaveLength(2)
    expect(result.vectors?.rightEye?.source).toBe("ir-pupil")
    expect(result.vectors?.leftEye?.source).toBe("ir-pupil")
    expect(result.vectors?.rightEye?.center[0]).toBeCloseTo(749, 0)
    expect(result.vectors?.leftEye?.center[0]).toBeCloseTo(1171, 0)
    expect(result.vectors?.face?.direction[2]).toBeCloseTo(1, 5)
  } finally {
    processor.dispose()
  }
})

test("spherical calibration receives named fresh pupils and a native rigid head frame", async () => {
  const detectedFace = face()
  detectedFace.facialTransformationMatrixes[0]!.data[14] = -45
  const processor = await createIrProcessor({
    faceLocator: locator(detectedFace),
  })
  try {
    const first = await processor.process(
      fullFaceFrame(),
      100,
      automaticSettings
    )
    expect(first.binocularGeometry?.version).toBe("ir-rigid-head-v2")
    expect(first.binocularGeometry?.pupils[0]?.center[0]).toBeCloseTo(749, 0)
    expect(first.binocularGeometry?.pupils[1]?.center[0]).toBeCloseTo(1171, 0)
    const missing = fullFaceFrame()
    const pixels = (missing as Pixels).pixels
    for (let y = 570; y < 640; y++)
      for (let x = 1135; x < 1205; x++) {
        const i = (y * missing.width + x) * 4
        pixels[i] = pixels[i + 1] = pixels[i + 2] = 175
      }
    const partial = await processor.process(missing, 200, automaticSettings)
    expect(partial.binocularGeometry?.pupils[0]).not.toBeNull()
    expect(partial.binocularGeometry?.pupils[1]).toBeNull()
    expect(partial.eyes).toHaveLength(1)
    const blank = await processor.process(
      fullFaceFrame(false),
      300,
      automaticSettings
    )
    expect(blank.binocularGeometry?.pupils).toEqual([null, null])
  } finally {
    processor.dispose()
  }
})
test("full-face pupil loss cannot fall back to inferred iris centers or old gaze", async () => {
  const processor = await createIrProcessor({ faceLocator: locator() })
  try {
    expect(
      (await processor.process(fullFaceFrame(), 100, automaticSettings)).feature
    ).not.toBeNull()
    const missing = await processor.process(
      fullFaceFrame(false),
      140,
      automaticSettings
    )
    expect(missing.feature).toBeNull()
    expect(missing.basePoint).toBeNull()
    expect(missing.eyes).toHaveLength(0)
    expect(missing.vectors?.leftEye).toBeNull()
    expect(missing.vectors?.rightEye).toBeNull()
  } finally {
    processor.dispose()
  }
})
test("full-face IR accepts bright pupils with automatic thresholding", async () => {
  const processor = await createIrProcessor({ faceLocator: locator() })
  try {
    const result = await processor.process(
      fullFaceFrame(true, true),
      100,
      automaticSettings
    )
    expect(result.feature).not.toBeNull()
    expect(result.eyes[0].center[0]).toBeCloseTo(749, 0)
    expect(result.pose?.kind).toBe("face")
  } finally {
    processor.dispose()
  }
})
test("missing reflections preserve the detected close-up pupil for setup feedback", async () => {
  const processor = await createIrProcessor({ faceLocator: null })
  try {
    const result = await processor.process(bitmap(false), 100, settings)
    expect(result.feature).toBeNull()
    expect(result.eyes).toHaveLength(1)
    expect(result.eyes[0].center[0]).toBeCloseTo(390, 0)
    expect(result.reason).toContain("reflection")
  } finally {
    processor.dispose()
  }
})

test("IR face localization does not require the RGB model's iris estimate", async () => {
  const landmarks = face()
  for (let i = 468; i < 478; i++) landmarks.faceLandmarks[0][i].x = 2
  const processor = await createIrProcessor({ faceLocator: locator(landmarks) })
  try {
    const result = await processor.process(
      fullFaceFrame(),
      100,
      automaticSettings
    )
    expect(result.feature).not.toBeNull()
    expect(result.eyes[0].center[0]).toBeCloseTo(749, 0)
  } finally {
    processor.dispose()
  }
})

test.each(["position", "radius"] as const)(
  "full-face acquisition recovers from a biased RGB iris %s without inventing pupil coordinates",
  async (bias) => {
    const landmarks = face()
    for (const iris of [468, 473]) {
      const center = landmarks.faceLandmarks[0][iris]
      if (bias === "position") {
        for (let index = iris; index < iris + 5; index++) {
          landmarks.faceLandmarks[0][index].x -= 0.018
        }
      } else {
        for (let index = iris + 1; index < iris + 5; index++) {
          const point = landmarks.faceLandmarks[0][index]
          point.x = center.x + (point.x - center.x) * 0.5
          point.y = center.y + (point.y - center.y) * 0.5
        }
      }
    }
    const processor = await createIrProcessor({
      faceLocator: locator(landmarks),
    })
    try {
      expect(
        (
          await processor.process(
            fullFaceFrame(true, false, true),
            100,
            automaticSettings
          )
        ).feature
      ).toBeNull()
      const measured = await processor.process(
        fullFaceFrame(true, false, true),
        200,
        automaticSettings
      )
      expect(measured.feature).not.toBeNull()
      expect(measured.eyes).toHaveLength(2)
      expect(measured.eyes[0].center[0]).toBeCloseTo(749, 0)
      expect(measured.eyes[1].center[0]).toBeCloseTo(1171, 0)
      const lost = await processor.process(
        fullFaceFrame(false),
        300,
        automaticSettings
      )
      expect(lost.feature).toBeNull()
      expect(lost.eyes).toHaveLength(0)
    } finally {
      processor.dispose()
    }
  }
)

test("lost face frames break recovery confirmation without erasing the calibration workflow", async () => {
  const landmarks = face()
  for (const iris of [468, 473]) {
    for (let index = iris; index < iris + 5; index++) {
      landmarks.faceLandmarks[0][index].x -= 0.018
    }
  }
  let visible = true
  const processor = await createIrProcessor({
    faceLocator: {
      detect: () => (visible ? landmarks : { ...landmarks, faceLandmarks: [] }),
      dispose: () => {},
    },
  })
  try {
    expect(
      (
        await processor.process(
          fullFaceFrame(true, false, true),
          100,
          automaticSettings
        )
      ).feature
    ).toBeNull()
    visible = false
    expect(
      (
        await processor.process(
          fullFaceFrame(true, false, true),
          200,
          automaticSettings
        )
      ).feature
    ).toBeNull()
    visible = true
    expect(
      (
        await processor.process(
          fullFaceFrame(true, false, true),
          300,
          automaticSettings
        )
      ).feature
    ).toBeNull()
    expect(
      (
        await processor.process(
          fullFaceFrame(true, false, true),
          400,
          automaticSettings
        )
      ).feature
    ).not.toBeNull()
  } finally {
    processor.dispose()
  }
})

test.each([1122, 1171])(
  "persistent corner texture cannot become binocular calibration input (other center=%s)",
  async (otherCenter) => {
    const frame = fullFaceFrame(false) as Pixels
    for (let y = 590; y < 620; y++) {
      for (let x = 680; x < 1250; x++) {
        for (const cx of [700, otherCenter]) {
          if (((x - cx) / 9) ** 2 + ((y - 605) / 7) ** 2 <= 1) {
            const offset = (y * frame.width + x) * 4
            frame.pixels[offset] =
              frame.pixels[offset + 1] =
              frame.pixels[offset + 2] =
                25
          }
        }
      }
    }
    const processor = await createIrProcessor({ faceLocator: locator() })
    try {
      for (const timestamp of [100, 200, 300, 400]) {
        const result = await processor.process(
          frame,
          timestamp,
          automaticSettings
        )
        expect(result.feature).toBeNull()
        expect(result.basePoint).toBeNull()
        expect(result.quality).toBe(0)
      }
    } finally {
      processor.dispose()
    }
  }
)

function movingEye(
  cx: number,
  cy: number,
  occluded = false,
  bright = false,
  lidIntensity = 12
): ImageBitmap {
  const width = 320,
    height = 240
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let value = ((x - cx) / 30) ** 2 + ((y - cy) / 20) ** 2 <= 1 ? 126 : 170
      if (occluded && y < cy + 1) value = lidIntensity
      if (bright) value = 255 - value
      const index = (y * width + x) * 4
      pixels[index] = pixels[index + 1] = pixels[index + 2] = value
      pixels[index + 3] = 255
    }
  return { width, height, pixels } as Pixels
}

test.each([false, true])(
  "IR keeps measuring an occluded moving pupil without glints (bright=%s)",
  async (bright) => {
    const processor = await createIrProcessor({ faceLocator: null })
    try {
      for (let i = 0; i < 4; i++) {
        const result = await processor.process(
          movingEye(160, 120, false, bright),
          i * 40,
          automaticSettings
        )
        expect(result.eyes).toHaveLength(1)
      }
      for (let i = 4; i < 24; i++) {
        const cx = 160 + Math.round(8 * Math.sin(i / 8))
        const cy = 120 + Math.round(4 * Math.cos(i / 8))
        const result = await processor.process(
          movingEye(cx, cy, true, bright),
          i * 40,
          automaticSettings
        )
        expect(result.eyes).toHaveLength(1)
        expect(Math.abs(result.eyes[0].center[0] - cx)).toBeLessThan(2)
        expect(Math.abs(result.eyes[0].center[1] - cy)).toBeLessThan(2)
        expect(result.eyes[0].radius).toBeGreaterThan(27)
        expect(result.feature).toBeNull()
      }
      const blank = movingEye(160, 120) as Pixels
      blank.pixels.fill(170)
      const lost = await processor.process(blank, 1000, automaticSettings)
      expect(lost.eyes).toHaveLength(0)
      expect(lost.feature).toBeNull()
      const recovered = await processor.process(
        movingEye(164, 121, false, bright),
        1040,
        automaticSettings
      )
      expect(recovered.eyes).toHaveLength(1)
      expect(Math.abs(recovered.eyes[0].center[0] - 164)).toBeLessThan(2)
    } finally {
      processor.dispose()
    }
  }
)

function partialFaceFrame(dx = 0, dy = 0, occluded = false): ImageBitmap {
  const width = 1920,
    height = 1440
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let value = 170
      for (const cx of [749 + dx, 1171 + dx]) {
        if (((x - cx) / 15) ** 2 + ((y - 605 - dy) / 11) ** 2 <= 1) value = 126
        if (occluded && Math.abs(x - cx) < 55 && y > 570 + dy && y < 606 + dy)
          value = 12
      }
      const index = (y * width + x) * 4
      pixels[index] = pixels[index + 1] = pixels[index + 2] = value
      pixels[index + 3] = 255
    }
  return { width, height, pixels } as Pixels
}

test("full-face IR tracks both partially occluded pupils independently without reflections", async () => {
  const processor = await createIrProcessor({ faceLocator: locator() })
  try {
    for (let i = 0; i < 4; i++) {
      const result = await processor.process(
        partialFaceFrame(),
        i * 40,
        automaticSettings
      )
      expect(result.feature).not.toBeNull()
    }
    for (let i = 4; i < 12; i++) {
      const dx = Math.round(4 * Math.sin(i / 4)),
        dy = Math.round(2 * Math.cos(i / 4))
      const result = await processor.process(
        partialFaceFrame(dx, dy, true),
        i * 40,
        automaticSettings
      )
      expect(result.feature).not.toBeNull()
      expect(result.eyes).toHaveLength(2)
      expect(Math.abs(result.eyes[0].center[0] - 749 - dx)).toBeLessThan(2)
      expect(Math.abs(result.eyes[1].center[0] - 1171 - dx)).toBeLessThan(2)
      expect(result.glints).toEqual([])
    }
  } finally {
    processor.dispose()
  }
})

test("a saturated eyelid does not erase the fresh tracked bright-pupil arcs", async () => {
  const processor = await createIrProcessor({ faceLocator: null })
  try {
    for (let i = 0; i < 4; i++)
      await processor.process(
        movingEye(160, 120, false, true),
        i * 40,
        automaticSettings
      )
    const result = await processor.process(
      movingEye(160, 120, true, true, 0),
      160,
      automaticSettings
    )
    expect(result.eyes).toHaveLength(1)
    expect(Math.abs(result.eyes[0].center[0] - 160)).toBeLessThan(2)
    expect(Math.abs(result.eyes[0].center[1] - 120)).toBeLessThan(2)
  } finally {
    processor.dispose()
  }
})

test("IR measures pupils in a partially open eye despite the RGB blink classifier", async () => {
  const result = face()
  for (const index of [158, 160, 385, 387])
    result.faceLandmarks[0][index].y = 0.426
  for (const index of [144, 153, 373, 380])
    result.faceLandmarks[0][index].y = 0.414
  result.faceBlendshapes = [
    { categories: [{ categoryName: "eyeBlinkLeft", score: 0.7 }] },
  ]
  const processor = await createIrProcessor({ faceLocator: locator(result) })
  try {
    const observation = await processor.process(
      fullFaceFrame(),
      100,
      automaticSettings
    )
    expect(observation.feature).not.toBeNull()
    expect(observation.eyes).toHaveLength(2)
    expect(observation.pose?.kind).toBe("face")
  } finally {
    processor.dispose()
  }
})

test("an actually closed IR eye still clears pupil features", async () => {
  const result = face()
  for (const index of [158, 160, 144, 153, 385, 387, 373, 380])
    result.faceLandmarks[0][index].y = 0.42
  const processor = await createIrProcessor({ faceLocator: locator(result) })
  try {
    const observation = await processor.process(
      fullFaceFrame(),
      100,
      automaticSettings
    )
    expect(observation.feature).toBeNull()
    expect(observation.eyes).toHaveLength(0)
  } finally {
    processor.dispose()
  }
})

test("an eye-corner texture patch cannot replace a full-face pupil inside valid iris bounds", async () => {
  const processor = await createIrProcessor({ faceLocator: locator() })
  const frame = fullFaceFrame(false) as Pixels
  for (let y = 590; y < 620; y++)
    for (let x = 685; x < 715; x++)
      if (((x - 700) / 9) ** 2 + ((y - 605) / 7) ** 2 <= 1) {
        const index = (y * frame.width + x) * 4
        frame.pixels[index] =
          frame.pixels[index + 1] =
          frame.pixels[index + 2] =
            126
      }
  try {
    const result = await processor.process(frame, 100, automaticSettings)
    expect(result.eyes).toHaveLength(0)
    expect(result.feature).toBeNull()
  } finally {
    processor.dispose()
  }
})
