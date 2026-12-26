import type {
  Point,
  Vector3,
} from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"
import {
  dot,
  normalize,
  transformRay,
} from "../../../frontend/apps/web/src/features/eye-tracking/geometry"
import type { Ray3D } from "../../../frontend/apps/web/src/features/eye-tracking/geometry.types"
import {
  projectRigPoint,
  rigPixelRay,
  sub,
} from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import type { RigLens } from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision.types"
import type {
  EyeSide,
  SceneFrame,
  SceneHold,
  ScenePrediction,
  SceneDepthCheck,
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"
import type { Correction, Hardware, SceneModel, Wearer } from "./solve.types"
import {
  angle,
  MAX_DEPTH_MM,
  MAX_RELATIVE_DEPTH_ERROR,
  MIN_DEPTH_MM,
  resolvesDepth,
  triangulate,
  vergence,
} from "./stereo"

export type { Hardware, Wearer } from "./solve.types"

const DEG = 180 / Math.PI
const GOAL_DEGREES = 0.5
// Reserve half the angular budget per eye when their captures differ in time.
const STEREO_TIMING_BUDGET = GOAL_DEGREES / 2
const MAX_OFFSET_DEGREES = 18

type Rays = Partial<Record<EyeSide, Ray3D>>
type Hold = { target: Vector3; pixel: Point; captures: Rays[] }

function eyes({ mode }: Hardware): EyeSide[] {
  return mode === "both" ? ["left", "right"] : [mode]
}

function times(hardware: Hardware, frame: SceneFrame) {
  return [frame.scene.time, ...eyes(hardware).map((side) => frame[side]!.time)]
}

function readFrame(hardware: Hardware, frame: SceneFrame): Rays | string {
  const { width, height } = hardware.lenses.scene
  if (frame.scene.width !== width || frame.scene.height !== height) {
    return "Use the calibrated scene camera resolution."
  }
  if (
    !Number.isSafeInteger(frame.seq) ||
    frame.seq < 0 ||
    !Number.isFinite(frame.now)
  ) {
    return "Invalid frame sequence or clock."
  }
  const rays: Rays = {}
  for (const side of eyes(hardware)) {
    const eye = frame[side]
    const pose = hardware.poses[side]
    if (!eye || !pose || !(eye.confidence >= 0.7 && eye.confidence <= 1)) {
      return `Restore tracking for the ${side} eye.`
    }
    const ray = transformRay(eye, pose)
    if (!ray || !(ray.direction[2] > 0) || !ray.origin.every(Number.isFinite)) {
      return `Invalid ${side} eye ray or camera pose.`
    }
    rays[side] = ray
  }
  const stamps = times(hardware, frame)
  if (
    stamps.some(
      (t) =>
        !Number.isFinite(t) || t < 0 || t > frame.now || frame.now - t > 250
    ) ||
    Math.max(...stamps) - Math.min(...stamps) > 100
  ) {
    return "Use fresh synchronized camera frames."
  }
  return rays
}

export function assertFrame(hardware: Hardware, frame: SceneFrame): void {
  const rays = readFrame(hardware, frame)
  if (typeof rays === "string") throw new Error(rays)
}

function inside(lens: RigLens, [x, y]: Point) {
  return x >= 0 && y >= 0 && x < lens.width && y < lens.height
}

function workingPlane(hardware: Hardware, holds: SceneHold[], wearer?: Wearer) {
  const plane = holds[0]?.planeMm ?? wearer?.planeMm
  if (holds.some((h) => h.planeMm !== undefined && h.planeMm !== plane)) {
    throw new Error("Choose one working plane for the whole check.")
  }
  if (plane === undefined) return
  if (hardware.mode === "both" || holds.some((h) => h.depthMm !== undefined)) {
    throw new Error("Use a fixed plane only for a single eye.")
  }
  if (wearer && wearer.planeMm === undefined) {
    throw new Error("Select New fit to use a measured working plane.")
  }
  if (!(plane >= MIN_DEPTH_MM && plane <= MAX_DEPTH_MM)) {
    throw new Error("Enter a working plane between 80 and 10000 mm.")
  }
  return plane
}

function prepare(
  hardware: Hardware,
  holds: SceneHold[],
  depth: boolean,
  planeMm?: number
) {
  const lens = hardware.lenses.scene
  const result: Hold[] = []
  let previous: SceneFrame | undefined
  for (const { pixel, depthMm, frames } of holds) {
    const ray = rigPixelRay(lens, pixel)
    if (!ray || !inside(lens, pixel))
      throw new Error("Select a target inside the native scene image.")
    let target = ray
    if (depth || planeMm !== undefined) {
      const z = planeMm ?? depthMm
      if (z === undefined || !(z >= MIN_DEPTH_MM && z <= MAX_DEPTH_MM)) {
        throw new Error(
          "Provide axial depth from 80 to 10000 mm for every stereo target."
        )
      }
      // Axial depth is scene Z, not the distance along the unit bearing.
      target = [(ray[0] * z) / ray[2], (ray[1] * z) / ray[2], z]
    }
    if (frames.length < 8)
      throw new Error("Capture at least eight frames per hold.")
    const captures = frames.map((frame, index) => {
      const rays = readFrame(hardware, frame)
      if (typeof rays === "string") throw new Error(rays)
      if (previous) {
        const prior = times(hardware, previous)
        const gaps = times(hardware, frame).map((t, i) => t - prior[i])
        if (
          frame.seq <= previous.seq ||
          frame.now < previous.now ||
          gaps.some((g) => g <= 0 || (index > 0 && g > 350))
        ) {
          throw new Error(
            "Capture distinct, ordered frames without gaps over 350 ms during each hold."
          )
        }
      }
      previous = frame
      return rays
    })
    const start = Math.max(...times(hardware, frames[0]))
    const end = Math.min(...times(hardware, frames[frames.length - 1]))
    if (end - start < 720)
      throw new Error("Hold steady for at least 720 ms on all cameras.")
    for (const prior of result) {
      if (angle(prior.target, target) >= 2) continue
      // A near and a far object can occupy exactly the same scene pixel.
      // Compare both target depths from the same pair of eye origins.
      if (
        depth &&
        captures.every(
          ({ left, right }) =>
            left &&
            right &&
            Math.abs(
              vergence(prior.target, left, right) -
                vergence(target, left, right)
            ) >= 2
        )
      )
        continue
      throw new Error(
        "Separate targets by at least 2° in direction or stereo convergence."
      )
    }
    result.push({ target, pixel, captures })
  }
  return result
}

function angles([x, y, z]: Vector3): Point {
  return [DEG * Math.atan2(x, z), DEG * Math.atan2(y, Math.hypot(x, z))]
}

function expected(target: Vector3, ray: Ray3D, depth: boolean) {
  return depth ? sub(target, ray.origin) : target
}

function median(numbers: number[]) {
  numbers.sort((a, b) => a - b)
  const mid = Math.floor(numbers.length / 2)
  return (numbers[mid] + numbers[numbers.length - 1 - mid]) / 2
}

function center(points: Point[]): Point {
  return [median(points.map((p) => p[0])), median(points.map((p) => p[1]))]
}

function fitEye(training: Hold[], side: EyeSide, depth: boolean): Correction {
  // Each target gets one vote regardless of frame rate or hold duration.
  const observations = training.map(({ captures, target }) => {
    const measured: Point[] = []
    const offsets: Point[] = []
    for (const rays of captures) {
      const ray = rays[side]!
      const desired = expected(target, ray, depth)
      if (
        desired[2] <= 0 ||
        angle(desired, ray.direction) > MAX_OFFSET_DEGREES
      ) {
        throw new Error(`Check ${side} eye alignment and fixation.`)
      }
      const [u, v] = angles(desired)
      const [x, y] = angles(ray.direction)
      measured.push([x, y])
      offsets.push([u - x, v - y])
    }
    return { measured: center(measured), offset: center(offsets) }
  })
  const offsets = observations.map((o) => o.offset)
  const constant = { offsetDegrees: center(offsets) }
  if (observations.length < 3) return constant

  // Fit residual gain and cross-axis coupling only with support in both
  // dimensions. Centering reduces each least-squares solve to a 2x2 system.
  function mean(points: Point[]): Point {
    return [0, 1].map(
      (i) => points.reduce((sum, p) => sum + p[i], 0) / points.length
    ) as Point
  }
  const centerDegrees = mean(observations.map((o) => o.measured))
  const offsetDegrees = mean(offsets)
  const x = observations.map((o) => o.measured[0] - centerDegrees[0])
  const y = observations.map((o) => o.measured[1] - centerDegrees[1])
  const xx = dot(x, x)
  const xy = dot(x, y)
  const yy = dot(y, y)
  const determinant = xx * yy - xy * xy
  // Require at least 2 degrees RMS along the least sampled principal axis.
  const minorVariance =
    (xx + yy - Math.hypot(xx - yy, 2 * xy)) / (2 * observations.length)
  if (minorVariance < 4) return constant
  function slopes(axis: number): Point {
    const residual = offsets.map((p) => p[axis] - offsetDegrees[axis])
    const dx = dot(x, residual)
    const dy = dot(y, residual)
    return [
      (yy * dx - xy * dy) / determinant,
      (xx * dy - xy * dx) / determinant,
    ]
  }
  const yaw = slopes(0)
  const elevation = slopes(1)
  if (Math.hypot(...yaw, ...elevation) > 0.25) {
    throw new Error(
      `Unstable ${side} eye correction. Check alignment and repeat calibration.`
    )
  }
  return { offsetDegrees, affine: { centerDegrees, yaw, elevation } }
}

function correct(
  ray: Ray3D,
  { offsetDegrees, affine }: Correction
): Ray3D | null {
  const [x, y] = angles(ray.direction)
  let yaw = x + offsetDegrees[0]
  let elevation = y + offsetDegrees[1]
  if (affine) {
    const delta = [x - affine.centerDegrees[0], y - affine.centerDegrees[1]]
    yaw += dot(affine.yaw, delta)
    elevation += dot(affine.elevation, delta)
  }
  if (Math.abs(yaw) >= 90 || Math.abs(elevation) >= 90) return null
  const a = yaw / DEG
  const b = elevation / DEG
  const direction: Vector3 = [
    Math.sin(a) * Math.cos(b),
    Math.sin(b),
    Math.cos(a) * Math.cos(b),
  ]
  if (angle(ray.direction, direction) > MAX_OFFSET_DEGREES) return null
  return { origin: ray.origin, direction }
}

function directionOnly(rays: Rays): Vector3 | null {
  const { left, right } = rays
  if (!left || !right) return (left ?? right)?.direction ?? null
  const a = left.direction
  const b = right.direction
  if (angle(a, b) > 10 || Math.abs(angles(a)[1] - angles(b)[1]) > 3) return null
  return normalize([a[0] + b[0], a[1] + b[1], a[2] + b[2]])
}

function intersectPlane(ray: Ray3D, z: number): Vector3 | null {
  const { origin, direction } = ray
  if (direction[2] <= 0 || z <= origin[2]) return null
  const travel = (z - origin[2]) / direction[2]
  return [
    origin[0] + travel * direction[0],
    origin[1] + travel * direction[1],
    z,
  ]
}

function project(hardware: Hardware, model: SceneModel, raw: Rays) {
  const rays: Rays = {}
  for (const side of eyes(hardware)) {
    const correction = model.corrections[side]
    if (!correction) return null
    const ray = correct(raw[side]!, correction)
    if (!ray) return null
    rays[side] = ray
  }
  const hit =
    model.depth && rays.left && rays.right
      ? triangulate(rays.left, rays.right)
      : null
  let point: Vector3 | null | undefined
  if (model.depth) point = hit?.point
  else if (model.planeMm !== undefined && hardware.mode !== "both") {
    point = intersectPlane(rays[hardware.mode]!, model.planeMm)
  } else point = directionOnly(rays)
  if (!point) return null
  const lens = hardware.lenses.scene
  const pixel = projectRigPoint(lens, point)
  if (!pixel || !inside(lens, pixel)) return null
  return { point, pixel, rays, hit }
}

// An eye can still be on the previous fixation even when all timestamps
// pass the freshness check. Estimate angular travel over the capture skew,
// using only successive measurements from this stream and the same eye.
function motionDuringCapture(
  hardware: Hardware,
  frame: SceneFrame,
  previous?: SceneFrame
) {
  if (!previous) return 0
  const stamps = times(hardware, frame)
  const skew = Math.max(...stamps) - Math.min(...stamps)
  if (!skew) return 0
  let motion = 0
  let minimum = Infinity
  let maximum = 0
  for (const side of eyes(hardware)) {
    const prior = previous[side]
    const current = frame[side]!
    if (!prior || current.time <= prior.time) continue
    const turn = angle(prior.direction, current.direction)
    const fraction = Math.min(1, skew / (current.time - prior.time))
    motion = Math.max(motion, turn * fraction)
    minimum = Math.min(minimum, turn)
    maximum = Math.max(maximum, turn)
  }
  // A step between exposures can be much faster than the average rate.
  // A single large jump while the other eye is still can look like a
  // perfectly valid intermediate depth. Wait for another observation.
  if (
    hardware.mode === "both" &&
    frame.left!.time !== frame.right!.time &&
    minimum < STEREO_TIMING_BUDGET &&
    maximum - minimum > STEREO_TIMING_BUDGET
  )
    return maximum
  return motion
}

export function projectScene(
  hardware: Hardware,
  wearer: Wearer,
  frame: SceneFrame,
  checkVergenceDegrees = 0,
  previous?: SceneFrame
): ScenePrediction {
  const rays = readFrame(hardware, frame)
  if (typeof rays === "string") {
    return { seq: frame.seq, pixel: null, depthMm: null, reason: rays }
  }
  const motion = motionDuringCapture(hardware, frame, previous)
  const timingBudget =
    hardware.mode === "both" ? STEREO_TIMING_BUDGET : GOAL_DEGREES
  if (motion > timingBudget) {
    return {
      seq: frame.seq,
      pixel: null,
      depthMm: null,
      reason: "Camera timing is uncertain during this movement.",
    }
  }
  const result = project(hardware, wearer, rays)
  if (!result)
    return {
      seq: frame.seq,
      pixel: null,
      depthMm: null,
      reason: "Gaze is outside the scene or the rays do not agree.",
    }
  if (result.hit) {
    const { left, right } = wearer.eyeWorstDegrees
    const limit =
      wearer.vergenceWorstDegrees ?? (left ?? Infinity) + (right ?? Infinity)
    // A fresh check can only make the stored depth criterion stricter.
    // Mirrored mounts can bias both pupils towards the nose. Their
    // disparity errors add even when the direction errors cancel.
    const resolution =
      (frame.left?.resolutionDegrees ?? 0) +
      (frame.right?.resolutionDegrees ?? 0)
    if (
      !resolvesDepth(
        result.hit,
        Math.max(limit, checkVergenceDegrees, resolution, motion)
      )
    ) {
      return {
        seq: frame.seq,
        pixel: result.pixel,
        depthMm: null,
        reason: "Depth uncertain at this distance.",
      }
    }
  }
  return {
    seq: frame.seq,
    pixel: result.pixel,
    depthMm: wearer.depth ? result.point[2] : null,
  }
}

// Never trim or average away a miss. Apply the same checks to training
// holds for stability, but only report accuracy from the independent hold.
function measure(hardware: Hardware, model: SceneModel, hold: Hold): Wearer {
  const { target, captures, pixel } = hold
  let angularSquared = 0
  let pixelSquared = 0
  let depthSquared = 0
  let worstDegrees = 0
  let worstPx = 0
  let depthWorst = 0
  let vergenceWorstDegrees = 0
  const eyeWorstDegrees: Wearer["eyeWorstDegrees"] = {}
  for (const raw of captures) {
    const prediction = project(hardware, model, raw)
    if (!prediction)
      throw new Error(
        "Gaze did not resolve inside the scene. Check alignment and retry."
      )
    const angular = angle(prediction.point, target)
    const pixels = Math.hypot(
      prediction.pixel[0] - pixel[0],
      prediction.pixel[1] - pixel[1]
    )
    angularSquared += angular ** 2
    pixelSquared += pixels ** 2
    worstDegrees = Math.max(worstDegrees, angular)
    worstPx = Math.max(worstPx, pixels)
    if (prediction.hit) {
      const { left, right } = prediction.rays
      const reference = vergence(target, left!, right!)
      vergenceWorstDegrees = Math.max(
        vergenceWorstDegrees,
        Math.abs(prediction.hit.angleDegrees - reference),
        prediction.hit.mismatchDegrees
      )
      const error = Math.abs(prediction.point[2] - target[2]) / target[2]
      depthSquared += error ** 2
      depthWorst = Math.max(depthWorst, error)
    }
    for (const side of eyes(hardware)) {
      const ray = prediction.rays[side]!
      const miss = angle(
        ray.direction,
        expected(target, ray, model.depth || model.planeMm !== undefined)
      )
      eyeWorstDegrees[side] = Math.max(eyeWorstDegrees[side] ?? 0, miss)
    }
  }
  const samples = captures.length
  const rmsDegrees = Math.sqrt(angularSquared / samples)
  const worstEye = Math.max(...Object.values(eyeWorstDegrees))
  if (!(
    rmsDegrees <= GOAL_DEGREES &&
    worstDegrees <= GOAL_DEGREES &&
    worstEye <= GOAL_DEGREES
  )) {
    throw new Error(
      `Missed 0.5° goal. Scene RMS ${rmsDegrees.toFixed(3)}°, worst ${worstDegrees.toFixed(3)}°, worst eye ${worstEye.toFixed(3)}°. Recheck the target and camera views.`
    )
  }
  const depthRms = Math.sqrt(depthSquared / samples)
  if (depthRms > 0.1 || depthWorst > MAX_RELATIVE_DEPTH_ERROR)
    throw new Error(
      `Unstable depth. Cursor worst ${worstDegrees.toFixed(3)}°. Distance error ${(depthRms * 100).toFixed(1)}% RMS, ${(depthWorst * 100).toFixed(1)}% worst. Recheck the distance and both eyes.`
    )
  return {
    ...model,
    samples,
    rmsDegrees,
    worstDegrees,
    eyeWorstDegrees,
    rmsPx: Math.sqrt(pixelSquared / samples),
    worstPx,
    depthRelativeRms: model.depth ? depthRms : null,
    depthRelativeWorst: model.depth ? depthWorst : null,
    ...(model.depth && { vergenceWorstDegrees }),
  }
}

export function fitWearer(hardware: Hardware, holds: SceneHold[]): Wearer {
  if (holds.length < 2)
    throw new Error("Capture separate calibration and validation targets.")
  const depth =
    hardware.mode === "both" && holds.some((h) => h.depthMm !== undefined)
  const planeMm = workingPlane(hardware, holds)
  const training = prepare(hardware, holds, depth, planeMm)
  const validation = training.pop()!
  const model: SceneModel = { depth, corrections: {} }
  if (planeMm !== undefined) model.planeMm = planeMm
  for (const side of eyes(hardware))
    model.corrections[side] = fitEye(
      training,
      side,
      depth || planeMm !== undefined
    )
  for (const hold of training) measure(hardware, model, hold)
  return measure(hardware, model, validation)
}

// Score the measured samples separately from the live availability rule.
// A raw distance can pass validation but be too sensitive to display.
export function depthCheck(
  hardware: Hardware,
  wearer: Wearer,
  hold: SceneHold,
  worstDegrees: number,
  checkVergenceDegrees = 0
): SceneDepthCheck {
  const estimates: number[] = []
  for (const [index, frame] of hold.frames.entries()) {
    const { depthMm } = projectScene(
      hardware,
      wearer,
      frame,
      checkVergenceDegrees,
      hold.frames[index - 1]
    )
    if (depthMm !== null) estimates.push(depthMm)
  }
  return {
    targetMm: hold.depthMm!,
    medianMm: estimates.length ? median(estimates) : null,
    worstDegrees,
    reported: estimates.length,
    frames: hold.frames.length,
  }
}

// A fresh eye sweep can change the measured optical axis even with fixed cameras.
// Check the existing correction unchanged. Never train on the check target.
export function verifyWearer(
  hardware: Hardware,
  wearer: Wearer,
  holds: SceneHold[]
) {
  if (holds.length === 0) throw new Error("Capture at least one check target.")
  if (holds.some((h) => wearer.depth !== (h.depthMm !== undefined))) {
    throw new Error(
      wearer.depth
        ? "Enter the axial depth for this stereo check."
        : "Leave depth blank to check this direction-only rig."
    )
  }
  const planeMm = workingPlane(hardware, holds, wearer)
  const model = { ...wearer, planeMm }
  const samples = prepare(hardware, holds, wearer.depth, planeMm)
  const checks = samples.map((sample, i) => {
    try {
      return measure(hardware, model, sample)
    } catch (error) {
      if (error instanceof Error && samples.length > 1) {
        throw new Error(`Target ${i + 1}. ${error.message}`)
      }
      throw error
    }
  })
  const worstDegrees = Math.max(...checks.map((c) => c.worstDegrees))
  if (!wearer.depth) return { worstDegrees, depthRelativeWorst: null, planeMm }
  const checkVergenceDegrees = Math.max(
    ...checks.map((c) => c.vergenceWorstDegrees!)
  )
  return {
    worstDegrees,
    depthRelativeWorst: Math.max(...checks.map((c) => c.depthRelativeWorst!)),
    checkVergenceDegrees,
    depthChecks: holds.map((hold, i) =>
      depthCheck(
        hardware,
        wearer,
        hold,
        checks[i].worstDegrees,
        checkVergenceDegrees
      )
    ),
  }
}
