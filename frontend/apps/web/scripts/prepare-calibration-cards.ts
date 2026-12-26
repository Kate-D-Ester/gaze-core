import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { renderBoardPixels } from "../src/features/scene-eye-tracking/rig-vision-cv"
import {
  DEFAULT_SCENE_SQUARE_MM,
  FIXATION_DOT_SQUARE_RATIO,
} from "../src/features/scene-eye-tracking/calibration-card-sizes"

const roles = [
  "left",
  "right",
  "scene",
  "wearer-first",
  "wearer-second",
] as const
type Role = (typeof roles)[number]
const pointsPerMm = 72 / 25.4

function page(body: string, landscape = false) {
  const width = landscape ? 297 : 210
  const height = landscape ? 210 : 297
  const stream = `${pointsPerMm} 0 0 ${pointsPerMm} 0 0 cm\n${body}\n`
  return { width, height, stream }
}

function documentBytes(pages: ReturnType<typeof page>[]) {
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ")
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  for (const { width, height, stream } of pages) {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width * pointsPerMm} ${height * pointsPerMm}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`
    )
  }
  let pdf = "%PDF-1.4\n"
  const offsets = ["0000000000 65535 f \n"]
  for (const [index, object] of objects.entries()) {
    offsets.push(
      `${String(Buffer.byteLength(pdf)).padStart(10, "0")} 00000 n \n`
    )
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const start = Buffer.byteLength(pdf)
  return `${pdf}xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
}

function text(left: number, bottom: number, label: string, size = 3.5) {
  return `BT /F1 ${size} Tf ${left} ${bottom} Td (${label}) Tj ET\n`
}

function trim(left: number, bottom: number, width: number, height: number) {
  return `q 0.5 G 0.15 w [1 1] 0 d ${left} ${bottom} ${width} ${height} re S Q\n`
}

const ruler =
  "0.25 w 14 14 m 64 14 l 14 12 m 14 16 l 64 12 m 64 16 l S\n" +
  text(
    68,
    13,
    "50 mm   /   Print at 100% on A4. Check this length before cutting.",
    3
  )

async function pattern(role: Role) {
  const { data, width, height } = await renderBoardPixels({
    columns: 7,
    rows: 5,
    squareMm: 1,
    role,
  })
  let path = ""
  for (let top = 0; top < height; top += 10) {
    for (let left = 0; left < width; left += 10) {
      if (data[((top + 5) * width + left + 5) * 4] === 0) {
        path += `${left / 100} ${(height - top - 10) / 100} .1 .1 re `
      }
    }
  }
  return path + "f\n"
}

export async function prepareCalibrationCards(directory: string) {
  await mkdir(directory, { recursive: true })
  const patterns = new Map<Role, string>()
  for (const role of roles) {
    patterns.set(role, await pattern(role))
  }
  function grid(role: Role, left: number, bottom: number, square: number) {
    let marks = ""
    if (role.startsWith("wearer")) {
      marks = `0.88 0.08 0.08 RG 1 J ${FIXATION_DOT_SQUARE_RATIO} w 3.5 2.5 m 3.5 2.5 l S\n`
    } else if (square <= DEFAULT_SCENE_SQUARE_MM) {
      marks =
        text(-0.75, 5.2, "O", 0.4) +
        text(7.25, 5.2, "X", 0.4) +
        text(-0.75, -0.55, "Y", 0.4)
    }
    return `q ${square} 0 0 ${square} ${left} ${bottom} cm\n${patterns.get(role)}${marks}Q\n`
  }
  function card(role: Role, left: number, bottom: number, square: number) {
    return (
      trim(left, bottom, 9 * square, 7 * square) +
      grid(role, left + square, bottom + square, square)
    )
  }
  let compact =
    text(14, 278, "GazeCore   /   Compact Y-fixture", 7) +
    text(
      14,
      267,
      "Cut one card per row. Keep the white border. Measure the seven squares from O to X."
    )
  for (const [index, role] of (["left", "right", "scene"] as const).entries()) {
    const top = 240 - index * 59
    compact += text(
      14,
      top,
      role === "scene" ? "Scene camera / ESP" : `${role} eye camera`,
      5
    )
    let left = 14
    for (const square of role === "scene" ? [4, 6, 8] : [2, 3, 4]) {
      const bottom = top - 13 - 7 * square
      compact +=
        card(role, left, bottom, square) +
        text(left, bottom - 6, `${square} mm / ${7 * square} mm grid`, 3)
      left += role === "scene" ? square * 9 + 8 : 53
    }
  }
  const full = roles.map((role) => {
    const eye = role === "left" || role === "right"
    const sizes = eye ? [3, 4, 6] : [DEFAULT_SCENE_SQUARE_MM]
    let body = text(
      14,
      eye ? 275 : 198,
      `GazeCore   /   ${role}   /   Cut on dashed edges`,
      5
    )
    for (const [index, square] of sizes.entries()) {
      const bottom = eye ? 215 - index * 70 : 17
      body += card(role, eye ? 18 : 36, bottom, square)
      if (eye) {
        body += text(18, bottom - 8, `${square} mm squares`)
      }
    }
    return page(body + ruler, !eye)
  })
  const wide = roles.slice(2).flatMap((role) => {
    const tiles = []
    for (const top of [true, false]) {
      for (const left of [true, false]) {
        const title = `${role}   /   ${top ? "Top" : "Bottom"} ${left ? "left" : "right"}   /   Print at 100%. Trim and join edges. Grid width 476 mm.`
        const width = left ? 279 : 217
        const height = top ? 187 : 173
        const tile =
          `q 9 10 ${width} ${height} re W n\n` +
          grid(role, left ? 19 : -260, top ? -153 : 20, 68) +
          "Q\n"
        tiles.push(
          page(text(9, 200, title) + tile + trim(9, 10, width, height), true)
        )
      }
    }
    return tiles
  })
  for (const [name, pages] of [
    ["compact-fixture-cards", [page(compact + ruler)]],
    ["calibration-cards", full],
    ["wide-camera-targets", wide],
  ] as const) {
    await Bun.write(
      join(directory, `gazecore-${name}.pdf`),
      documentBytes([...pages])
    )
  }
}
