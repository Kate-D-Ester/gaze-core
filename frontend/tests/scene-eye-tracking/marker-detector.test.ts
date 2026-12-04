import { beforeAll, expect, test } from "bun:test"
import {
  MarkerDetector,
  markerSvg,
  type MarkerImage,
} from "../../apps/web/src/features/scene-eye-tracking/marker-detector"
import { loadOpenCv } from "../../apps/web/src/features/eye-tracking/opencv"
import type { CV } from "../../apps/web/src/features/eye-tracking/opencv.types"
import type { Point } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import * as markers from "../../apps/web/src/features/scene-eye-tracking/marker-detector"

let cv: CV
beforeAll(async () => {
  cv = (await loadOpenCv()).cv
})
const scene = { id: 1, timestamp: 100, width: 400, height: 300, generation: 1 }

function paintDisplay(
  width: number,
  height: number,
  tones: Record<number, { dark: number; light: number }> = {}
): MarkerImage {
  const image = blank(width, height)
  for (const tag of markers.screenMarkerLayout({ width, height })) {
    const cells = markers.screenMarkerCells(tag.id)
    const grid = cells.length + 2
    for (let y = 0; y < tag.size; y++) {
      for (let x = 0; x < tag.size; x++) {
        const row = Math.floor((y * grid) / tag.size) - 1
        const column = Math.floor((x * grid) / tag.size) - 1
        const offset = ((tag.top + y) * image.width + tag.left + x) * 4
        const tone =
          cells[row]?.[column] === "0"
            ? (tones[tag.id]?.dark ?? 0)
            : (tones[tag.id]?.light ?? 255)
        image.data.fill(tone, offset, offset + 3)
      }
    }
  }
  return image
}

test("four display markers map a matching scene gaze through perspective and reflection", () => {
  const viewport = { width: 640, height: 480 }
  const source = cv.matFromImageData(
    paintDisplay(viewport.width, viewport.height)
  )
  const corners = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    [0, 0, 640, 0, 640, 480, 0, 480]
  )
  const destination = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    [117, 71, 597, 106, 550, 394, 71, 449]
  )
  const transform = cv.getPerspectiveTransform(corners, destination)
  const frame = new cv.Mat()
  const detector = new markers.ScreenSurfaceDetector(cv)
  try {
    cv.warpPerspective(source, frame, transform, new cv.Size(680, 510))
    const observation = { ...scene, width: frame.cols, height: frame.rows }
    const h = transform.data64F
    const project = ([u, v]: Point): Point => {
      const x = u * viewport.width
      const y = v * viewport.height
      const z = h[6] * x + h[7] * y + h[8]
      return [
        (h[0] * x + h[1] * y + h[2]) / z,
        (h[3] * x + h[4] * y + h[5]) / z,
      ]
    }
    for (const mirrored of [false, true]) {
      if (mirrored) cv.flip(frame, frame, 1)
      const surface = detector.detect(
        {
          width: frame.cols,
          height: frame.rows,
          data: new Uint8ClampedArray(frame.data),
        },
        observation
      )
      expect(surface.markers).toHaveLength(4)
      const mapping = markers.fitScreenSurface(surface.markers, viewport)
      expect(mapping).not.toBeNull()
      const [x, y] = project([0.63, 0.37])
      const gaze = {
        timestamp: 110,
        sceneTimestamp: 100,
        sceneId: 1,
        valid: true,
        eyeId: 1,
        eyeTimestamp: 105,
        pixels: null,
        reason: "",
        confidence: 0.9,
        extrapolated: false,
        position: [
          (mirrored ? frame.cols - 1 - x : x) / frame.cols,
          y / frame.rows,
        ] as Point,
      }
      const layout = { ...viewport, since: 50 }
      const dot = markers.matchScreenGaze([surface], layout, [gaze])!.point
      expect(dot[0]).toBeCloseTo(0.63, 2)
      expect(dot[1]).toBeCloseTo(0.37, 2)
      for (const omitted of surface.markers) {
        const visible = surface.markers.filter(({ id }) => id !== omitted.id)
        const surfaceMapping = markers.fitScreenSurface(visible, viewport)
        expect(surfaceMapping).not.toBeNull()
        const projected = markers.matchScreenGaze(
          [{ ...surface, markers: visible }],
          layout,
          [gaze]
        )!.point
        expect(projected[0]).toBeCloseTo(0.63, 2)
        expect(projected[1]).toBeCloseTo(0.37, 2)
      }
      expect(
        markers.fitScreenSurface(surface.markers.slice(2), viewport)
      ).toBeNull()
      const later = {
        ...surface,
        scene: { ...surface.scene, id: 2, timestamp: 130 },
      }
      expect(
        markers.matchScreenGaze([surface, later], layout, [gaze])?.point[0]
      ).toBeCloseTo(0.63, 2)
      expect(
        markers.matchScreenGaze([later], layout, [gaze])?.point[0]
      ).toBeCloseTo(0.63, 2)
      expect(
        markers.matchScreenGaze(
          [{ ...later, scene: { ...later.scene, timestamp: 190 } }],
          layout,
          [gaze]
        )
      ).toBeNull()
      expect(
        markers.matchScreenGaze([surface, later], { ...layout, since: 120 }, [
          gaze,
        ])
      ).toBeNull()
      expect(
        markers.matchScreenGaze([surface, later], layout, [
          gaze,
          { ...gaze, valid: false, position: [1.2, 0.5] },
        ])
      ).toBeNull()
      const gap = { ...gaze, timestamp: 190, valid: false, position: null }
      expect(
        markers.matchScreenGaze([surface, later], layout, [gaze, gap])?.point[0]
      ).toBeCloseTo(0.63, 2)
      expect(
        markers.matchScreenGaze([surface, later], layout, [
          gaze,
          { ...gap, timestamp: 380 },
        ])
      ).toBeNull()
      const skewed = { ...gaze, eyeTimestamp: 205 }
      expect(
        markers.matchScreenGaze([later], layout, [skewed], -75)?.point[0]
      ).toBeCloseTo(0.63, 2)
      const shifted = surface.markers.map((marker, index) =>
        index === 3
          ? {
              ...marker,
              corners: marker.corners.map(([u, v]): Point => [
                u + 0.13,
                v - 0.2,
              ]),
            }
          : marker
      )
      expect(
        markers.matchScreenGaze([{ ...surface, markers: shifted }], layout, [
          gaze,
        ])?.point[0]
      ).toBeCloseTo(0.63, 2)
    }
  } finally {
    detector.dispose()
    for (const mat of [source, corners, destination, transform, frame])
      mat.delete()
  }
})

