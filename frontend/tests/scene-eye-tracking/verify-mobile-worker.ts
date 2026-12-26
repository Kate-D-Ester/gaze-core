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
import {
  fitWearer,
  projectScene,
  verifyWearer,
  type Hardware,
} from "../../../backend/src/scene/solve"
import { nextFrame, collect } from "../../../mobile app/src/domain/rig-frames"
import type { EyeObservation } from "../../../mobile app/src/cameras/types"
import type {
  EyeSide,
  SceneFrame,
  SceneHold,
  SceneRig,
} from "../../apps/web/src/features/scene-rig/scene.types"
import { angle } from "../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import { pixel, sceneLens } from "./cross-platform/fixtures"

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

const targets: Vector3[] = [
  [0, 5.25, 350],
  [0, 22.5, 1500],
  [10, -5, 250],
  [45, 18, 600],
  [100, -75, 2000],
  [-180, 120, 3000],
  [400, -225, 5000],
]
const lens = sceneLens(640)
const hardware: Hardware = {
  mode: "both",
  lenses: { scene: lens },
  poses: {},
  rmsPx: 0,
}
const clips: Record<EyeSide, EyeObservation[]> = { left: [], right: [] }
const framesPerTarget = 24
const settle = 10

function checkDistances() {
  const rig: SceneRig = {
    ...hardware,
    id: "mobile",
    name: "JPEG",
    revision: 1,
    ready: true,
    active: true,
    depth: true,
    worstDegrees: null,
  }
  let previous: SceneFrame | undefined
  const holds = targets.map((target, i) => {
    const hold: SceneHold = {
      pixel: pixel(640, target),
      depthMm: target[2],
      frames: [],
    }
    let complete = false
    for (let k = settle; k < framesPerTarget; k++) {
      const index = i * framesPerTarget + k
      const left = clips.left[index]
      const right = clips.right[index]
      const frame = nextFrame(
        rig,
        {
          timestampNs: left.timestampNs,
          width: lens.width,
          height: lens.height,
          frameId: index,
          hands: [],
          marker: null,
        },
        { left, right },
        previous
      )
      assert.ok(frame, "Missing synchronized JPEG pair at " + target[2] + " mm")
      previous = frame
      complete = collect(hold, frame)
    }
    assert.ok(complete)
    return hold
  })
  const wearer = fitWearer(hardware, holds.slice(0, 2))
  const check = verifyWearer(hardware, wearer, [holds[2], holds[4]])
  let worst = 0
  for (const [i, target] of targets.entries()) {
    if (i < 2) continue
    let distances = 0
    for (const frame of holds[i].frames) {
      const point = projectScene(
        hardware,
        wearer,
        frame,
        check.checkVergenceDegrees
      )
      assert.ok(point.pixel)
      const [x, y] = point.pixel
      worst = Math.max(
        worst,
        angle([(x - lens.cx) / lens.fx, (y - lens.cy) / lens.fy, 1], target)
      )
      if (point.depthMm !== null) {
        assert.ok(Math.abs(point.depthMm / target[2] - 1) < 0.2)
        distances++
      }
    }
    console.info(
      target[2],
      "mm, depth coverage",
      distances,
      "/",
      holds[i].frames.length
    )
    if (target[2] <= 600) assert.equal(distances, holds[i].frames.length)
  }
  console.info("Mobile JPEG worst angle", worst)
  assert.ok(worst <= 0.5)
}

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
    async function feed(
      target: Vector3,
      black = false,
      timestampNs?: number
    ): Promise<EyeObservation> {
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
          timestampNs: timestampNs ?? id * 66_000_000,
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
    const role = side === -1 ? "left" : "right"
    hardware.poses[role] = cam.pose
    hardware.lenses[role] = cam.optics
    // Replay the two streams independently with the same simulated capture
    // clock. The actual JPEG decoder and eye worker produce every ray.
    for (const target of targets) {
      for (let i = 0; i < framesPerTarget; i++) {
        const time = 15_000_000_000 + clips[role].length * 66_000_000
        clips[role].push(await feed(target, false, time))
      }
    }
  }
  checkDistances()
} finally {
  await browser.close()
}
