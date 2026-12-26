import type { Active } from "./rig-vision.types"
import type { Vector3 } from "../eye-tracking/eye-tracking.types"
import { dot } from "../eye-tracking/geometry"
import type { RigBoard, RigFace, RigRole, RigView } from "./rig-vision"
import { validateBoard } from "./rig-vision-geometry"
import type {
  BoardUnit,
  BoardSpan,
  FaceEntry,
  WireEyeCard,
  WireFixtureGeometry,
} from "./rig-setup.types"

export function boardSquareMm(
  value: number,
  unit: BoardUnit,
  span: BoardSpan,
  columns: number
) {
  const scale = { mm: 1, cm: 10, in: 25.4 }[unit]
  const divisions = { square: 1, pattern: columns, card: columns + 2 }[span]
  return Number.isFinite(value) && value > 0 ? (value * scale) / divisions : 0
}
export function parseRigPoint(value: string): Vector3 | null {
  const parts = value.trim().split(/\s*,\s*/)
  if (
    parts.length !== 3 ||
    parts.some((p) => !p.trim() || !Number.isFinite(Number(p)))
  ) {
    return null
  }
  return parts.map(Number) as Vector3
}
export function parseRigFace(entry: FaceEntry): RigFace | null {
  const origin = parseRigPoint(entry.origin)
  const xCorner = parseRigPoint(entry.xCorner)
  const yCorner = parseRigPoint(entry.yCorner)
  return origin && xCorner && yCorner ? { origin, xCorner, yCorner } : null
}
export function faceMeasurementIssue(board: RigBoard, face: RigFace | null) {
  if (!(board.squareMm > 0) || !Number.isFinite(board.squareMm)) {
    return "Enter the measured size of this fixture card."
  }
  if (!face) {
    return "Enter all three signed coordinates for each corner."
  }
  const horizontal = face.xCorner.map((n, i) => n - face.origin[i])
  const vertical = face.yCorner.map((n, i) => n - face.origin[i])
  const width = board.columns * board.squareMm
  const height = board.rows * board.squareMm
  for (const [label, expected, edge] of [
    ["width", width, horizontal],
    ["height", height, vertical],
  ] as const) {
    if (
      !Math.hypot(...edge) ||
      Math.abs(Math.hypot(...edge) - expected) > Math.max(0.5, expected * 0.03)
    ) {
      return `Measured ${label} should match the ${expected.toFixed(2)} mm pattern ${label}.`
    }
  }
  if (
    Math.abs(dot(horizontal, vertical)) /
      (Math.hypot(...horizontal) * Math.hypot(...vertical)) >
    0.035
  ) {
    return "The two pattern edges should be perpendicular. Check all three corner coordinates."
  }
  return ""
}
const radians = (degrees: number) => (degrees * Math.PI) / 180

// +Z points along the stem toward the T. +X points right when looking back from the T.
// The printed face has a level O-X edge. Tilt rotates about that edge through the center.
function wireFace(
  board: RigBoard,
  center: Vector3,
  azimuth: number,
  tilt = 0
): RigFace {
  validateBoard(board)
  const halfWidth = (board.columns * board.squareMm) / 2
  const halfHeight = (board.rows * board.squareMm) / 2
  const dx = Math.cos(azimuth) * halfWidth
  const dz = -Math.sin(azimuth) * halfWidth
  const lean = Math.sin(tilt) * halfHeight
  const ux = Math.sin(azimuth) * lean
  const uy = Math.cos(tilt) * halfHeight
  const uz = Math.cos(azimuth) * lean
  const [x, y, z] = center
  return {
    origin: [x - dx + ux, y + uy, z - dz + uz],
    xCorner: [x + dx + ux, y + uy, z + dz + uz],
    yCorner: [x - dx - ux, y - uy, z - dz - uz],
  }
}

