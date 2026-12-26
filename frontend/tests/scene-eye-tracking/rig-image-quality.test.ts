import { expect, test } from "bun:test"
import {
  detectRigBoard,
  loadRigCv,
  renderBoardPixels,
  solveBoardPose,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import {
  locateScreenDot,
  renderScreenPixels,
} from "../../apps/web/src/features/scene-eye-tracking/rig-screen-card"
import type { RigBoard } from "../../apps/web/src/features/scene-eye-tracking/rig-vision"

const sharp = require(
  require.resolve("sharp", {
    paths: [require.resolve("../../apps/web/node_modules/next/package.json")],
  })
)

function camera(width: number, height: number, f: number) {
  return {
    width,
    height,
    fx: f,
    fy: f,
    cx: (width - 1) / 2,
    cy: (height - 1) / 2,
    distortion: [0, 0, 0, 0, 0],
  }
}

// The projection is independent of solvePnP. Each detected corner ID should
// land near the known pixel even when the recovery pass resizes the image.
async function cameraFrame(
  board: RigBoard,
  [width, squarePx, contrast, blur, noise, quality]: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
  ]
) {
  const cv = await loadRigCv()
  const lens = camera(width, (width * 3) / 4, width * 0.72)
  const depth = (board.squareMm * lens.fx) / squarePx
  const yaw = (14 * Math.PI) / 180
  const pitch = (-11 * Math.PI) / 180
  function expected(x: number, y: number) {
    const u = (x - 3.5) * board.squareMm
    const v = (y - 2.5) * board.squareMm
    const px = u * Math.cos(yaw) + v * Math.sin(pitch) * Math.sin(yaw)
    const py = v * Math.cos(pitch)
    const z = depth - u * Math.sin(yaw) + v * Math.sin(pitch) * Math.cos(yaw)
    return [lens.cx + (px * lens.fx) / z, lens.cy + (py * lens.fy) / z]
  }
  const source = cv.matFromImageData(
    (await renderBoardPixels(board)) as ImageData
  )
  const corners = cv.matFromArray(4, 1, cv.CV_32FC2, [
    ...expected(0, 0),
    ...expected(7, 0),
    ...expected(7, 5),
    ...expected(0, 5),
  ])
  const base = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    [-0.5, -0.5, 699.5, -0.5, 699.5, 499.5, -0.5, 499.5]
  )
  const matrix = cv.getPerspectiveTransform(base, corners)
  const frame = new cv.Mat()
  const pixels = new Uint8ClampedArray(width * lens.height)
  try {
    cv.warpPerspective(
      source,
      frame,
      matrix,
      new cv.Size(width, lens.height),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(255, 255, 255, 255)
    )
    cv.cvtColor(frame, frame, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(frame, frame, new cv.Size(0, 0), blur)
    // Reproducible unit-variance read noise after optical blur, before JPEG.
    let state = 1001
    function random() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 4294967296
    }
    const gray = frame.data
    for (let i = 0; i < pixels.length; i++) {
      const shade = 0.58 + (0.42 * (i % width)) / width
      const readNoise = 2 * (random() + random() + random() - 1.5) * noise
      pixels[i] = 7 + ((gray[i] * contrast) / 255) * shade + readNoise
    }
  } finally {
    for (const item of [frame, matrix, base, corners, source]) item.delete()
  }
  const encoded = await sharp(Buffer.from(pixels), {
    raw: { width, height: lens.height, channels: 1 },
  })
    .jpeg({ quality })
    .toBuffer()
  const data = new Uint8ClampedArray(
    await sharp(encoded).ensureAlpha().raw().toBuffer()
  )
  return {
    image: { width, height: lens.height, data } as ImageData,
    expected,
    lens,
  }
}

