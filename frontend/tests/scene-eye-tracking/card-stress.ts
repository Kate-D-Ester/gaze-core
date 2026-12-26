// Run after building the offline guide. Inputs come from WebGL, never a camera.
import { createRequire } from "node:module"
import assert from "node:assert/strict"
import { chromium, type Page } from "playwright-core"
import {
  detectRigBoard,
  loadRigCv,
  solveBoardPose,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import type {
  RigBoard,
  RigRole,
  RigLens,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision"
import { estimateCompactLens } from "./compact-lenses"

const nextRequire = createRequire(
  require.resolve("../../apps/web/node_modules/next/package.json")
)
const sharp = nextRequire("sharp")
const url = new URL(
  "../../apps/web/public/calibration/assembly.html",
  import.meta.url
)
const cv = await loadRigCv()
const boards = {} as Record<RigRole, RigBoard>
const lenses = {} as Record<RigRole, RigLens>
for (const role of ["left", "right", "scene"] as const) {
  boards[role] = {
    role,
    columns: 7,
    rows: 5,
    squareMm: role === "scene" ? 8 : 4,
  }
  lenses[role] = await estimateCompactLens(
    boards[role],
    role === "scene" ? 430 : 415
  )
}

const profiles = [
  { name: "clean", width: 640, blur: 0, gain: 1, noise: 0, jpeg: 0 },
  { name: "dim", width: 640, blur: 0.8, gain: 0.35, noise: 6, jpeg: 64 },
  { name: "low", width: 320, blur: 0.5, gain: 0.7, noise: 4, jpeg: 72 },
  { name: "binary", width: 640, blur: 0.65, gain: 0.8, noise: 5, jpeg: 75 },
  { name: "high", width: 1280, blur: 1.6, gain: 0.45, noise: 8, jpeg: 55 },
  { name: "severe", width: 320, blur: 4, gain: 0.08, noise: 16, jpeg: 22 },
]
type Profile = (typeof profiles)[number]
function scaledLens(lens: RigLens, width: number) {
  const scale = width / 640
  return {
    ...lens,
    width,
    height: (width * 3) / 4,
    fx: lens.fx * scale,
    fy: lens.fy * scale,
    cx: (lens.cx + 0.5) * scale - 0.5,
    cy: (lens.cy + 0.5) * scale - 0.5,
  }
}

async function degrade(png: Buffer, profile: Profile, seed: number) {
  const { width, blur, gain, noise, jpeg, name } = profile
  const height = (width * 3) / 4
  const image = sharp(png)
  const size = await image.metadata()
  assert.equal(size.width, width)
  assert.equal(size.height, height)
  if (blur) {
    image.blur(blur)
  }
  if (jpeg) {
    const rgb: Buffer = await image.removeAlpha().raw().toBuffer()
    for (let i = 0; i < rgb.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const value = gain * rgb[i] + noise * ((2 * seed) / 2 ** 32 - 1)
      rgb[i] = Math.round(Math.max(0, Math.min(255, value)))
    }
    const encoded = await sharp(rgb, { raw: { width, height, channels: 3 } })
      .jpeg({ quality: jpeg })
      .toBuffer()
    const decoded = sharp(encoded)
    if (name === "dim") {
      decoded.grayscale()
    }
    if (name === "binary") {
      decoded.threshold(102)
    }
    const grayOrRgb = await decoded.png().toBuffer()
    const data = new Uint8ClampedArray(
      await sharp(grayOrRgb)
        .toColourspace("srgb")
        .ensureAlpha()
        .raw()
        .toBuffer()
    )
    if (name === "binary") {
      assert.ok(data.every((value) => value === 0 || value === 255))
    }
    if (name === "dim") {
      for (let i = 0; i < data.length; i += 4) {
        assert.ok(data[i] === data[i + 1] && data[i] === data[i + 2])
      }
    }
    return { width, height, data } as ImageData
  }
  const data = new Uint8ClampedArray(await image.ensureAlpha().raw().toBuffer())
  return { width, height, data } as ImageData
}

const settings = [
  { left: "outer", right: "nose", scene: "right", roll: 45 },
  { left: "bottom", right: "outer", scene: "center", roll: 90 },
  { left: "nose", right: "bottom", scene: "left", roll: -45 },
] as const
async function capture(page: Page, width: number, index: number) {
  return page.evaluate(
    ({ width, index, mounts }) => {
      const canvases = [
        ...document.querySelectorAll<HTMLCanvasElement>("#feeds canvas"),
      ]
      for (const canvas of canvases) {
        canvas.width = width
        canvas.height = (width * 3) / 4
      }
      for (const role of ["left", "right", "scene"] as const) {
        const mount = document.querySelector<HTMLSelectElement>(
          "#" + role + "Mount"
        )
        if (!mount) {
          continue
        }
        mount.value = mounts[role]
        const roll = document.querySelector<HTMLSelectElement>(
          "#" + role + "Roll"
        )
        if (roll) {
          roll.value = String(role === "left" ? mounts.roll : -mounts.roll)
        }
      }
      document.querySelector("#sceneMount")!.dispatchEvent(new Event("change"))
      document
        .querySelector<HTMLButtonElement>('[data-pose="' + index + '"]')!
        .click()
      return canvases.map((canvas) => canvas.toDataURL())
    },
    { width, index, mounts: settings[index] }
  )
}

const browser = await chromium.launch({ channel: "chrome" })
try {
  const page = await browser.newPage({ reducedMotion: "reduce" })
  for (const mode of ["left", "right", "both"] as const) {
    const roles: RigRole[] =
      mode === "both" ? ["left", "right", "scene"] : [mode, "scene"]
    await page.goto(url.href + "?mode=" + mode)
    await page.locator('[data-view="feeds"]').click()
    assert.deepEqual(
      await page
        .locator("#feeds figure")
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute("data-role"))
        ),
      roles
    )
    for (const width of [640, 320, 1280]) {
      const frames = []
      for (const index of settings.keys()) {
        frames.push(await capture(page, width, index))
      }
      for (const profile of profiles.filter((p) => p.width === width)) {
        const errors: number[] = []
        const failures: string[] = []
        for (const [index, images] of frames.entries()) {
          for (const [i, role] of roles.entries()) {
            const png = Buffer.from(images[i].split(",")[1], "base64")
            const image = await degrade(png, profile, 1 + index * 10 + i)
            if (profile.name === "clean" && index === 0) {
              const wrong = role === "scene" ? roles[0] : "scene"
              await assert.rejects(
                detectRigBoard(image, boards[wrong]),
                /card is visible|matching board|eight grid corners/
              )
            }
            try {
              const view = await detectRigBoard(image, boards[role])
              const { error } = solveBoardPose(
                cv,
                view,
                boards[role],
                scaledLens(lenses[role], width)
              )
              errors.push(error.rms)
            } catch (error) {
              if (
                !(error instanceof Error) ||
                !/matching board|eight grid corners|reprojection error|front-facing grid/.test(
                  error.message
                )
              ) {
                throw error
              }
              failures.push(
                role + "@" + index + " " + error.message.split(".")[0]
              )
            }
          }
        }
        console.log(
          mode,
          profile.name,
          errors.length + "/" + roles.length * frames.length,
          "max RMS px",
          errors.length ? Math.max(...errors).toFixed(3) : "–",
          failures.join(", ")
        )
        if (["clean", "dim", "high"].includes(profile.name)) {
          assert.equal(failures.length, 0)
        }
        if (profile.name === "binary" || profile.name === "low") {
          assert.ok(failures.every((reason) => reason.startsWith("scene@")))
        }
        if (profile.name === "low") {
          assert.ok(failures.length <= 1)
        }
        if (profile.name === "severe") {
          assert.equal(errors.length, 0)
        }
      }
    }
  }
} finally {
  await browser.close()
}
