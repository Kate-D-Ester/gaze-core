import type { Vector3 } from "../eye-tracking/eye-tracking.types"
import {
  detectRigBoard,
  loadRigCv,
  renderBoardPixels,
  solveBoardPose,
} from "./rig-vision-cv"
import { angle, projectRigPoint, transform } from "./rig-vision-geometry"
import type { RigBoard, RigLens, RigPose } from "./rig-vision.types"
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
  const { data, width, height } = await renderScreenPixels(active)
  return new ImageData(data, width, height)
}

export async function renderScreenPixels(active: WearerDot) {
  const image = await renderBoardPixels(board)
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

// The active dot has a white center and outer ring on a black square.
// The inactive target has only a smaller gray ring. In a monochrome feed
// check that radial pattern in the projected plane so a stale dot cannot pass.
function dotEvidence(
  image: ImageData,
  lens: RigLens,
  pose: RigPose,
  center: Vector3
) {
  function sample(radius: number, phase: number) {
    const pixel = projectRigPoint(
      lens,
      transform(pose, [
        center[0] + radius * Math.cos(phase),
        center[1] + radius * Math.sin(phase),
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
    const r = image.data[start]
    const g = image.data[start + 1]
    const b = image.data[start + 2]
    return {
      level: (r + g + b) / 3,
      red: r - Math.max(g, b),
      chroma: Math.max(r, g, b) - Math.min(r, g, b),
    }
  }

  const middle = sample(0, 0).level
  let red = 0
  let matchingShape = 0
  for (let index = 0; index < 12; index++) {
    const phase = (index * Math.PI) / 6
    const core = sample(0.13, phase)
    const rim = sample(0.26, phase)
    const background = sample(0.39, phase)
    if (core.red > 30) {
      red++
    }
    if (middle < background.level + 6 || rim.level < core.level + 6) {
      continue
    }
    // A dim red annulus can retain its hue below the normal color threshold.
    const dimRed = core.red >= 12 && core.red >= core.level * 0.65
    const gray = core.chroma <= 8 && core.level >= background.level + 6
    // Thresholded sensors can turn the entire red annulus black.
    const binary =
      core.chroma <= 8 &&
      core.level < 20 &&
      middle > 200 &&
      rim.level > 200 &&
      background.level < 20
    if (core.red > 30 || dimRed || gray || binary) {
      matchingShape++
    }
  }
  return { red, matchingShape }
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
    const { red, matchingShape } = dotEvidence(image, lens, pose, center)
    const visible = (red >= 7 && matchingShape >= 5) || matchingShape >= 9
    const duplicate = red > 3 || matchingShape > 3
    if (role === active ? !visible : duplicate) {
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
