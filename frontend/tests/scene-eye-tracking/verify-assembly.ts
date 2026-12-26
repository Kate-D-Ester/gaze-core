// Exercise the actual guide, detector, sign conventions and solver together.
// This opt-in check requires Chrome and WebGL 2. It never opens a physical camera.
import { simulate } from "./eye-simulator/run"
import { screenFixations } from "./eye-simulator/screen"
import { loadRigCv } from "../../apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import { estimateCompactLens } from "./compact-lenses"
import { chromium, type Page } from "playwright-core"
import assert from "node:assert/strict"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import {
  detectRigBoard,
  fitRigAlignment,
  type RigBoard,
  type RigView,
  type RigRole,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision"
import {
  wireFixtureFaces,
  viewMovement,
} from "../../apps/web/src/features/scene-eye-tracking/rig-setup-measurements"

const sharp = require(
  require.resolve("sharp", {
    paths: [require.resolve("../../apps/web/node_modules/next/package.json")],
  })
)
const roles = ["left", "right", "scene"] as const
const mounts = ["outer", "bottom", "nose"] as const
type Mount = (typeof mounts)[number]
type SceneMount = "left" | "center" | "right"
const boards = {} as Record<RigRole, RigBoard>
const lens = (f: number) => ({
  width: 640,
  height: 480,
  fx: f,
  fy: f,
  cx: 319.5,
  cy: 239.5,
  distortion: [0, 0, 0, 0, 0],
})
const lenses = { left: lens(415), right: lens(415), scene: lens(430) }
for (const role of roles)
  boards[role] = {
    role,
    columns: 7,
    rows: 5,
    squareMm: role === "scene" ? 8 : 4,
  }

const estimated = {
  left: await estimateCompactLens(boards.left, lenses.left.fx),
  right: await estimateCompactLens(boards.right, lenses.right.fx),
  scene: await estimateCompactLens(boards.scene, lenses.scene.fx),
}

async function readBranch(page: Page, role: "left" | "right") {
  const label = await page.locator("#" + role + "Angle").innerText()
  const angles = label.match(/-?\d+/g)?.map(Number)
  assert.equal(angles?.length, 2)
  return {
    distanceMm: 30 * Math.SQRT2,
    heightMm: 40,
    angleDeg: role === "left" ? 135 : -135,
    cameraSide: "swivel" as const,
    edgeDeg: angles![0],
    tiltDeg: angles![1],
  }
}

async function capturePose(page: Page, index: number) {
  await page.locator(`[data-pose="${index}"]`).click()
  const images = await page
    .locator("#feeds canvas")
    .evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLCanvasElement).toDataURL())
    )
  const capture = {} as Record<RigRole, RigView>
  for (const [i, role] of roles.entries()) {
    const png = Buffer.from(images[i].split(",")[1], "base64")
    const raw = await sharp(png).ensureAlpha().raw().toBuffer()
    capture[role] = await detectRigBoard(
      {
        width: 640,
        height: 480,
        data: new Uint8ClampedArray(raw),
      } as ImageData,
      boards[role]
    )
  }
  return capture
}

async function check(
  page: Page,
  scene: SceneMount,
  left: Mount,
  right: Mount,
  leftRoll = 0,
  rightRoll = 0
) {
  const choices = {
    leftMount: left,
    rightMount: right,
    sceneMount: scene,
    leftRoll: String(leftRoll),
    rightRoll: String(rightRoll),
  }
  await page.evaluate((values) => {
    for (const [id, value] of Object.entries(values)) {
      const el = document.getElementById(id) as HTMLSelectElement
      el.value = value
      if (el.value !== value)
        throw new Error("Missing assembly option " + value)
    }
    document.getElementById("leftMount")!.dispatchEvent(new Event("change"))
  }, choices)
  const faces = wireFixtureFaces(boards, {
    scene: { hubToHousingMm: 10, housingToTMm: 110, heightMm: 62 },
    left: await readBranch(page, "left"),
    right: await readBranch(page, "right"),
  })
  const captures: Record<RigRole, RigView>[] = []
  for (let hold = 0; hold < 4; hold++) {
    const current = await capturePose(page, hold)
    assert.ok(
      captures.every((prior) =>
        roles.some((role) => viewMovement(prior[role], current[role]) >= 0.035)
      ),
      "Hold would be rejected as a duplicate"
    )
    captures.push(current)
  }
  for (const model of [lenses, estimated]) {
    const fit = await fitRigAlignment(captures, boards, faces, model)
    // Known camera centers in the outward sensor's right/down/forward frame.
    const sceneX = { left: -33, center: 0, right: 33 }[scene]
    const errors = (["left", "right"] as const).map((role) => {
      const side = role === "left" ? -1 : 1
      const mount = role === "left" ? left : right
      const expectedX =
        side * { outer: 53, bottom: 30, nose: 7 }[mount] - sceneX
      const expectedY = mount === "bottom" ? 45 : 22
      const [x, y, z] = fit[role].translation
      return Math.hypot(x - expectedX, y - expectedY, z + 17)
    })
    const corners = captures.flatMap((c) =>
      roles.map((role) => c[role].ids.length)
    )
    console.log(
      model === lenses ? "reference" : "estimated",
      scene,
      left,
      right,
      leftRoll,
      rightRoll,
      "min corners",
      Math.min(...corners),
      "RMS px",
      fit.rms.toFixed(3),
      "max mm",
      Math.max(...errors).toFixed(3)
    )
    assert.ok(fit.rms < 1 && Math.max(...errors) < 1)
    if (
      model === estimated &&
      scene === "right" &&
      left === "outer" &&
      right === "outer"
    ) {
      const eyeTest = simulate(
        await loadRigCv(),
        {
          name: "Recovered rig",
          width: 640,
          fps: 10,
          left,
          right,
          sceneX,
          light: { blur: 1, noise: 1 },
        },
        undefined,
        {
          id: "estimated",
          lenses: model,
          poses: { left: fit.left, right: fit.right },
        },
        await screenFixations(model.scene)
      )
      console.log("Rendered assembly to scene gaze", eyeTest)
      assert.ok(
        eyeTest.shown &&
          eyeTest.shown >= 27 &&
          eyeTest.degrees != null &&
          eyeTest.degrees < 1.5 &&
          eyeTest.unsafe === 0
      )
    }
  }
}
const browser = await chromium.launch({ channel: "chrome" })
try {
  const page = await browser.newPage({ reducedMotion: "reduce" })
  await page.goto(
    pathToFileURL(
      join(import.meta.dir, "../../apps/web/public/calibration/assembly.html")
    ).href
  )
  await page.locator('[data-view="feeds"]').click()
  for (const scene of ["right", "center", "left"] as const) {
    for (const left of mounts)
      for (const right of mounts) await check(page, scene, left, right)
  }
  await check(page, "center", "bottom", "nose", 45, -45)
  await check(page, "left", "outer", "bottom", 90, 180)
  await check(page, "right", "nose", "outer", 135, 90)
} finally {
  await browser.close()
}
