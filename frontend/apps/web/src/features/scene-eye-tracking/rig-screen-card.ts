import type { Vector3 } from "../eye-tracking/eye-tracking.types"
import {
  detectRigBoard,
  loadRigCv,
  renderRigBoard,
  solveBoardPose,
} from "./rig-vision-cv"
import { angle, projectRigPoint, transform } from "./rig-vision-geometry"
import type { RigBoard, RigLens } from "./rig-vision.types"
import type { WearerDot } from "./rig-wearer.types"

const board: RigBoard = {
  columns: 9,
  rows: 5,
  role: "wearer-screen",
  squareMm: 1,
}
const centers: Record<WearerDot, Vector3> = {
  "wearer-first": [4.5, 2.5, 0],
  "wearer-second": [8.5, 0.5, 0],
}

export async function renderScreenCard(active: WearerDot) {
  const image = await renderRigBoard(board)
  const square = image.width / board.columns
  for (const [role, [horizontal, vertical]] of Object.entries(centers)) {
    const selected = role === active
    const radius = square * (selected ? 0.29 : 0.14)
    for (let row = -Math.ceil(radius); row < radius; row++) {
      for (let column = -Math.ceil(radius); column < radius; column++) {
        const distance = Math.hypot(row, column) / radius
        if (distance > 1 || (!selected && distance < 0.74)) {
          continue
        }
        const index =
          (vertical * square + row) * image.width + horizontal * square + column
        let color = [158, 158, 158]
        if (selected) {
          color =
            distance < 0.8 && distance > 0.14 ? [238, 35, 44] : [255, 255, 255]
        }
        image.data.set(color, index * 4)
      }
    }
  }
  return image
}

export async function locateScreenDot(
  image: ImageData,
  lens: RigLens,
  active: WearerDot,
  widthMm = 0
) {
  const view = await detectRigBoard(image, board)
  const { pose } = solveBoardPose(await loadRigCv(), view, board, lens)
  const first = transform(pose, centers["wearer-first"])
  const second = transform(pose, centers["wearer-second"])
  if (angle(first, second) < 8) {
    throw new Error(
      "Move closer or use a larger display so the dots are at least 8° apart."
    )
  }
  for (const [role, center] of Object.entries(centers)) {
    let red = 0
    for (let index = 0; index < 12; index++) {
      const phase = (index * Math.PI) / 6
      const pixel = projectRigPoint(
        lens,
        transform(pose, [
          center[0] + 0.13 * Math.cos(phase),
          center[1] + 0.13 * Math.sin(phase),
          0,
        ])
      )
      if (
        !pixel ||
        pixel[0] < 0 ||
        pixel[1] < 0 ||
        pixel[0] > image.width - 1 ||
        pixel[1] > image.height - 1
      ) {
        throw new Error("Keep both circles in the scene camera view.")
      }
      const start =
        (Math.round(pixel[1]) * image.width + Math.round(pixel[0])) * 4
      if (
        image.data[start] >
        Math.max(image.data[start + 1], image.data[start + 2]) + 30
      ) {
        red++
      }
    }
    if (role === active ? red < 7 : red > 3) {
      throw new Error(
        "Show the full card with one red dot. Check glare and screen brightness."
      )
    }
  }
  const target = active === "wearer-first" ? first : second
  if (!widthMm) {
    return target
  }
  return target.map((value) => (value * widthMm) / board.columns) as Vector3
}
