// Run the actual bundled Expo tracking page with only the native postMessage
// bridge replaced. Camera input follows the same JPEG path as on a phone.
import assert from "node:assert/strict"
import { chromium } from "playwright-core"
import {
  camera,
  renderEye,
} from "../../apps/web/scripts/rig-assembly/eye-camera"
import { loadOpenCv } from "../../apps/web/src/features/eye-tracking/opencv"
import type { Vector3 } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"

const sharp = require(
  require.resolve("sharp", {
    paths: [require.resolve("../../apps/web/node_modules/next/package.json")],
  })
)
const { cv } = await loadOpenCv()
const browser = await chromium.launch({ channel: "chrome" })
const url = new URL(
  "../../../mobile app/assets/eye-tracker.html",
  import.meta.url
)

try {
  const page = await browser.newPage()
  await page.addInitScript(() => {
    Object.assign(window, {
      ReactNativeWebView: {
        postMessage(payload: string) {
          const message = JSON.parse(payload)
          if (message.type !== "frame-complete")
            Object.assign(window, { observation: message })
        },
      },
    })
  })
  for (const side of [-1, 1] as const) {
    await page.goto(url.href)
    await page.waitForFunction(() => "observation" in window)
    assert.equal(await page.evaluate("window.observation.type"), "ready")
    const cam = camera(side, side === -1 ? "outer" : "bottom", 0, 320, 0)
    const { width, height } = cam.optics
    async function configure(locked: boolean) {
      await page.evaluate(
        (data) => Reflect.get(window, "gazeCoreTracker").message(data),
        {
          type: "configure",
          settings: {
            format: "spatial",
            roi: { x: 0, y: 0, width, height },
            fov: 75,
            radiusMm: 12,
            thresholdMode: "auto",
            threshold: 0,
            corners: null,
            locked,
            lens: cam.optics,
          },
          transform: { rotation: 0, mirrorX: false, mirrorY: false },
        }
      )
    }
    let id = 0
    async function feed(target: Vector3, black = false) {
      const frameId = ++id
      const image = renderEye(cv, cam, target, { black, blur: 0.65 }, id * 79)
      const jpeg = await sharp(Buffer.from(image.data), {
        raw: { width, height, channels: 4 },
      })
        .jpeg({ quality: 94 })
        .toBuffer()
      await page.evaluate(
        (data) => Reflect.get(window, "gazeCoreTracker").message(data),
        {
          type: "frame",
          frameId,
          timestampNs: id * 66_000_000,
          jpegBase64: jpeg.toString("base64"),
        }
      )
      await page.waitForFunction(
        (n) => {
          const result = Reflect.get(window, "observation")
          if (result.type === "error") throw Error(result.message)
          return result.frameId === n
        },
        frameId,
        { polling: 5, timeout: 5000 }
      )
      return page.evaluate("window.observation")
    }
    await configure(false)
    let ready = false
    for (let i = 0; i < 125 && !ready; i++) {
      const phase = i * 0.16
      const frame = await feed([
        215 * Math.sin(phase),
        22 + 185 * Math.sin(phase * 1.6),
        620,
      ])
      assert.equal(frame.gazeRay, null)
      ready = !!frame.model?.ready
    }
    assert.ok(ready, "No eye lock in simulated JPEG sweep")
    await configure(true)
    const center: Vector3 = [0, 22, 620]
    for (let i = 0; i < 8; i++) await feed(center)
    const sample = await feed(center)
    assert.ok(sample.pupil && sample.gazeRay)
    assert.ok(Math.abs(Math.hypot(...sample.gazeRay.direction) - 1) < 1e-5)
    assert.equal((await feed(center, true)).gazeRay, null)
    for (let i = 0; i < 5; i++) await feed(center)
    assert.ok((await feed(center)).gazeRay)
    console.log(
      side === -1 ? "Left" : "Right",
      id,
      "JPEG observations, lock, unit ray, loss and recovery passed"
    )
  }
} finally {
  await browser.close()
}
