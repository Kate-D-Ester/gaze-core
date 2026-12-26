import type { Vector3 } from "../eye-tracking/eye-tracking.types"
import { normalize } from "../eye-tracking/geometry"
import {
  calibrateViews,
  centerOfView,
  errorLimitPx,
  loadRigCv,
  reprojection,
  solveBoardPose,
  validateView,
} from "./rig-vision-cv"
import {
  axes,
  cross,
  compose,
  fixtureFromBoard,
  inverse,
  projectRigPoint,
  hasUsableLensField,
  sub,
  transform,
  validLens,
} from "./rig-vision-geometry"
import type {
  Active,
  Observed,
  StereoAlignment,
  RigAlignment,
  ByRole,
  EyePoses,
  RigRole,
  RigBoard,
  RigFace,
  RigLens,
  RigPose,
  RigView,
} from "./rig-vision.types"

export { detectRigBoard, renderRigBoard } from "./rig-vision-cv"
export { projectRigPoint, rigPixelRay } from "./rig-vision-geometry"
export type {
  RigBoard,
  RigFace,
  RigLens,
  RigPose,
  RigRole,
  RigView,
} from "./rig-vision.types"

const eyeRoles = ["left", "right"] as const

const span = (xs: number[]) => Math.max(...xs) - Math.min(...xs)

export async function locateRigTarget(
  view: RigView,
  board: RigBoard,
  lens: RigLens
): Promise<Vector3> {
  const { pose } = solveBoardPose(await loadRigCv(), view, board, lens)
  const center = transform(pose, [
    (board.columns * board.squareMm) / 2,
    (board.rows * board.squareMm) / 2,
    0,
  ])
  const pixel = projectRigPoint(lens, center)
  if (
    !pixel ||
    pixel[0] < 0 ||
    pixel[0] >= lens.width ||
    pixel[1] < 0 ||
    pixel[1] >= lens.height
  ) {
    throw new Error(
      "Bring the center fixation dot into the scene camera image."
    )
  }
  return center
}

// Reject a static board sampled over multiple frames, including partial occlusions.
export function similarLensView(a: RigView, b: RigView) {
  const previous = new Map(a.ids.map((id, i) => [id, a.points[i]]))
  let squared = 0
  let count = 0
  for (const [i, id] of b.ids.entries()) {
    const p = previous.get(id)
    if (p) {
      squared += (b.points[i][0] - p[0]) ** 2 + (b.points[i][1] - p[1]) ** 2
      count++
    }
  }
  return (
    count >= 4 &&
    Math.sqrt(squared / count) <
      Math.max(4, 0.012 * Math.hypot(a.width, a.height))
  )
}

export function missingSceneRegions(views: RigView[]) {
  const missing = new Set([
    "center",
    "left",
    "right",
    "top",
    "bottom",
    "top left",
    "top right",
    "bottom left",
    "bottom right",
  ])
  for (const view of views) {
    for (const [pixelX, pixelY] of view.points) {
      const horizontal = pixelX / view.width - 0.5
      const vertical = pixelY / view.height - 0.5
      if (Math.max(Math.abs(horizontal), Math.abs(vertical)) < 0.15) {
        missing.delete("center")
      }
      if (Math.abs(horizontal) >= 0.3 && Math.abs(vertical) < 0.2) {
        missing.delete(horizontal < 0 ? "left" : "right")
      }
      if (Math.abs(vertical) >= 0.3 && Math.abs(horizontal) < 0.2) {
        missing.delete(vertical < 0 ? "top" : "bottom")
      }
      if (Math.min(Math.abs(horizontal), Math.abs(vertical)) >= 0.25) {
        missing.delete(
          `${vertical < 0 ? "top" : "bottom"} ${horizontal < 0 ? "left" : "right"}`
        )
      }
    }
  }
  return [...missing]
}

function splitLensViews(views: RigView[], scene: boolean) {
  const everyFifth = views.filter((_, index) => index % 5 === 4)
  if (!scene) {
    return {
      training: views.filter((_, index) => index % 5 !== 4),
      checking: everyFifth,
    }
  }
  const missing = missingSceneRegions(views)
  if (missing.length) {
    throw new Error(
      `Add tilted views covering the ${missing.join(", ")} of the scene image.`
    )
  }
  const atEdge = (view: RigView) =>
    view.points.some(
      ([pixelX, pixelY]) =>
        Math.max(
          Math.abs(pixelX / view.width - 0.5),
          Math.abs(pixelY / view.height - 0.5)
        ) >= 0.3
    )
  const candidates = [...new Set([...everyFifth, ...views])]
  const firstEdge = candidates.find(
    (view) =>
      atEdge(view) &&
      !missingSceneRegions(views.filter((other) => other !== view)).length
  )
  if (!firstEdge) {
    throw new Error(
      "Add another tilted view near the edge for the independent lens check."
    )
  }
  let training = views.filter((view) => view !== firstEdge)
  const checking = [firstEdge]
  for (const view of candidates) {
    if (view === firstEdge) {
      continue
    }
    const others = training.filter((candidate) => candidate !== view)
    if (missingSceneRegions(others).length) {
      continue
    }
    training = others
    checking.push(view)
    if (checking.length === everyFifth.length) {
      return { training, checking }
    }
  }
  throw new Error(
    "Add more tilted views near the edges for the independent lens check."
  )
}

