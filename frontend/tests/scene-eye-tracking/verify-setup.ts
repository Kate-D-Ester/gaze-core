// The same camera grouping, JPEG detector, request validation and hardware fit
// used by all three clients, with known centers from the rendered stand.
import { chromium, type Page } from "playwright-core"
import assert from "node:assert/strict"
import { observeCard } from "../../../backend/src/scene/observe"
import { fitHardware } from "../../../backend/src/scene/hardware"
import { setupSchema } from "../../../backend/src/scene/input"
import type {
  EyeSide,
  SceneMode,
  SceneSetup,
} from "../../apps/web/src/features/scene-rig/scene.types"
import { compactViews } from "./compact-lenses"
import {
  measureBridgeLine,
  measureDistances,
} from "./cross-platform/distance-measures"
import { scenarios } from "./cross-platform/fixtures"
import { loadOpenCv } from "../../apps/web/src/features/eye-tracking/opencv"
import { optics } from "../../apps/web/scripts/rig-assembly/eye-camera"

// Load the same native libvips as the backend JPEG decoder.
const sharp = require(
  require.resolve("sharp", {
    paths: [require.resolve("../../../backend/package.json")],
  })
)
const scene = { hubToHousingMm: 10, housingToTMm: 110, heightMm: 62 }
const views = async (role: EyeSide | "scene") =>
  compactViews(
    { role, columns: 7, rows: 5, squareMm: role === "scene" ? 8 : 4 },
    role === "scene" ? 430 : 415,
    sharp
  )
const samples = {
  left: await views("left"),
  right: await views("right"),
  scene: await views("scene"),
}
async function check(page: Page, mode: SceneMode) {
  const url = new URL(
    "../../apps/web/public/calibration/assembly.html",
    import.meta.url
  )
  url.searchParams.set("mode", mode)
  await page.goto(url.href)
  await page.locator('[data-view="feeds"]').click()
  const sides: EyeSide[] = mode === "both" ? ["left", "right"] : [mode]
  for (const side of sides)
    await page.selectOption("#" + side + "Mount", "outer")
  await page.selectOption("#sceneMount", "right")
  const setup: SceneSetup = {
    name: "JPEG bench",
    mode,
    wire: { scene },
    squareMm: { scene: 8 },
    views: { scene: samples.scene },
    holds: [],
  }
  for (const side of sides) {
    setup.squareMm[side] = 4
    setup.views[side] = samples[side]
    setup.wire[side] = {
      distanceMm: 30 * Math.SQRT2,
      heightMm: 40,
      angleDeg: side === "left" ? 135 : -135,
      cameraSide: "swivel",
      edgeDeg: side === "left" ? 135 : 45,
      tiltDeg: 0,
    }
  }
  for (let pose = 0; pose < 4; pose++) {
    await page.locator('[data-pose="' + pose + '"]').click()
    const capture = async (role: EyeSide | "scene") => {
      const jpeg = await page
        .locator('#feeds [data-role="' + role + '"] canvas')
        .evaluate(
          (canvas: HTMLCanvasElement) =>
            canvas.toDataURL("image/jpeg", 0.96).split(",")[1]
        )
      const view = await observeCard(role, jpeg)
      return { ...view, time: 1000 * pose + 100 }
    }
    const hold: SceneSetup["holds"][number] = { scene: await capture("scene") }
    for (const side of sides) hold[side] = await capture(side)
    setup.holds.push(hold)
  }
  const fitted = await fitHardware(setupSchema.parse(setup))
  assert.deepEqual(Object.keys(fitted.poses).sort(), sides)
  assert.ok(fitted.rmsPx < 1)
  for (const side of sides) {
    const [x, y, z] = fitted.poses[side]!.translation
    const error = Math.hypot(
      x + 33 - (side === "left" ? -53 : 53),
      y - 22,
      z + 17
    )
    console.log(mode, side, "RMS px", fitted.rmsPx, "center error mm", error)
    assert.ok(error < 1)
  }
  if (mode === "both") {
    // Keep the recovered optics and poses for the complete pupil sweep,
    // two references and live stream. Only the renderer knows the truth.
    const { cv } = await loadOpenCv()
    const setup = { ...scenarios[0], width: 640, sceneWidth: 640, sceneX: 33 }
    const results = await measureDistances(cv, setup, fitted, optics(640, 430))
    console.log(JSON.stringify({ name: "JPEG fixture", mode, results }))
    for (const { z, total, angle, depth } of results) {
      assert.ok((angle.worst ?? 0) < 0.5, "gaze at " + z)
      assert.ok((depth.worst ?? 0) < 0.2, "distance at " + z)
      if (z >= 250 && z <= 5000) {
        assert.ok(angle.shown >= total / 2, "gaze coverage at " + z)
        assert.ok(depth.shown >= total / 2, "depth coverage at " + z)
      }
    }
    const line = await measureBridgeLine(cv, setup, fitted)
    console.log(JSON.stringify({ name: "Bridge line", mode, results: line }))
    for (const { z, total, angle, depth } of line) {
      assert.equal(angle.shown, total, "lost central target at " + z)
      assert.ok((angle.worst ?? Infinity) <= 0.5, "central angle at " + z)
      assert.ok((depth.worst ?? 0) <= 0.2, "central depth at " + z)
      if (z <= 3000)
        assert.equal(depth.shown, total, "central depth coverage at " + z)
    }
  }
}
const browser = await chromium.launch({ channel: "chrome" })
try {
  const page = await browser.newPage({ reducedMotion: "reduce" })
  for (const mode of ["left", "right", "both"] as const) await check(page, mode)
} finally {
  await browser.close()
}
