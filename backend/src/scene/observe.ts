import sharp from "sharp"
import {
  detectRigBoard,
  type RigRole,
} from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision"

// Hardware calibration only. Decode the explicitly captured board in memory.
// The live socket has no image transport. Native sensor pixels are preserved.
export async function observeCard(role: RigRole, jpeg: string) {
  const buffer = Buffer.from(jpeg, "base64")
  if (buffer[0] !== 255 || buffer[1] !== 216)
    throw Error("A JPEG capture is required.")
  const source = sharp(buffer, {
    limitInputPixels: 4096 * 2160,
    failOn: "warning",
  })
  const meta = await source.metadata()
  if (
    meta.format !== "jpeg" ||
    meta.width > 4096 ||
    meta.height > 4096 ||
    meta.width < 32 ||
    meta.height < 32
  )
    throw Error("Unsupported card image.")
  const { data, info } = await source
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const image = {
    width: info.width,
    height: info.height,
    data: new Uint8ClampedArray(data),
  } as ImageData
  return detectRigBoard(image, { columns: 7, rows: 5, squareMm: 1, role })
}
