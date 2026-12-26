import type {
  Point,
  Vector3,
} from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"
import {
  dot,
  intersectBinocularRays,
  normalize,
  transformRay,
} from "../../../frontend/apps/web/src/features/eye-tracking/geometry"
import type { Ray3D } from "../../../frontend/apps/web/src/features/eye-tracking/geometry.types"
import {
  cross,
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
} from "../../../frontend/apps/web/src/features/scene-rig/scene.types"
import type { Correction, Hardware, SceneModel, Wearer } from "./solve.types"

export type { Hardware, Wearer } from "./solve.types"

const DEG = 180 / Math.PI
const GOAL_DEGREES = 0.5
const MIN_DEPTH_MM = 80
const MAX_DEPTH_MM = 10000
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

// atan2 retains precision even at very small validation errors.
function angle(a: Vector3, b: Vector3) {
  return DEG * Math.atan2(Math.hypot(...cross(a, b)), dot(a, b))
}

function prepare(hardware: Hardware, holds: SceneHold[], depth: boolean) {
  const lens = hardware.lenses.scene
  const result: Hold[] = []
  let previous: SceneFrame | undefined
  for (const { pixel, depthMm, frames } of holds) {
    const ray = rigPixelRay(lens, pixel)
    if (!ray || !inside(lens, pixel))
      throw new Error("Select a target inside the native scene image.")
    if (result.some((h) => angle(h.target, ray) < 2)) {
      throw new Error("Separate scene targets by at least 2°.")
    }
    let target = ray
    if (depth) {
      if (
        depthMm === undefined ||
        !(depthMm >= MIN_DEPTH_MM && depthMm <= MAX_DEPTH_MM)
      ) {
        throw new Error(
          "Provide axial depth from 80 to 10000 mm for every stereo target."
        )
      }
      // Axial depth is scene Z, not the distance along the unit bearing.
      target = [
        (ray[0] * depthMm) / ray[2],
        (ray[1] * depthMm) / ray[2],
        depthMm,
      ]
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

function locate(rays: Rays, depth: boolean): Vector3 | null {
  const { left, right } = rays
  if (depth) {
    if (!left || !right) return null
    const hit = intersectBinocularRays(left, right)
    if (
      !hit ||
      hit.point[2] < MIN_DEPTH_MM ||
      hit.point[2] > MAX_DEPTH_MM ||
      hit.separation > Math.min(25, 0.025 * Math.hypot(...hit.point))
    )
      return null
    return hit.point
  }
  if (!left || !right) return (left ?? right)?.direction ?? null
  const a = left.direction
  const b = right.direction
  if (angle(a, b) > 10 || Math.abs(angles(a)[1] - angles(b)[1]) > 3) return null
  return normalize([a[0] + b[0], a[1] + b[1], a[2] + b[2]])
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
  const point = locate(rays, model.depth)
  if (!point) return null
  const lens = hardware.lenses.scene
  const pixel = projectRigPoint(lens, point)
  if (!pixel || !inside(lens, pixel)) return null
  return { point, pixel, rays }
}

export function projectScene(
  hardware: Hardware,
  wearer: Wearer,
  frame: SceneFrame
): ScenePrediction {
  const rays = readFrame(hardware, frame)
  if (typeof rays === "string") {
    return { seq: frame.seq, pixel: null, depthMm: null, reason: rays }
  }
  const result = project(hardware, wearer, rays)
  if (!result)
    return {
      seq: frame.seq,
      pixel: null,
      depthMm: null,
      reason: "Gaze is outside the scene or the rays do not agree.",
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
    if (model.depth) {
      const error = Math.abs(prediction.point[2] - target[2]) / target[2]
      depthSquared += error ** 2
      depthWorst = Math.max(depthWorst, error)
    }
    for (const side of eyes(hardware)) {
      const ray = prediction.rays[side]!
      const miss = angle(ray.direction, expected(target, ray, model.depth))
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
      `Missed 0.5° goal. Scene RMS ${rmsDegrees.toFixed(3)}°, worst ${worstDegrees.toFixed(3)}°, worst eye ${worstEye.toFixed(3)}°. Repeat calibration.`
    )
  }
  const depthRms = Math.sqrt(depthSquared / samples)
  if (depthRms > 0.1 || depthWorst > 0.2)
    throw new Error(
      "Unstable depth. Check measured axial distances and eye alignment."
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
  }
}

export function fitWearer(hardware: Hardware, holds: SceneHold[]): Wearer {
  if (holds.length < 2)
    throw new Error("Capture separate calibration and validation targets.")
  const depth =
    hardware.mode === "both" && holds.some((h) => h.depthMm !== undefined)
  const training = prepare(hardware, holds, depth)
  const validation = training.pop()!
  const model: SceneModel = { depth, corrections: {} }
  for (const side of eyes(hardware))
    model.corrections[side] = fitEye(training, side, depth)
  for (const hold of training) measure(hardware, model, hold)
  return measure(hardware, model, validation)
}

// A fresh eye sweep can change the measured optical axis even with fixed cameras.
// Check the existing correction unchanged. Never train on the check target.
export function verifyWearer(
  hardware: Hardware,
  wearer: Wearer,
  hold: SceneHold
) {
  if (wearer.depth !== (hold.depthMm !== undefined)) {
    throw new Error(
      wearer.depth
        ? "Enter the axial depth for this stereo check."
        : "Leave depth blank to check this direction-only rig."
    )
  }
  const [sample] = prepare(hardware, [hold], wearer.depth)
  return measure(hardware, wearer, sample)
}
