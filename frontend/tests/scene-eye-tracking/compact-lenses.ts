import assert from "node:assert/strict"
import {
  loadRigCv,
  renderBoardPixels,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import {
  detectRigBoard,
  fitRigLens,
  similarLensView,
  type RigBoard,
  type RigView,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision"

const positions = [
  [0, 0],
  [-0.48, 0],
  [0.48, 0],
  [0, 0.47],
  [0, -0.47],
  [-0.45, -0.44],
  [0.45, 0.44],
  [0.45, -0.44],
  [-0.45, 0.44],
]
const rad = Math.PI / 180

// Independently project the printed grid into an ideal lens. The off-axis
// translation is in the camera frame, before the perspective divide.
function corners(board: RigBoard, f: number, x: number, y: number, n: number) {
  const yaw = (n % 2 ? 25 : -21) * rad,
    pitch = (n >= 2 ? 22 : -18) * rad
  const depth = board.role === "scene" ? 100 + n * 7 : 35 + n * 3
  return [
    [-3.5, -2.5],
    [3.5, -2.5],
    [3.5, 2.5],
    [-3.5, 2.5],
  ].flatMap(([a, b]) => {
    const X = a * board.squareMm,
      Y = b * board.squareMm
    const u = X * Math.cos(yaw) + Y * Math.sin(pitch) * Math.sin(yaw)
    const v = Y * Math.cos(pitch)
    const z = depth - X * Math.sin(yaw) + Y * Math.sin(pitch) * Math.cos(yaw)
    return [
      319.5 + (x * 320 * depth + f * u) / z,
      239.5 + (y * 240 * depth + f * v) / z,
    ]
  })
}

export async function compactViews(
  board: RigBoard,
  f: number,
  sharp = require(
    require.resolve("sharp", {
      paths: [require.resolve("../../apps/web/node_modules/next/package.json")],
    })
  )
) {
  const cv = await loadRigCv()
  const size = new cv.Size(640, 480)
  const points = (a: number[]) => cv.matFromArray(4, 1, cv.CV_32FC2, a)
  const source = cv.matFromImageData(
    (await renderBoardPixels(board)) as ImageData
  )
  const base = points([-0.5, -0.5, 699.5, -0.5, 699.5, 499.5, -0.5, 499.5])
  const poses: RigView[] = []
  const frame = new cv.Mat()
  try {
    for (const [x, y] of positions) {
      for (const n of [0, 1, 2, 3]) {
        const out = points(corners(board, f, x, y, n))
        const matrix = cv.getPerspectiveTransform(base, out)
        try {
          cv.warpPerspective(
            source,
            frame,
            matrix,
            size,
            cv.INTER_LINEAR,
            cv.BORDER_CONSTANT,
            new cv.Scalar(255, 255, 255, 255)
          )
        } finally {
          out.delete()
          matrix.delete()
        }
        const buf = await sharp(Buffer.from(frame.data), {
          raw: { width: 640, height: 480, channels: 4 },
        })
          .blur(0.65)
          .jpeg({ quality: 78 })
          .toBuffer()
        const data = new Uint8ClampedArray(
          await sharp(buf).ensureAlpha().raw().toBuffer()
        )
        const view = await detectRigBoard(
          { width: 640, height: 480, data } as ImageData,
          board
        ).catch(() => null)
        if (view && !poses.some((prior) => similarLensView(view, prior)))
          poses.push(view)
      }
    }
  } finally {
    frame.delete()
    base.delete()
    source.delete()
  }
  return poses
}

export async function estimateCompactLens(board: RigBoard, f: number) {
  const poses = await compactViews(board, f)
  const { lens, checkRms } = await fitRigLens(poses, board)
  console.log(
    board.role,
    poses.length,
    "distinct views, held-out RMS px",
    checkRms.toFixed(3)
  )
  assert.ok(poses.length >= 24 && checkRms < 1)
  assert.ok(
    Math.abs(lens.fx - f) < f * 0.02 && Math.abs(lens.fy - f) < f * 0.02
  )
  return lens
}