test("a fixed screen fixation stays in place as the scene moves between eye and card frames", () => {
  const layout = { width: 960, height: 720, since: 20 }
  const surface = (timestamp: number, shift: number) => ({
    scene: { ...scene, timestamp, id: timestamp },
    markers: markers.screenMarkerLayout(layout).map(({ id, corners }) => ({
      id,
      corners: corners.map(([x, y]): Point => [
        x * 0.7 + shift,
        y * 0.7 + shift / 2,
      ]),
    })),
  })
  const first = surface(100, 0.1)
  const second = surface(140, 0.18)
  for (const time of [100, 110, 120, 140]) {
    const shift = 0.1 + (time - 100) * 0.002
    const gaze = {
      eyeTimestamp: time - 10,
      sceneTimestamp: 140,
      sceneId: 140,
      timestamp: 145,
      eyeId: time,
      reason: "",
      extrapolated: false,
      pixels: null,
      valid: true,
      confidence: 1,
      position: [0.6 * 0.7 + shift, 0.4 * 0.7 + shift / 2] as Point,
    }
    const dot = markers.matchScreenGaze([first, second], layout, [gaze], 10)
    expect(dot?.point[0]).toBeCloseTo(0.6, 4)
    expect(dot?.point[1]).toBeCloseTo(0.4, 4)
    expect(
      markers.matchScreenGaze(
        [second],
        layout,
        [{ ...gaze, eyeTimestamp: 50 }],
        10
      )
    ).toBeNull()
  }
})

test("the four corner cards leave most of a widescreen display available", () => {
  const viewport = { width: 1280, height: 720 }
  const cards = markers.screenMarkerLayout(viewport)
  expect(cards).toHaveLength(4)
  const covered = cards.reduce((area, card) => area + card.size ** 2, 0)
  expect(covered / (viewport.width * viewport.height)).toBeLessThan(0.09)
})

test("brightness and whiteout do not supply screen marker evidence", () => {
  const svg = markers.screenMarkerSvg(0)
  expect(svg).toContain('fill="#dedede"')
  const detector = new markers.ScreenSurfaceDetector(cv)
  try {
    expect(
      detector.detect(blank(scene.width, scene.height), scene).markers
    ).toEqual([])
  } finally {
    detector.dispose()
  }
})