export function wireFixtureFaces(
  boards: Record<RigRole, RigBoard>,
  wire: WireFixtureGeometry
): Record<RigRole, RigFace>
export function wireFixtureFaces(
  boards: Active<RigBoard>,
  wire: Pick<WireFixtureGeometry, "scene"> & Partial<WireFixtureGeometry>
): Active<RigFace>
export function wireFixtureFaces(
  boards: Active<RigBoard>,
  wire: Pick<WireFixtureGeometry, "scene"> & Partial<WireFixtureGeometry>
): Active<RigFace> {
  const eye = (role: "left" | "right", input: WireEyeCard) => {
    const {
      distanceMm,
      heightMm,
      angleDeg,
      cameraSide,
      tiltDeg = 0,
      edgeDeg,
    } = input
    if (
      ![distanceMm, heightMm, angleDeg, tiltDeg].every(Number.isFinite) ||
      distanceMm <= 0 ||
      Math.abs(tiltDeg) > 90 ||
      Math.abs(angleDeg) > 180 ||
      !["left", "right", "swivel"].includes(cameraSide)
    ) {
      throw new Error(
        `Enter the ${role} eye branch distance, angle (±180°), height, side and tilt (±90°).`
      )
    }
    const angle = radians(angleDeg)
    // As seen looking along the branch from C, the viewer's left turns
    // toward increasing fixture azimuth.
    let normal = angle + (cameraSide === "left" ? Math.PI / 2 : -Math.PI / 2)
    if (cameraSide === "swivel") {
      if (
        edgeDeg === undefined ||
        !Number.isFinite(edgeDeg) ||
        Math.abs(edgeDeg) > 180
      ) {
        throw new Error(
          `Enter the ${role} card's O to X angle between −180° and +180°.`
        )
      }
      normal = radians(edgeDeg - 90)
    }
    return wireFace(
      boards[role]!,
      [distanceMm * Math.sin(angle), heightMm, distanceMm * Math.cos(angle)],
      normal,
      radians(tiltDeg)
    )
  }
  const { hubToHousingMm, housingToTMm, heightMm, offsetMm = 0 } = wire.scene
  const distanceMm = hubToHousingMm + housingToTMm
  if (
    ![hubToHousingMm, housingToTMm, heightMm, distanceMm, offsetMm].every(
      Number.isFinite
    ) ||
    housingToTMm <= 0 ||
    distanceMm <= 0
  ) {
    throw new Error(
      "Enter both ESP offsets and the card height. The T center must be ahead of C and the front housing edge."
    )
  }
  const faces: Active<RigFace> = {
    // The ESP leg runs along +Z. The card faces back toward the camera,
    // so the printed face's right edge points toward fixture −X.
    scene: wireFace(boards.scene, [offsetMm, heightMm, distanceMm], Math.PI),
  }
  for (const role of ["left", "right"] as const) {
    if (!boards[role]) {
      continue
    }
    const card = wire[role]
    if (!card) {
      throw new Error(`Missing ${role} wire measurements.`)
    }
    faces[role] = eye(role, card)
  }
  return faces
}

/** Typical square edge on the narrower axis, using adjacent visible grid corners. */
export function rigGridSpacingPx(view: RigView, board: RigBoard) {
  const stride = board.columns - 1
  const corners = new Map(view.ids.map((id, i) => [id, view.points[i]]))
  const horizontal: number[] = []
  const vertical: number[] = []
  for (const [id, [x, y]] of corners) {
    const right = id % stride < stride - 1 ? corners.get(id + 1) : undefined
    const below = corners.get(id + stride)
    if (right) {
      horizontal.push(Math.hypot(right[0] - x, right[1] - y))
    }
    if (below) {
      vertical.push(Math.hypot(below[0] - x, below[1] - y))
    }
  }
  if (!horizontal.length || !vertical.length) {
    return null
  }
  const middle = (spans: number[]) => {
    spans.sort((a, b) => a - b)
    const lower = spans[Math.floor((spans.length - 1) / 2)]!
    const upper = spans[Math.floor(spans.length / 2)]!
    return (lower + upper) / 2
  }
  return Math.min(middle(horizontal), middle(vertical))
}

/** Displacement between corresponding ChArUco corners in fractions of the frame diagonal. */
export function viewMovement(a: RigView, b: RigView) {
  if (a.width !== b.width || a.height !== b.height) {
    return Infinity
  }
  const points = new Map(a.ids.map((id, i) => [id, a.points[i]]))
  let sum = 0
  let count = 0
  b.ids.forEach((id, i) => {
    const old = points.get(id)
    if (old) {
      sum += (old[0] - b.points[i][0]) ** 2 + (old[1] - b.points[i][1]) ** 2
      count++
    }
  })
  return count >= 3
    ? Math.sqrt(sum / count) / Math.hypot(a.width, a.height)
    : Infinity
}