const roles = ["left", "right", "scene"] as const
for (const role of roles) {
  const board = {
    role,
    columns: 7,
    rows: 5,
    squareMm: role === "scene" ? 8 : 4,
  }
  test(`${role} compact card recovers the projected grid from low-quality grayscale frames`, async () => {
    const cv = await loadRigCv()
    // Sensor width, square pixels, gray-level span, defocus sigma, noise sigma, JPEG quality.
    for (const scenario of [
      [160, 18, 240, 0.45, 0, 90],
      [320, 32, 13, 0.6, 1, 75],
      [320, 32, 38, 1.05, 2, 60],
      [320, 24, 210, 1.2, 4, 70],
      [320, 24, 50, 0.65, 6, 85],
    ] as const) {
      const { image, expected, lens } = await cameraFrame(board, scenario)
      const view = await detectRigBoard(image, board)
      const { error } = solveBoardPose(cv, view, board, lens)
      expect(error.rms).toBeLessThan(1.25)
      for (const [i, id] of view.ids.entries()) {
        const [x, y] = expected((id % 6) + 1, Math.floor(id / 6) + 1)
        expect(
          Math.hypot(view.points[i][0] - x, view.points[i][1] - y)
        ).toBeLessThan(2.5)
      }
    }
  }, 30000)

  test(`${role} compact card rejects near-black, heavily defocused and misassigned images`, async () => {
    for (const scenario of [
      [320, 32, 4, 0.6, 2, 50],
      [320, 32, 160, 3, 2, 67],
    ] as const) {
      const { image } = await cameraFrame(board, scenario)
      await expect(detectRigBoard(image, board)).rejects.toThrow()
    }
    const { image } = await cameraFrame(board, [320, 32, 22, 0.6, 1, 85])
    const other = role === "left" ? "right" : "left"
    await expect(
      detectRigBoard(image, { ...board, role: other })
    ).rejects.toThrow()
    const view = await detectRigBoard(image, board)
    expect(view.ids.length).toBeGreaterThanOrEqual(12)
  }, 15000)
}

async function displayFrame(
  stage: "wearer-first" | "wearer-second",
  mode: "dim" | "binary" | "blur" | "gray" | "dim color"
) {
  const source = await renderScreenPixels(stage)
  const frame = sharp(Buffer.from(source.data), {
    raw: { width: source.width, height: source.height, channels: 4 },
  })
    .resize(270, 150)
    .extend({ top: 30, bottom: 30, left: 30, right: 30, background: "white" })
  if (mode !== "dim color") frame.greyscale()
  if (mode === "dim" || mode === "dim color") frame.linear(0.16, 6)
  if (mode === "binary") frame.threshold(128)
  const jpeg = await frame
    .blur(mode === "blur" ? 1 : 0.45)
    .jpeg({ quality: 67 })
    .toBuffer()
  const data = new Uint8ClampedArray(
    await sharp(jpeg).ensureAlpha().raw().toBuffer()
  )
  return { width: 330, height: 210, data } as ImageData
}

test("dim and monochrome screen alignment verifies the active fixation target and rejects stale or occluded dots", async () => {
  const lens = camera(330, 210, 540)
  for (const stage of ["wearer-first", "wearer-second"] as const) {
    const opposite = stage === "wearer-first" ? "wearer-second" : "wearer-first"
    const expected = stage === "wearer-first" ? [0, 0, 540] : [120, -60, 540]
    for (const mode of ["dim", "blur", "binary", "dim color"] as const) {
      const image = await displayFrame(stage, mode)
      const target = await locateScreenDot(image, lens, stage, 270)
      expect(Math.hypot(...target.map((n, i) => n - expected[i]))).toBeLessThan(
        4
      )
      await expect(locateScreenDot(image, lens, opposite)).rejects.toThrow(
        /red dot/
      )
    }
  }
  const clean = await displayFrame("wearer-first", "gray")
  const second = await displayFrame("wearer-second", "gray")
  for (const defect of [
    "missing",
    "covered",
    "glare",
    "wrong size",
    "solid red",
    "two active dots",
  ]) {
    const image = { ...clean, data: clean.data.slice() } as ImageData
    for (let y = -11; y <= 11; y++) {
      for (let x = -11; x <= 11; x++) {
        const pos = 4 * ((105 + y) * image.width + 165 + x)
        if (defect === "two active dots") {
          const other = 4 * ((45 + y) * image.width + 285 + x)
          image.data.set(second.data.subarray(other, other + 4), other)
          continue
        }
        if (defect === "covered" && x < 0) continue
        if (defect === "solid red" && Math.hypot(x, y) < 9) {
          image.data.set([238, 35, 44], pos)
          continue
        }
        const white =
          defect === "glare" ||
          (defect === "wrong size" && Math.hypot(x, y) < 5)
        image.data.fill(white ? 255 : 0, pos, pos + 3)
      }
    }
    await expect(locateScreenDot(image, lens, "wearer-first")).rejects.toThrow(
      /red dot/
    )
  }
}, 30000)