test("camera exposure adjusts each card after sustained evidence and waits after an adjustment", () => {
  const detector = new markers.ScreenSurfaceDetector(cv)
  const frame = paintDisplay(scene.width, scene.height, {
    0: { dark: 60, light: 255 },
    1: { dark: 68, light: 137 },
    2: { dark: 35, light: 200 },
    3: { dark: 35, light: 200 },
  })
  const read = (timestamp: number, image = frame) =>
    detector.detect(image, { ...scene, timestamp })
  try {
    expect(read(100).brightness).toEqual([222, 222, 222, 222])
    expect(read(180).brightness).toEqual([222, 222, 222, 222])
    const adjusted = read(350)
    expect(adjusted.markers).toHaveLength(4)
    expect(adjusted.brightness).toEqual([206, 238, 222, 222])
    expect(read(570).brightness).toEqual(adjusted.brightness)

    const balanced = paintDisplay(scene.width, scene.height, {
      0: { dark: 40, light: 219 },
      1: { dark: 65, light: 172 },
      2: { dark: 35, light: 200 },
      3: { dark: 35, light: 200 },
    })
    for (const timestamp of [1100, 1350, 1600]) {
      const result = read(timestamp, balanced)
      expect(result.markers).toHaveLength(4)
      expect(result.brightness).toEqual(adjusted.brightness)
    }
  } finally {
    detector.dispose()
  }
})

test("a washed-out card tries a dimmer level, keeps a recovery, and restores a failed trial", () => {
  const detector = new markers.ScreenSurfaceDetector(cv)
  const tones = {
    0: { dark: 255, light: 255 },
    1: { dark: 255, light: 255 },
    2: { dark: 35, light: 200 },
    3: { dark: 35, light: 200 },
  }
  const clipped = paintDisplay(scene.width, scene.height, tones)
  const read = (timestamp: number, image = clipped) =>
    detector.detect(image, { ...scene, timestamp })
  try {
    expect(read(100).brightness).toEqual([222, 222, 222, 222])
    expect(read(800).brightness).toEqual([222, 222, 222, 222])
    const trial = read(1800)
    expect(trial.markers.map(({ id }) => id).sort()).toEqual([2, 3])
    expect(trial.brightness).toEqual([174, 174, 222, 222])

    const recovered = read(
      2600,
      paintDisplay(scene.width, scene.height, {
        ...tones,
        0: { dark: 45, light: 208 },
      })
    )
    expect(recovered.markers).toHaveLength(3)
    expect(recovered.brightness).toEqual(trial.brightness)
    expect(read(3150).brightness).toEqual([174, 222, 222, 222])
    const lost = read(5000, blank(scene.width, scene.height))
    expect(lost.markers).toEqual([])
    expect(lost.brightness).toEqual([174, 222, 222, 222])
  } finally {
    detector.dispose()
  }
})

test.each([{ barrel: 0.95 }, { barrel: 1.2 }])(
  "wide-angle card geometry locates points for barrel distortion $barrel",
  ({ barrel }) => {
    const layout = { width: 1280, height: 720, since: 0 }
    const observation = { ...scene, width: 832, height: 624 }
    const cameraImage = ([u, v]: Point): Point => {
      const dx = 0.22 + 0.62 * u - 0.5
      const dy = 0.13 + 0.72 * v - 0.5
      const radiusSquared =
        dx ** 2 + ((dy * observation.height) / observation.width) ** 2
      const scale = 2 / (1 + Math.sqrt(1 + 4 * barrel * radiusSquared))
      return [0.5 + dx * scale, 0.5 + dy * scale]
    }
    const surface = {
      scene: observation,
      markers: markers
        .screenMarkerLayout(layout)
        .map(({ id, corners }) => ({ id, corners: corners.map(cameraImage) })),
    }
    const targets: Point[] = [
      [0.78, 0.66],
      [0.23, 0.4],
      [0.52, 0.25],
    ]
    const reading = {
      timestamp: 110,
      eyeId: 1,
      eyeTimestamp: 105,
      sceneId: 1,
      sceneTimestamp: 100,
      confidence: 0.95,
      pixels: null,
      valid: true,
      reason: "",
      extrapolated: false,
    }
    for (const target of targets) {
      const result = markers.matchScreenGaze([surface], layout, [
        { ...reading, position: cameraImage(target) },
      ])?.point
      expect(result).toBeDefined()
      expect(
        Math.hypot(result![0] - target[0], result![1] - target[1])
      ).toBeLessThan(0.008)
    }
  }
)

