import { renderBoardPixels } from "../../apps/web/src/features/scene-eye-tracking/rig-vision-cv"

const sharp = require(
  require.resolve("sharp", {
    paths: [require.resolve("../../apps/web/node_modules/next/package.json")],
  })
)

export async function projectedCard(
  role: "left" | "right" | "scene" | "wearer-first" | "wearer-second",
  squareMm: number,
  [horizontal, vertical, depth]: readonly [number, number, number]
) {
  const board = await renderBoardPixels({ role, squareMm, columns: 7, rows: 5 })
  const scale = 480 / depth
  const square = squareMm * scale
  const pixels = new Uint8ClampedArray(640 * 480).fill(168)
  for (let row = 0; row < 480; row++) {
    const down = (row - 239.5 - vertical * scale) / square
    for (let column = 0; column < 640; column++) {
      const right = (column - 319.5 - horizontal * scale) / square
      if (Math.abs(right) > 4.5 || Math.abs(down) > 3.5) continue
      const sourceX = Math.floor((right + 3.5) * 100)
      const sourceY = Math.floor((down + 2.5) * 100)
      const inside =
        sourceX >= 0 && sourceX < 700 && sourceY >= 0 && sourceY < 500
      pixels[row * 640 + column] = inside
        ? board.data[(sourceY * board.width + sourceX) * 4]
        : 255
    }
  }
  const frame = await sharp(Buffer.from(pixels), {
    raw: { width: 640, height: 480, channels: 1 },
  })
    .blur(0.55)
    .jpeg({ quality: 67 })
    .toBuffer()
  const rgba = await sharp(frame).ensureAlpha().raw().toBuffer()
  return {
    width: 640,
    height: 480,
    data: new Uint8ClampedArray(rgba),
  } as ImageData
}
