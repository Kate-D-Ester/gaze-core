import type { Vector3 } from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import {
  locateScreenDot,
  renderScreenPixels,
} from "../../../apps/web/src/features/scene-eye-tracking/rig-screen-card"
import type { RigLens } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision.types"
import { sceneLens } from "./run"
const sharp = require(
  require.resolve("sharp", {
    paths: [
      require.resolve("../../../apps/web/node_modules/next/package.json"),
    ],
  })
)

// Static monochrome scene frames for the full assembly test. Only the simulated
// eyeballs get the physical point. The calibration gets a bearing from pixels.
export async function screenFixations(lens: RigLens) {
  const pitch = 22
  const width = 9 * pitch,
    height = 5 * pitch
  const x0 = 198,
    y0 = 200
  const holds = []
  for (const role of ["wearer-first", "wearer-second"] as const) {
    const image = await renderScreenPixels(role)
    const card = await sharp(Buffer.from(image.data), {
      raw: { width: image.width, height: image.height, channels: 4 },
    })
      .resize(width, height)
      .png()
      .toBuffer()
    const gray = await sharp({
      create: { width: 640, height: 480, channels: 3, background: "white" },
    })
      .composite([{ input: card, left: x0, top: y0 }])
      .png()
      .toBuffer()
    const pixels = await sharp(gray)
      .grayscale()
      .blur(0.6)
      .jpeg({ quality: 76 })
      .toBuffer()
    const data = await sharp(pixels)
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer()
    const measured = await locateScreenDot(
      {
        width: 640,
        height: 480,
        data: new Uint8ClampedArray(data),
      } as ImageData,
      lens,
      role
    )
    const center = role === "wearer-first" ? [4.5, 2.5] : [8.5, 0.5]
    const physical: Vector3 = [
      ((x0 + center[0] * pitch - 320) * 620) / sceneLens.fx,
      ((y0 + center[1] * pitch - 240) * 620) / sceneLens.fy,
      620,
    ]
    holds.push({ physical, measured })
  }
  return holds
}