test.each([
  { condition: "dim light", black: 10, white: 88, gradient: 14, sigma: 1.7 },
  {
    condition: "overexposure",
    black: 148,
    white: 270,
    gradient: 26,
    sigma: 1.7,
  },
  {
    condition: "soft focus with bloom",
    black: 159,
    white: 292,
    gradient: 54,
    sigma: 2.2,
  },
])(
  "a distant, blurred display still maps gaze in $condition",
  ({ black, white, gradient, sigma }) => {
    const viewport = { width: 1280, height: 720 }
    const source = cv.matFromImageData(
      paintDisplay(viewport.width, viewport.height)
    )
    const corners = cv.matFromArray(
      4,
      1,
      cv.CV_32FC2,
      [0, 0, 1280, 0, 1280, 720, 0, 720]
    )
    const destination = cv.matFromArray(
      4,
      1,
      cv.CV_32FC2,
      [92, 68, 281, 74, 264, 175, 70, 185]
    )
    const transform = cv.getPerspectiveTransform(corners, destination)
    const frame = new cv.Mat()
    const detector = new markers.ScreenSurfaceDetector(cv)
    try {
      cv.warpPerspective(source, frame, transform, new cv.Size(360, 260))
      const image = lighting(
        blur(
          {
            width: frame.cols,
            height: frame.rows,
            data: new Uint8ClampedArray(frame.data),
          },
          7,
          sigma
        ),
        black,
        white,
        gradient
      )
      const observation = { ...scene, width: image.width, height: image.height }
      const surface = detector.detect(image, observation)
      expect(surface.markers.length).toBeGreaterThanOrEqual(3)
      const mapping = markers.fitScreenSurface(surface.markers, viewport)
      expect(mapping).not.toBeNull()
      const h = transform.data64F
      const x = 640
      const y = 360
      const z = h[6] * x + h[7] * y + h[8]
      const gaze = {
        timestamp: 110,
        eyeId: 1,
        eyeTimestamp: 105,
        sceneId: 1,
        sceneTimestamp: 100,
        confidence: 0.9,
        pixels: null,
        valid: true,
        reason: "",
        extrapolated: false,
        position: [
          (h[0] * x + h[1] * y + h[2]) / z / image.width,
          (h[3] * x + h[4] * y + h[5]) / z / image.height,
        ] as Point,
      }
      const result = markers.matchScreenGaze(
        [surface],
        { ...viewport, since: 0 },
        [gaze]
      )!.point
      expect(Math.abs(result[0] - 0.5)).toBeLessThan(0.02)
      expect(Math.abs(result[1] - 0.5)).toBeLessThan(0.02)
    } finally {
      detector.dispose()
      for (const mat of [source, corners, destination, transform, frame])
        mat.delete()
    }
  }
)

