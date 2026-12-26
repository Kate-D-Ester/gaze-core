import { expect, test } from "bun:test"
import { projectedCard } from "./projected-card"
import * as rig from "../../apps/web/src/features/scene-eye-tracking/rig-vision"
import {
  hasUsableLensField,
  lensCorrection,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import {
  locateScreenDot,
  renderScreenCard,
} from "../../apps/web/src/features/scene-eye-tracking/rig-screen-card"
import * as setup from "../../apps/web/src/features/scene-eye-tracking/rig-setup-measurements"
import type {
  RigBoard,
  RigFace,
  RigLens,
  RigRole,
  RigView,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision"

type V = [number, number, number]
const board: RigBoard = { columns: 7, rows: 5, squareMm: 16 }
const lens: RigLens = {
  width: 640,
  height: 480,
  fx: 530,
  fy: 548,
  cx: 317,
  cy: 243,
  distortion: [-0.13, 0.025, 0.001, -0.0015, 0],
}
const roles = ["left", "right", "scene"] as const
const faces: Record<RigRole, RigFace> = {
  scene: { origin: [0, 0, 0], xCorner: [112, 0, 0], yCorner: [0, 80, 0] },
  left: {
    origin: [-45, 0, 15],
    xCorner: [51, 0, -42.68882],
    yCorner: [-45, 80, 15],
  },
  right: {
    origin: [42, 0, 10],
    xCorner: [138, 0, 67.68882],
    yCorner: [42, 80, 10],
  },
}
const boards = { left: board, right: board, scene: board }
const lenses = { left: lens, right: lens, scene: lens }

function project([X, Y, Z]: V): [number, number] {
  const x = X / Z,
    y = Y / Z,
    r = x * x + y * y
  const k = 1 - 0.13 * r + 0.025 * r * r
  return [
    530 * (x * k + 0.002 * x * y - 0.0015 * (r + 2 * x * x)) + 317,
    548 * (y * k + 0.001 * (r + 2 * y * y) - 0.003 * x * y) + 243,
  ]
}
function rotateX([x, y, z]: V, a: number): V {
  return [
    x,
    y * Math.cos(a) - z * Math.sin(a),
    y * Math.sin(a) + z * Math.cos(a),
  ]
}
function rotateY([x, y, z]: V, a: number): V {
  return [
    x * Math.cos(a) + z * Math.sin(a),
    y,
    -x * Math.sin(a) + z * Math.cos(a),
  ]
}
// Forward simulator independent of the fitted poses. Camera centers in scene mm.
function fixturePoint(role: RigRole, index: number, u: number, v: number): V {
  const f = faces[role]
  const p = f.origin.map(
    (n, i) => n + (f.xCorner[i] - n) * u + (f.yCorner[i] - n) * v
  ) as V
  const q = rotateY(
    rotateX(p, 0.3 * Math.sin(index * 1.3)),
    0.33 * Math.cos(index * 1.1)
  )
  const scene: V = [
    q[0] - 50 + 55 * Math.sin(index),
    q[1] - 35 + 36 * Math.cos(index * 1.6),
    q[2] + 300 + 38 * Math.sin(index * 1.9),
  ]
  if (role === "scene") return scene
  const side = role === "left" ? -1 : 1
  return rotateY(
    [scene[0] - side * 30, scene[1] + 5, scene[2] - 8],
    -side * 0.15
  )
}
function snapshot(role: RigRole, index: number): RigView {
  const ids: number[] = [],
    points: RigView["points"] = []
  for (let row = 1; row < board.rows; row++)
    for (let col = 1; col < board.columns; col++) {
      const pixel = project(
        fixturePoint(role, index, col / board.columns, row / board.rows)
      )
      if (pixel[0] < 0 || pixel[1] < 0 || pixel[0] >= 640 || pixel[1] >= 480)
        continue
      ids.push((row - 1) * (board.columns - 1) + col - 1)
      points.push(pixel)
    }
  return { width: 640, height: 480, ids, points }
}
const captures = Array.from({ length: 10 }, (_, i) => ({
  left: snapshot("left", i),
  right: snapshot("right", i),
  scene: snapshot("scene", i),
}))
const sceneViews = Array.from({ length: 15 }, (_, i) => snapshot("scene", i))

test("generated ChArUco raster decodes with physical top-left corner IDs, including when rotated", async () => {
  // Bun has typed arrays and WebAssembly, but no browser ImageData constructor.
  const original = globalThis.ImageData
  if (!original)
    Object.defineProperty(globalThis, "ImageData", {
      configurable: true,
      value: class {
        data: Uint8ClampedArray
        constructor(
          public width: number,
          public height: number
        ) {
          this.data = new Uint8ClampedArray(width * height * 4)
        }
      },
    })
  try {
    const img = await rig.renderRigBoard(board)
    const wearer = { columns: 7, rows: 5, squareMm: 16 }
    const card = await rig.renderRigBoard(wearer)
    const sq = card.width / wearer.columns
    const mounted = new ImageData(card.width + 2 * sq, card.height + 2 * sq)
    mounted.data.fill(255)
    for (let y = 0; y < card.height; y++) {
      mounted.data.set(
        card.data.subarray(y * card.width * 4, (y + 1) * card.width * 4),
        ((y + sq) * mounted.width + sq) * 4
      )
    }
    for (let dy = -5; dy <= 5; dy++)
      for (let dx = -5; dx <= 5; dx++) {
        if (Math.hypot(dx, dy) <= sq / 24)
          mounted.data.set(
            [225, 20, 35, 255],
            ((mounted.height / 2 + dy) * mounted.width +
              mounted.width / 2 +
              dx) *
              4
          )
      }
    const wearerView = await rig.detectRigBoard(mounted, wearer)
    expect(wearerView.ids.length).toBeGreaterThan(18)
    const firstCard = { ...board, role: "wearer-first" } as const
    const firstImage = await rig.renderRigBoard(firstCard)
    expect((await rig.detectRigBoard(firstImage, firstCard)).ids.length).toBe(
      24
    )
    await expect(
      rig.detectRigBoard(firstImage, { ...board, role: "wearer-second" })
    ).rejects.toThrow()
    const leftBoard = { ...board, role: "left" } as const
    const left = await rig.renderRigBoard(leftBoard)
    expect((await rig.detectRigBoard(left, leftBoard)).ids.length).toBe(24)
    await expect(
      rig.detectRigBoard(left, { ...board, role: "right" })
    ).rejects.toThrow()
    const v = await rig.detectRigBoard(img, board)
    expect(v.ids.length).toBe(24)
    const p = v.points[v.ids.indexOf(0)]
    expect(Math.abs(p[0] - img.width / 7)).toBeLessThan(1)
    expect(Math.abs(p[1] - img.height / 5)).toBeLessThan(1)
    const rotated = new ImageData(img.width, img.height)
    for (let i = 0; i < img.data.length; i += 4)
      rotated.data.set(img.data.subarray(i, i + 4), img.data.length - i - 4)
    const r = await rig.detectRigBoard(rotated, board)
    expect(r.points[r.ids.indexOf(0)][0]).toBeCloseTo(img.width - 1 - p[0], 0)
    const reflected = new ImageData(img.width, img.height)
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const offset = (y * img.width + x) * 4
        reflected.data.set(
          img.data.subarray(offset, offset + 4),
          (y * img.width + img.width - 1 - x) * 4
        )
      }
    await expect(rig.detectRigBoard(reflected, board)).rejects.toThrow()
    const screenLens = {
      ...lens,
      width: 360,
      height: 240,
      fx: 540,
      fy: 540,
      cx: 179.5,
      cy: 119.5,
      distortion: [0, 0, 0, 0, 0],
    }
    for (const stage of ["wearer-first", "wearer-second"] as const) {
      const display = await renderScreenCard(stage)
      const image = new ImageData(screenLens.width, screenLens.height)
      image.data.fill(255)
      for (let row = 0; row < 150; row++) {
        for (let column = 0; column < 270; column++) {
          const index =
            4 *
            (Math.floor(row / 0.3) * display.width + Math.floor(column / 0.3))
          image.data.set(
            display.data.subarray(index, index + 4),
            4 * ((row + 45) * image.width + column + 45)
          )
        }
      }
      const observed = await locateScreenDot(image, screenLens, stage, 270)
      const expected = stage === "wearer-first" ? [0, 0, 540] : [120, -60, 540]
      expect(
        Math.hypot(...observed.map((value, index) => value - expected[index]))
      ).toBeLessThan(3)
      const other = stage === "wearer-first" ? "wearer-second" : "wearer-first"
      await expect(locateScreenDot(image, screenLens, other)).rejects.toThrow(
        /red dot/
      )
      await expect(
        locateScreenDot(image, { ...screenLens, fx: 1200, fy: 1200 }, stage)
      ).rejects.toThrow(/closer/)
    }
  } finally {
    if (!original) Reflect.deleteProperty(globalThis, "ImageData")
  }
})
test("scene optics require edge coverage and hold out an off-center view", async () => {
  const sceneBoard = { ...board, role: "scene" } as const
  expect(
    rig.missingSceneRegions([
      {
        width: 640,
        height: 480,
        ids: [1, 2, 3, 4, 5],
        points: [
          [320, 240],
          [60, 40],
          [580, 40],
          [60, 440],
          [580, 440],
        ],
      },
    ])
  ).toEqual(["left", "right", "top", "bottom"])
  await expect(rig.fitRigLens(sceneViews, sceneBoard)).rejects.toThrow(
    /tilted views/
  )
  const wide = Array.from({ length: 16 }, (_, index) => {
    const ids = Array.from({ length: 24 }, (_, corner) => corner)
    const points = ids.map((corner) => {
      const local: V = [
        ((corner % 6) - 2.5) * 16,
        (Math.floor(corner / 6) - 1.5) * 16,
        0,
      ]
      const rotated = rotateY(
        rotateX(local, 0.29 * Math.sin(index)),
        0.4 * Math.cos(index * 1.3)
      )
      return project([
        rotated[0] + ((index % 4) - 1.5) * 72,
        rotated[1] + (Math.floor(index / 4) - 1.5) * 48,
        rotated[2] + 300,
      ])
    })
    return { width: 640, height: 480, ids, points }
  })
  const result = await rig.fitRigLens(wide, sceneBoard)
  expect(result.checkRms).toBeLessThan(0.01)
  expect(result.lens.fx).toBeCloseTo(530, 1)
  expect(lensCorrection(result.lens, [0, 240])!.horizontalPx).toBeLessThan(-5)
  expect(lensCorrection(result.lens, [639, 240])!.horizontalPx).toBeGreaterThan(
    5
  )
  expect(lensCorrection(result.lens, [320, 0])!.verticalPx).toBeLessThan(0)
  expect(lensCorrection(result.lens, [320, 479])!.verticalPx).toBeGreaterThan(0)
  expect(lensCorrection(result.lens, [317, 243])!.degrees).toBeLessThan(0.001)
  expect(hasUsableLensField({ ...lens, distortion: [-4, 6, 0, 0, 0] })).toBe(
    false
  )
})
test("an extreme gaze ray cannot fold back onto a valid sensor pixel", () => {
  const optics = {
    ...lens,
    fx: 1000,
    fy: 1000,
    distortion: [-0.5, 0.064, 0, 0, 0],
  }
  expect(hasUsableLensField(optics)).toBe(true)
  expect(rig.projectRigPoint(optics, [0.18, 0, 1])).not.toBeNull()
  expect(rig.projectRigPoint(optics, [2.2, 0, 1])).toBeNull()
})
test("Brown projection undoes measured radial and tangential distortion at the sensor edge", () => {
  const point: V = [-140, 95, 270],
    pixel = project(point)
  expect(rig.projectRigPoint(lens, point)![0]).toBeCloseTo(pixel[0], 8)
  expect(rig.projectRigPoint(lens, point)![1]).toBeCloseTo(pixel[1], 8)
  const ray = rig.rigPixelRay(lens, pixel)!
  for (let i = 0; i < 3; i++)
    expect(ray[i]).toBeCloseTo(point[i] / Math.hypot(...point), 8)
  expect(rig.projectRigPoint(lens, [0, 1, -1])).toBeNull()
})
test("calibrates from different board tilts and evaluates independent verification frames", async () => {
  const fit = await rig.fitRigLens(sceneViews, board)
  for (const k of ["fx", "fy", "cx", "cy"] as const)
    expect(fit.lens[k]).toBeCloseTo(lens[k], 1)
  expect(fit.checkRms).toBeLessThan(0.01)
  expect(fit.rms).toBeLessThan(0.01)
  expect(fit.lens.distortion[0]).toBeCloseTo(-0.13, 2)
  await expect(
    rig.fitRigLens(Array(10).fill(sceneViews[0]), board)
  ).rejects.toThrow()
  const duplicateChecks = sceneViews
    .slice(0, 10)
    .map((v, i) => (i % 5 === 4 ? sceneViews[i - 1] : v))
  await expect(rig.fitRigLens(duplicateChecks, board)).rejects.toThrow()
  const corrupted = sceneViews.map((v, i) =>
    i % 5 === 4
      ? {
          ...v,
          points: v.points.map(([x, y], j): [number, number] => [
            x + 8 * Math.cos(j * 2),
            y + 8 * Math.sin(j),
          ]),
        }
      : v
  )
  await expect(rig.fitRigLens(corrupted, board)).rejects.toThrow()
})
test("converts a single ESP T and asymmetric straight eye branches into measured card corners", () => {
  const faceBoards = {
    left: { ...board, squareMm: 3 },
    right: { ...board, squareMm: 4 },
    scene: { ...board, squareMm: 8 },
  }
  const layout = {
    scene: { hubToHousingMm: 35, housingToTMm: 75, heightMm: 29 },
    left: { distanceMm: 30, angleDeg: 90, heightMm: 24, cameraSide: "right" },
    right: { distanceMm: 40, angleDeg: -120, heightMm: 26, cameraSide: "left" },
  } as const
  const measured = setup.wireFixtureFaces(faceBoards, layout)
  const expected = {
    scene: {
      origin: [28, 49, 110],
      xCorner: [-28, 49, 110],
      yCorner: [28, 9, 110],
    },
    left: {
      origin: [19.5, 31.5, 0],
      xCorner: [40.5, 31.5, 0],
      yCorner: [19.5, 16.5, 0],
    },
    right: {
      origin: [-27 * Math.sqrt(3), 36, -27],
      xCorner: [-13 * Math.sqrt(3), 36, -13],
      yCorner: [-27 * Math.sqrt(3), 16, -27],
    },
  }
  for (const role of roles) {
    for (const corner of ["origin", "xCorner", "yCorner"] as const) {
      expected[role][corner].forEach((value, axis) => {
        expect(measured[role][corner][axis]).toBeCloseTo(value, 8)
      })
    }
  }
  expect(() =>
    setup.wireFixtureFaces(faceBoards, {
      ...layout,
      scene: { hubToHousingMm: -75, housingToTMm: 75, heightMm: 29 },
    })
  ).toThrow(/ESP/)
})

test("opposed near-eye fields of view recover the camera centers despite subpixel corner noise", async () => {
  const mountYaw = { left: 2.1, right: -2.1, scene: 0 }
  const mm = { left: 2, right: 2, scene: 16 }
  const faceBoards = {
    left: { ...board, squareMm: mm.left },
    right: { ...board, squareMm: mm.right },
    scene: board,
  }
  const centers: Record<RigRole, V> = {
    left: [-32, 2, -4],
    right: [32, 2, -4],
    scene: [0, 0, 0],
  }
  const layout = {} as Record<RigRole, RigFace>
  const frame = roles.map((role) => {
    const depth = role === "scene" ? 300 : 23
    const halfWidth = 3.5 * mm[role]
    const halfHeight = 2.5 * mm[role]
    const inFixture = (x: number, y: number): V => {
      const q = rotateY([x, y, depth], mountYaw[role])
      return q.map((v, i) => v + centers[role][i]) as V
    }
    layout[role] = {
      origin: inFixture(-halfWidth, -halfHeight),
      xCorner: inFixture(halfWidth, -halfHeight),
      yCorner: inFixture(-halfWidth, halfHeight),
    }
    return (i: number): RigView => {
      const ids: number[] = [],
        points: RigView["points"] = []
      for (let row = 1; row < 5; row++)
        for (let col = 1; col < 7; col++) {
          const p = inFixture(
            col * mm[role] - halfWidth,
            row * mm[role] - halfHeight
          )
          const q = rotateY(
            rotateX(p, 0.1 * Math.sin(1.4 * i)),
            0.13 * Math.cos(i)
          )
          const local: V = [
            q[0] - centers[role][0] + 0.7 * i,
            q[1] - centers[role][1] + 1.5 * Math.sin(i),
            q[2] - centers[role][2] + 2 * Math.cos(i),
          ]
          const [x, y] = project(rotateY(local, -mountYaw[role]))
          const id = (row - 1) * 6 + col - 1
          const noisy: [number, number] = [
            x + 0.13 * Math.sin(2 * id + i),
            y + 0.13 * Math.cos(3 * id + i),
          ]
          if (
            noisy[0] >= 0 &&
            noisy[0] < 640 &&
            noisy[1] >= 0 &&
            noisy[1] < 480
          ) {
            ids.push(id)
            points.push(noisy)
          }
        }
      return { width: 640, height: 480, ids, points }
    }
  })
  const poses = Array.from({ length: 6 }, (_, i) => ({
    left: frame[0](i),
    right: frame[1](i),
    scene: frame[2](i),
  }))
  // The two eye cards are symmetric; extend their top edges to find
  // the wire junction where the straight branches meet on the midline.
  const { origin, xCorner } = layout.left
  const hubZ =
    origin[2] -
    origin[0] * ((xCorner[2] - origin[2]) / (xCorner[0] - origin[0]))
  const measuredEye = (role: "left" | "right") => {
    const [x, y, z] = layout[role].xCorner.map(
      (v, axis) => (v + layout[role].yCorner[axis]!) / 2
    ) as V
    return {
      distanceMm: Math.hypot(x, z - hubZ),
      heightMm: 10 - y,
      angleDeg: (Math.atan2(-x, z - hubZ) * 180) / Math.PI,
      cameraSide: role === "left" ? ("right" as const) : ("left" as const),
    }
  }
  const fixture = setup.wireFixtureFaces(faceBoards, {
    scene: { hubToHousingMm: -hubZ, housingToTMm: 300, heightMm: 10 },
    left: measuredEye("left"),
    right: measuredEye("right"),
  })
  const fit = await rig.fitRigAlignment(poses, faceBoards, fixture, lenses)
  for (const role of ["left", "right"] as const) {
    const p = fit[role]
    expect(
      Math.hypot(...p.translation.map((v, i) => v - centers[role][i]))
    ).toBeLessThan(2)
    expect(p.rotation[8]).toBeCloseTo(Math.cos(mountYaw[role]), 2)
    expect(p.rotation[2]).toBeCloseTo(Math.sin(mountYaw[role]), 2)
  }
  expect(fit.rms).toBeGreaterThan(0.05)
  expect(fit.rms).toBeLessThan(1.5)
})

test("estimates the center of the physical grid from partially visible indexed corners", async () => {
  const v = sceneViews[3]
  const partial = { ...v, ids: v.ids.slice(5), points: v.points.slice(5) }
  const edge: RigView = { width: 640, height: 480, ids: [], points: [] }
  for (let row = 1; row < 5; row++)
    for (let col = 1; col < 7; col++) {
      const pixel = project([16 * col - 195, 16 * row - 40, 200])
      if (pixel[0] >= 0) {
        edge.ids.push((row - 1) * 6 + col - 1)
        edge.points.push(pixel)
      }
    }
  expect(edge.ids.length).toBeGreaterThanOrEqual(8)
  await expect(rig.locateRigTarget(edge, board, lens)).rejects.toThrow()
  const center = await rig.locateRigTarget(partial, board, lens)
  const expected = fixturePoint("scene", 3, 0.5, 0.5)
  for (let i = 0; i < 3; i++) expect(center[i]).toBeCloseTo(expected[i], 2)
  await expect(
    rig.locateRigTarget({ ...v, width: 320 }, board, lens)
  ).rejects.toThrow()
  await expect(
    rig.locateRigTarget({ ...v, ids: v.ids.map(() => 1) }, board, lens)
  ).rejects.toThrow()
})
test("recovers eye-to-scene rotations and millimetres across distinct fixture faces despite one bad triplet", async () => {
  const mixed = captures.map((c, i) =>
    i === 3 ? { ...c, left: captures[1].left } : c
  )
  const fit = await rig.fitRigAlignment(mixed, boards, faces, lenses)
  for (const role of ["left", "right"] as const) {
    const side = role === "left" ? -1 : 1
    const pose = fit[role]
    expect(pose.translation[0]).toBeCloseTo(side * 30, 1)
    expect(pose.translation[1]).toBeCloseTo(-5, 1)
    expect(pose.translation[2]).toBeCloseTo(8, 1)
    expect(pose.rotation[2]).toBeCloseTo(Math.sin(side * 0.15), 4)
    expect(pose.rotation[6]).toBeCloseTo(-Math.sin(side * 0.15), 4)
  }
  expect(fit.rms).toBeLessThan(0.05)
  const mismatched = captures.map((c, i) => ({
    ...c,
    left: captures[(i + 1) % captures.length].left,
  }))
  await expect(
    rig.fitRigAlignment(mismatched, boards, faces, lenses)
  ).rejects.toThrow()
  await expect(
    rig.fitRigAlignment(Array(5).fill(captures[0]), boards, faces, lenses)
  ).rejects.toThrow()
  await expect(
    rig.fitRigAlignment(
      captures,
      boards,
      { ...faces, left: { ...faces.left, xCorner: faces.left.origin } },
      lenses
    )
  ).rejects.toThrow()
})

test("recovers the original sensor coordinates for compact wearer targets in JPEG camera frames", async () => {
  // Independent pinhole rendering at 580 mm, followed by actual JPEG encoding
  // and decoding. Each 25 mm square covers about 21 native camera pixels.
  const optics: RigLens = {
    width: 640,
    height: 480,
    fx: 480,
    fy: 480,
    cx: 319.5,
    cy: 239.5,
    distortion: [0, 0, 0, 0, 0],
  }
  for (const [role, target] of [
    ["wearer-first", [0, 0, 580]],
    ["wearer-second", [125, 45, 580]],
  ] as const) {
    const image = await projectedCard(role, 25, target)
    const card = { role, columns: 7, rows: 5, squareMm: 25 }
    const view = await rig.detectRigBoard(image, card)
    expect(view.width).toBe(640)
    expect(view.height).toBe(480)
    const center = await rig.locateRigTarget(view, card, optics)
    expect(Math.hypot(...center.map((x, i) => x - target[i]))).toBeLessThan(5)
    const other = role === "wearer-first" ? "wearer-second" : "wearer-first"
    await expect(
      rig.detectRigBoard(image, { ...card, role: other })
    ).rejects.toThrow()
  }
})

test("compact cards support independent swivel, downward tilt and a laterally shifted T print", () => {
  const prints = {
    left: { ...board, squareMm: 4 },
    right: { ...board, squareMm: 4 },
    scene: { ...board, squareMm: 8 },
  }
  const wire = {
    scene: {
      hubToHousingMm: 10,
      housingToTMm: 110,
      heightMm: 62,
      offsetMm: -12,
    },
    left: {
      angleDeg: 135,
      distanceMm: 30 * Math.SQRT2,
      heightMm: 40,
      cameraSide: "swivel",
      edgeDeg: 90,
      tiltDeg: 45,
    },
    right: {
      angleDeg: -135,
      distanceMm: 30 * Math.SQRT2,
      heightMm: 40,
      cameraSide: "swivel",
      edgeDeg: 135,
      tiltDeg: 0,
    },
  } as const
  const faces = setup.wireFixtureFaces(prints, wire)
  for (const role of roles)
    expect(setup.faceMeasurementIssue(prints[role], faces[role])).toBe("")
  const lean = 10 / Math.SQRT2
  const near = (actual: V, expected: V) =>
    expected.forEach((v, i) => expect(actual[i]).toBeCloseTo(v, 6))
  near(faces.left.origin, [16, 40 + lean, -30 + lean])
  near(faces.left.xCorner, [44, 40 + lean, -30 + lean])
  near(faces.left.yCorner, [16, 40 - lean, -30 - lean])
  near(faces.right.origin, [-30 - 14 / Math.SQRT2, 50, -30 + 14 / Math.SQRT2])
  near(faces.scene.origin, [16, 82, 120])
  for (const invalid of [
    { edgeDeg: NaN },
    { edgeDeg: undefined },
    { edgeDeg: 200 },
    { tiltDeg: 91 },
    { angleDeg: -181 },
  ]) {
    expect(() =>
      setup.wireFixtureFaces(prints, {
        ...wire,
        left: { ...wire.left, ...invalid },
      })
    ).toThrow()
  }
})

test("small JPEG patterns retain their IDs at 24 px per square and fail closed when undersampled", async () => {
  for (const role of roles) {
    const squareMm = role === "scene" ? 8 : 4
    const print = { ...board, squareMm, role }
    const clear = await projectedCard(role, squareMm, [0, 0, squareMm * 20])
    const view = await rig.detectRigBoard(clear, print)
    expect(view.ids.length).toBeGreaterThanOrEqual(12)
    expect(setup.rigGridSpacingPx(view, print)).toBeCloseTo(24, 0)
    const tiny = await projectedCard(role, squareMm, [0, 0, squareMm * 60])
    await expect(rig.detectRigBoard(tiny, print)).rejects.toThrow()
  }
}, 10000)