export async function fitRigLens(views: RigView[], board: RigBoard) {
  if (views.length < 10) {
    throw new Error(
      "Capture at least ten sharp board views with different positions and tilts."
    )
  }
  const { width, height } = views[0]
  const distinct: RigView[] = []
  for (const view of views) {
    validateView(view, board)
    if (view.width !== width || view.height !== height) {
      throw new Error("Lens captures must all use the same camera resolution.")
    }
    if (!distinct.some((prior) => similarLensView(prior, view))) {
      distinct.push(view)
    }
  }
  if (distinct.length < 10) {
    throw new Error(
      `Only ${distinct.length} distinct board views. Move or tilt the board for each of the ten captures.`
    )
  }
  const { training, checking } = splitLensViews(
    distinct,
    board.role === "scene"
  )
  const centers = training.map(centerOfView)
  const points = training.flatMap((v) => v.points)
  if (
    span(centers.map((p) => p[0])) < width * 0.1 ||
    span(centers.map((p) => p[1])) < height * 0.1 ||
    span(points.map((p) => p[0])) < width * 0.4 ||
    span(points.map((p) => p[1])) < height * 0.35
  ) {
    throw new Error(
      "Move the board across the center, edges and corners of the image, then capture again."
    )
  }
  const cv = await loadRigCv()
  const { lens, rms, worst } = calibrateViews(cv, training, board)
  const limit = errorLimitPx(lens)
  if (
    !validLens(lens) ||
    !(rms <= limit && worst <= 1.5 * limit) ||
    !(
      lens.fx > width * 0.1 &&
      lens.fx < width * 10 &&
      lens.fy > height * 0.1 &&
      lens.fy < height * 10 &&
      lens.cx > 0 &&
      lens.cx < width &&
      lens.cy > 0 &&
      lens.cy < height
    ) ||
    !hasUsableLensField(lens)
  ) {
    throw new Error(
      "Lens measurements are unstable. Fill different parts of the image and tilt the board around both axes."
    )
  }
  const normals = training
    .map((v) => solveBoardPose(cv, v, board, lens).pose.rotation)
    .map((r) => [r[2], r[5]])
  const [x0, y0] = normals[0]
  // Independent variation in both components of the board normal constrains planar calibration.
  const tiltArea = Math.max(
    ...normals.flatMap(([x, y]) =>
      normals.map(([u, v]) =>
        Math.abs((x - x0) * (v - y0) - (u - x0) * (y - y0))
      )
    )
  )
  if (tiltArea < 0.025) {
    throw new Error(
      "Tilt the board horizontally and vertically by 15–35 degrees across several captures."
    )
  }
  let checkSum = 0
  let count = 0
  for (const view of checking) {
    const { error } = solveBoardPose(cv, view, board, lens)
    checkSum += error.sum
    count += error.count
  }
  return { lens, rms, checkRms: Math.sqrt(checkSum / count) }
}