function blank(width = 400, height = 300): MarkerImage {
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  return { width, height, data }
}
// Inverse project a physical circle, independently of detection and fitting.
function paint(
  image: MarkerImage,
  cx = 120,
  cy = 130,
  radius = 48,
  stretch = 1,
  angle = 0
) {
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const dx = x - cx,
        dy = y - cy
      const r =
        Math.hypot((dx * cos + dy * sin) / stretch, -dx * sin + dy * cos) /
        radius
      if (r > 1.18) continue
      const value = r > 1 || (r < 0.62 && r > 0.26) ? 255 : 0
      const offset = (y * image.width + x) * 4
      image.data.fill(value, offset, offset + 3)
      if (r < 0.035) image.data[offset] = 225
    }
  return image
}
function blur(image: MarkerImage, kernel = 5, sigma = 1.7): MarkerImage {
  const mat = cv.matFromImageData(image),
    out = new cv.Mat()
  try {
    cv.GaussianBlur(mat, out, new cv.Size(kernel, kernel), sigma)
    return { ...image, data: new Uint8ClampedArray(out.data) }
  } finally {
    mat.delete()
    out.delete()
  }
}
function lighting(image: MarkerImage, low: number, high: number, gradient = 0) {
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const offset = (y * image.width + x) * 4
      const shade = gradient * (x / image.width - 0.5)
      for (let channel = 0; channel < 3; channel++)
        image.data[offset + channel] =
          low + (image.data[offset + channel] / 255) * (high - low) + shade
    }
  return image
}
function assertCenter(image: MarkerImage, x: number, y: number, tolerance = 1) {
  const result = new MarkerDetector(cv).detect(image, scene)
  expect(result.position).not.toBeNull()
  expect(Math.abs(result.position![0] * image.width - x)).toBeLessThan(
    tolerance
  )
  expect(Math.abs(result.position![1] * image.height - y)).toBeLessThan(
    tolerance
  )
  expect(result.scene).toEqual(scene)
}
test("a broad-ring marker is localized in real raster pixels under blur and dim/bright uneven light", () => {
  for (const [low, high, gradient] of [
    [0, 255, 0],
    [25, 90, 35],
    [155, 245, 80],
    [70, 150, 110],
  ])
    assertCenter(lighting(blur(paint(blank())), low, high, gradient), 120, 130)
})
test("small and oblique circles retain their center at different image angles", () => {
  for (const angle of [0, Math.PI / 2, Math.PI / 3, -Math.PI / 3])
    assertCenter(
      blur(paint(blank(), 275, 190, 32, 0.55, angle), 3),
      275,
      190,
      1.5
    )
})
test("camera reflections and quarter-turns return coordinates in the displayed image axes", () => {
  const source = paint(blank()),
    reflected = blank(),
    rotated = blank(300, 400)
  for (let y = 0; y < source.height; y++)
    for (let x = 0; x < source.width; x++) {
      const offset = (y * source.width + x) * 4
      reflected.data.set(
        source.data.subarray(offset, offset + 4),
        (y * 400 + 399 - x) * 4
      )
      rotated.data.set(
        source.data.subarray(offset, offset + 4),
        (x * 300 + 299 - y) * 4
      )
    }
  assertCenter(reflected, 279, 130)
  assertCenter(rotated, 169, 120)
})
test("projective distortion uses the small center disc rather than the biased outer ellipse center", () => {
  const image = blank()
  // x=(100+200u+200v)/(1+v), y=(60+340v)/(1+v).
  // Physical center (0.5,0.5) projects to (200,153.333...).
  for (let y = 60; y < 200; y++)
    for (let x = 100; x < 300; x++) {
      const v = (y - 60) / (340 - y),
        u = (x * (1 + v) - 100 - 200 * v) / 200
      const r = Math.hypot(u - 0.5, v - 0.5) / 0.4
      if (r < 1 && (r > 0.62 || r < 0.26)) {
        const offset = (y * image.width + x) * 4
        image.data.fill(0, offset, offset + 3)
      }
    }
  assertCenter(blur(image, 3), 200, 460 / 3, 1.5)
})
test("the dominant physical marker remains usable with a smaller recursive preview copy", () => {
  assertCenter(paint(paint(blank(), 100, 140, 55), 300, 140, 20), 100, 140)
})
test("a preview copy cannot take over after the primary marker becomes unreadable", () => {
  const detector = new MarkerDetector(cv)
  expect(
    detector.detect(paint(paint(blank(), 100, 140, 55), 300, 140, 20), scene)
      .position
  ).not.toBeNull()
  const copyOnly = paint(blank(), 300, 140, 20)
  for (const timestamp of [150, 1000, 10000])
    expect(
      detector.detect(copyOnly, { ...scene, timestamp }).position
    ).toBeNull()
  expect(
    detector.detect(paint(blank(), 180, 160, 45), {
      ...scene,
      timestamp: 10100,
    }).position
  ).not.toBeNull()
  expect(
    detector.detect(copyOnly, { ...scene, generation: 2 }).position
  ).not.toBeNull()
})
test("equal references, clipped rings, occlusion, plain dots and very weak contrast cannot supply evidence", () => {
  const detector = new MarkerDetector(cv),
    occluded = paint(blank()),
    dot = blank()
  for (let y = 110; y < 140; y++)
    for (let x = 90; x < 170; x++) {
      const offset = (y * occluded.width + x) * 4
      occluded.data.fill(255, offset, offset + 3)
    }
  for (let y = 90; y < 170; y++)
    for (let x = 80; x < 160; x++)
      if (Math.hypot(x - 120, y - 130) < 30) {
        const offset = (y * dot.width + x) * 4
        dot.data.fill(0, offset, offset + 3)
      }
  for (const image of [
    blank(),
    dot,
    occluded,
    paint(blank(), 10, 130),
    paint(blank(), 100, 100, 9),
    lighting(paint(blank()), 100, 108),
    paint(paint(blank(), 100, 140), 300, 140, 40),
  ])
    expect(detector.detect(image, scene).position).toBeNull()
})
test("download and on-page marker share a simple high-contrast pattern with a quiet zone", () => {
  const svg = markerSvg()
  expect(svg).toContain('viewBox="0 0 100 100"')
  expect(svg.match(/<circle/g)).toHaveLength(4)
  expect(svg).toContain('fill="white"')
  expect(svg).toContain('fill="black"')
  expect(svg).toContain('fill="#e11d48"')
})
test("invalid camera pixels are rejected instead of becoming a target", () => {
  expect(() =>
    new MarkerDetector(cv).detect(
      { width: 5, height: 5, data: new Uint8ClampedArray(3) },
      scene
    )
  ).toThrow(/unreadable/)
})