function poseAngle(a: RigPose, b: RigPose) {
  // trace(A transpose B) is the sum of pairwise products of corresponding entries.
  const trace = a.rotation.reduce((acc, v, i) => acc + v * b.rotation[i], 0)
  return Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2)))
}
function meanPose(poses: RigPose[]): RigPose {
  const avg = (values: number[]) =>
    values.reduce((a, b) => a + b, 0) / values.length
  const translation = [0, 1, 2].map((i) =>
    avg(poses.map((p) => p.translation[i]))
  ) as Vector3
  const axis = (i: number): Vector3 =>
    [0, 3, 6].map((j) => avg(poses.map((p) => p.rotation[i + j]))) as Vector3
  const x = normalize(axis(0))!
  const y = axis(1)
  const z = normalize(cross(x, y))!
  const v = cross(z, x)
  return { translation, rotation: axes(x, v, z) }
}
// Keep the complete binocular return type for the existing three-camera callers.
export function fitRigAlignment(
  captures: ByRole<RigView>[],
  boards: ByRole<RigBoard>,
  faces: ByRole<RigFace>,
  lenses: ByRole<RigLens>
): Promise<StereoAlignment>
export function fitRigAlignment(
  captures: Active<RigView>[],
  boards: Active<RigBoard>,
  faces: Active<RigFace>,
  lenses: Active<RigLens>
): Promise<RigAlignment>
export async function fitRigAlignment(
  captures: Active<RigView>[],
  boards: Active<RigBoard>,
  faces: Active<RigFace>,
  lenses: Active<RigLens>
) {
  if (captures.length < 4) {
    throw new Error(
      "Capture at least four synchronized fixture views from different positions."
    )
  }
  const eyes = eyeRoles.filter((role) => boards[role])
  if (!eyes.length) {
    throw new Error("Select at least one eye camera.")
  }
  const allRoles: RigRole[] = ["scene", ...eyes]
  const placements: Partial<ByRole<RigPose>> = {}
  for (const role of allRoles) {
    const face = faces[role]
    if (!face || !lenses[role]) {
      throw new Error(`Missing ${role} calibration.`)
    }
    placements[role] = fixtureFromBoard(face, boards[role]!)
  }
  const cv = await loadRigCv()
  const observed: Observed[] = []
  let firstFailure = ""
  for (const view of captures) {
    try {
      function solveCamera(role: RigRole) {
        const capture = view[role]
        if (!capture) {
          throw new Error(`Missing ${role} view.`)
        }
        const { pose } = solveBoardPose(
          cv,
          capture,
          boards[role]!,
          lenses[role]!
        )
        return compose(pose, inverse(placements[role]!))
      }
      const cameraFromFixture: Active<RigPose> = { scene: solveCamera("scene") }
      const sceneFromEye: Partial<EyePoses> = {}
      for (const role of eyes) {
        const pose = solveCamera(role)
        cameraFromFixture[role] = pose
        sceneFromEye[role] = compose(cameraFromFixture.scene, inverse(pose))
      }
      observed.push({ view, cameraFromFixture, sceneFromEye })
    } catch (e) {
      firstFailure ||=
        e instanceof Error ? e.message : "The board pose could not be solved."
    }
  }
  const required = Math.max(3, Math.ceil(captures.length * 0.7))
  if (observed.length < required) {
    throw new Error(firstFailure || "Too few clear simultaneous fixture views.")
  }
  function check(poses: Partial<EyePoses>, sample: Observed) {
    // A distant, front-facing scene board can have high tilt uncertainty even at
    // subpixel corner precision. Try each measured anchor and require one common
    // fixture pose to explain the pixels in all active cameras.
    let best = { sum: Infinity, count: 0, maxRatio: Infinity }
    const eyeFromScene: Partial<EyePoses> = {}
    for (const role of eyes) {
      eyeFromScene[role] = inverse(poses[role]!)
    }
    for (const anchor of allRoles) {
      const sceneFromFixture =
        anchor === "scene"
          ? sample.cameraFromFixture.scene
          : compose(poses[anchor]!, sample.cameraFromFixture[anchor]!)
      let sum = 0
      let count = 0
      let maxRatio = 0
      for (const role of allRoles) {
        const sceneFromBoard = compose(sceneFromFixture, placements[role]!)
        const cameraFromBoard =
          role === "scene"
            ? sceneFromBoard
            : compose(eyeFromScene[role]!, sceneFromBoard)
        const error = reprojection(
          sample.view[role]!,
          boards[role]!,
          lenses[role]!,
          cameraFromBoard
        )
        sum += error.sum
        count += error.count
        const limit = errorLimitPx(lenses[role]!)
        maxRatio = Math.max(
          maxRatio,
          error.rms / (limit * 1.5),
          error.worst / (limit * 4)
        )
      }
      if (maxRatio < best.maxRatio) {
        best = { sum, count, maxRatio }
      }
    }
    return best
  }
  // Use a single consensus set across all active cameras.
  let inliers: Observed[] = []
  let bestSum = Infinity
  for (const candidate of observed) {
    let sum = 0
    const group = observed.filter((other) => {
      if (
        eyes.some(
          (role) =>
            poseAngle(
              candidate.sceneFromEye[role]!,
              other.sceneFromEye[role]!
            ) > 0.07 ||
            Math.hypot(
              ...sub(
                candidate.sceneFromEye[role]!.translation,
                other.sceneFromEye[role]!.translation
              )
            ) > 12
        )
      ) {
        return false
      }
      const error = check(candidate.sceneFromEye, other)
      if (error.maxRatio > 1) {
        return false
      }
      sum += error.sum
      return true
    })
    if (
      group.length > inliers.length ||
      (group.length === inliers.length && sum < bestSum)
    ) {
      inliers = group
      bestSum = sum
    }
  }
  if (inliers.length < required) {
    throw new Error(
      "Fixture transforms disagree across views. Check measured face placements, synchronization and camera mounts."
    )
  }
  const distinct: RigPose[] = []
  for (const sample of inliers) {
    const p = sample.cameraFromFixture.scene
    if (
      !distinct.some(
        (q) =>
          poseAngle(p, q) < 0.07 &&
          Math.hypot(...sub(p.translation, q.translation)) < 8
      )
    ) {
      distinct.push(p)
    }
  }
  if (distinct.length < 3) {
    throw new Error(
      "Move or tilt the entire fixture between captures to verify the alignment in at least three distinct poses."
    )
  }
  const result: Partial<EyePoses> = {}
  for (const role of eyes) {
    result[role] = meanPose(inliers.map((v) => v.sceneFromEye[role]!))
  }
  let sum = 0
  let count = 0
  for (const sample of inliers) {
    const error = check(result, sample)
    if (!(error.maxRatio <= 1)) {
      throw new Error(
        "The fitted camera alignment has too much cross-view reprojection error. Repeat the fixture captures."
      )
    }
    sum += error.sum
    count += error.count
  }
  return { ...result, rms: Math.sqrt(sum / count) }
}
