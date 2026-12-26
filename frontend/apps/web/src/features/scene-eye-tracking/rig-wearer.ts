import type {
  Point,
  TrackingFrame,
  Vector3,
} from "../eye-tracking/eye-tracking.types"
import {
  finite,
  intersectBinocularRays,
  normalize,
  raySphereIntersection,
  transformRay,
} from "../eye-tracking/geometry"
import type { BinocularRays, Ray3D } from "../eye-tracking/geometry.types"
import {
  MAX_FRAME_AGE_MS,
  MAX_PAIR_SKEW_MS,
  MIN_EYE_CONFIDENCE,
} from "./calibration"
import { angle, projectRigPoint, rigPixelRay, sub } from "./rig-vision-geometry"
import { sweepEyeDistance } from "./rig-eye-distance"
import type { RigLens } from "./rig-vision.types"
import type {
  HoldResult,
  MeasuredGazeModel,
  RigWearerSample,
  RigWearerValidation,
  WearerFit,
  WearerFrameStamp,
  WearerRig,
} from "./rig-wearer.types"

export type {
  MeasuredGazeModel,
  RigWearerSample,
  RigWearerSnapshot,
  RigWearerValidation,
} from "./rig-wearer.types"

const DEG = 180 / Math.PI
export const MIN_WEARER_SAMPLES = 8
export const MIN_WEARER_HOLD_MS = 720
export const MAX_WEARER_GAP_MS = 350
const MIN_DEPTH_MM = 80
const MAX_DEPTH_MM = 10000
const eyes = ["left", "right"] as const

/** Locate the fitted eye in calibrated camera coordinates and intersect the pupil bearing. */
export function measuredEyeRay(
  frame: TrackingFrame,
  radiusMm: number,
  lens: RigLens,
  reflected: boolean
): Ray3D | null {
  const { model, detection, roi } = frame
  const pupil = detection.ellipse
  if (
    !model?.ready ||
    !pupil ||
    detection.tracking !== "tracking" ||
    !Number.isFinite(pupil.confidence) ||
    pupil.confidence < MIN_EYE_CONFIDENCE ||
    frame.width !== lens.width ||
    frame.height !== lens.height ||
    !Number.isFinite(radiusMm) ||
    radiusMm <= 0 ||
    !Number.isFinite(model.radius) ||
    model.radius <= 1
  ) {
    return null
  }
  // Lens calibration runs on an oriented, right-handed image. The tracker sees the
  // user's oriented preview, so undo its remaining parity before lens inversion.
  const bearing = (x: number, y: number) =>
    rigPixelRay(lens, [reflected ? frame.width - 1 - x : x, y])
  const [cx, cy] = model.center
  const axis = bearing(cx, cy)
  if (!axis) {
    return null
  }
  let distance = sweepEyeDistance(model.pupilSweep, axis, radiusMm, bearing)
  if (model.pupilSweep && distance === null) {
    return null
  }
  if (distance === null) {
    // Older locked models have only a projected rim estimate.
    let angularSum = 0
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const edge = bearing(cx + dx * model.radius, cy + dy * model.radius)
      if (!edge) {
        return null
      }
      angularSum += angle(axis, edge)
    }
    distance = radiusMm / Math.sin(angularSum / (4 * DEG))
  }
  if (!Number.isFinite(distance) || distance <= radiusMm) {
    return null
  }
  const origin: Vector3 = [
    axis[0] * distance,
    axis[1] * distance,
    axis[2] * distance,
  ]
  const slip = frame.slippage?.offset ?? [0, 0]
  const pupilRay = bearing(
    pupil.center[0] + roi.x - slip[0],
    pupil.center[1] + roi.y - slip[1]
  )
  const hit =
    pupilRay && raySphereIntersection([0, 0, 0], pupilRay, origin, radiusMm)
  const direction = hit && normalize(sub(hit, origin))
  return direction ? { origin, direction } : null
}

const angles = ([x, y, z]: Vector3): Point => [
  Math.atan2(x, z) * DEG,
  Math.atan2(y, Math.hypot(x, z)) * DEG,
]
function correctRay(ray: Ray3D, correction: Point): Ray3D {
  const [yaw, pitch] = angles(ray.direction)
  const azimuth = (yaw + correction[0]) / DEG
  const elevation = (pitch + correction[1]) / DEG
  return {
    origin: ray.origin,
    direction: [
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation),
    ],
  }
}
function sceneRays(poses: WearerRig["poses"], rays: BinocularRays) {
  const left = transformRay(rays.first, poses.left)
  const right = transformRay(rays.second, poses.right)
  return left && right ? { left, right } : null
}

function targetDirection(
  target: Vector3,
  origin: Vector3,
  directionOnly?: boolean
) {
  return directionOnly ? target : sub(target, origin)
}

function binocularTarget(left: Ray3D, right: Ray3D, directionOnly?: boolean) {
  if (left.direction[2] <= 0 || right.direction[2] <= 0) {
    return null
  }
  if (directionOnly) {
    if (
      angle(left.direction, right.direction) > 10 ||
      Math.abs(angles(left.direction)[1] - angles(right.direction)[1]) > 3
    ) {
      return null
    }
    const point = normalize([
      left.direction[0] + right.direction[0],
      left.direction[1] + right.direction[1],
      left.direction[2] + right.direction[2],
    ])
    return point ? { point, separation: null, angleDegrees: null } : null
  }
  const intersection = intersectBinocularRays(left, right)
  if (!intersection) {
    return null
  }
  const { point, separation } = intersection
  if (
    point[2] < MIN_DEPTH_MM ||
    point[2] > MAX_DEPTH_MM ||
    separation > Math.min(25, 0.025 * Math.hypot(...point))
  ) {
    return null
  }
  return intersection
}

function projection(model: MeasuredGazeModel, rays: BinocularRays) {
  const raw = sceneRays(model.poses, rays)
  if (!raw) {
    return null
  }
  const left = correctRay(raw.left, model.offsetDegrees.left)
  const right = correctRay(raw.right, model.offsetDegrees.right)
  const intersection = binocularTarget(left, right, model.directionOnly)
  if (!intersection) {
    return null
  }
  const { sceneLens } = model
  const pixel = projectRigPoint(sceneLens, intersection.point)
  if (
    !pixel ||
    pixel[0] < 0 ||
    pixel[1] < 0 ||
    pixel[0] >= sceneLens.width ||
    pixel[1] >= sceneLens.height
  ) {
    return null
  }
  const position: Point = [
    pixel[0] / sceneLens.width,
    pixel[1] / sceneLens.height,
  ]
  return { left, right, intersection: { ...intersection, position } }
}

export function projectMeasuredGaze(
  model: MeasuredGazeModel,
  rays: BinocularRays
) {
  return projection(model, rays)?.intersection ?? null
}

export function isNewWearerFrame(
  current: WearerFrameStamp,
  previous: WearerFrameStamp | null,
  now: number
) {
  const times = [current.sceneTimestamp, ...current.eyeTimestamps]
  if (
    !finite([now, ...times]) ||
    ![current.sceneId, ...current.eyeIds].every(Number.isInteger) ||
    times.some((t) => t > now || now - t > MAX_FRAME_AGE_MS) ||
    Math.max(...times) - Math.min(...times) > MAX_PAIR_SKEW_MS
  ) {
    return false
  }
  return (
    !previous ||
    (current.sceneId > previous.sceneId &&
      current.sceneTimestamp > previous.sceneTimestamp &&
      current.eyeIds.every(
        (id, i) =>
          id > previous.eyeIds[i] &&
          current.eyeTimestamps[i] > previous.eyeTimestamps[i]
      ))
  )
}

function summarizeHold(
  samples: RigWearerSample[],
  poses: WearerRig["poses"],
  directionOnly: true | undefined,
  previous: WearerFrameStamp | null = null
) {
  if (
    samples.length < MIN_WEARER_SAMPLES ||
    samples[samples.length - 1].sceneTimestamp - samples[0].sceneTimestamp <
      MIN_WEARER_HOLD_MS
  ) {
    throw new Error(
      "Hold the center dot for a full second with both eyes tracked."
    )
  }
  let last = previous
  const captures = samples.map((sample, i) => {
    if (
      !isNewWearerFrame(sample, last, sample.sampledAt) ||
      (i > 0 &&
        last &&
        sample.sceneTimestamp - last.sceneTimestamp > MAX_WEARER_GAP_MS)
    ) {
      throw new Error(
        "Capture again with fresh, synchronized frames from all three cameras."
      )
    }
    last = sample
    const eyesInScene = sceneRays(poses, sample.rays)
    if (
      !eyesInScene ||
      !finite(sample.target) ||
      sample.directionOnly !== directionOnly ||
      sample.target[2] <= 0 ||
      (!directionOnly &&
        (sample.target[2] < MIN_DEPTH_MM || sample.target[2] > MAX_DEPTH_MM))
    ) {
      throw new Error(
        "Keep the entire measured card in front of the scene camera."
      )
    }
    const target = directionOnly ? normalize(sample.target) : sample.target
    if (!target) {
      throw new Error("Keep the red dot in view.")
    }
    return { target, eyes: eyesInScene }
  })
  const center = [0, 1, 2].map(
    (i) => captures.reduce((sum, c) => sum + c.target[i], 0) / captures.length
  ) as Vector3
  for (const capture of captures) {
    if (
      directionOnly
        ? angle(capture.target, center) > 1.4
        : Math.hypot(...sub(capture.target, center)) >
          Math.max(4, 0.025 * Math.hypot(...center))
    ) {
      throw new Error(
        "The card or headset moved during the hold. Keep both steady and retry."
      )
    }
  }
  for (const eye of eyes) {
    const mean = [0, 1, 2].map((i) =>
      captures.reduce((sum, c) => sum + c.eyes[eye].direction[i], 0)
    ) as Vector3
    if (
      !normalize(mean) ||
      captures.some((c) => angle(mean, c.eyes[eye].direction) > 2)
    ) {
      throw new Error(
        `The ${eye} eye moved during the hold. Fixate the dot and retry.`
      )
    }
  }
  return { captures, center }
}

function failure(e: unknown) {
  return {
    ok: false as const,
    reason: e instanceof Error ? e.message : "Capture this dot again.",
  }
}
export function fitWearerHold(
  rig: WearerRig,
  samples: RigWearerSample[]
): HoldResult<WearerFit> {
  try {
    const directionOnly = samples[0]?.directionOnly
    const { captures, center } = summarizeHold(
      samples,
      rig.poses,
      directionOnly
    )
    const offsets = { left: [0, 0] as Point, right: [0, 0] as Point }
    for (const eye of eyes) {
      for (const capture of captures) {
        const { origin, direction } = capture.eyes[eye]
        const expected = targetDirection(capture.target, origin, directionOnly)
        if (
          expected[2] <= 0 ||
          direction[2] <= 0 ||
          angle(expected, direction) > 18
        ) {
          throw new Error(
            `The ${eye} optical axis misses the card by too much. Check camera poses, eye lock and fixation.`
          )
        }
        const target = angles(expected)
        const observed = angles(direction)
        offsets[eye][0] += (target[0] - observed[0]) / captures.length
        offsets[eye][1] += (target[1] - observed[1]) / captures.length
      }
    }
    const model: MeasuredGazeModel = {
      rigId: rig.id,
      ...(directionOnly && { directionOnly }),
      poses: rig.poses,
      sceneLens: rig.lenses.scene,
      offsetDegrees: offsets,
    }
    const { sceneId, eyeIds, sceneTimestamp, eyeTimestamps } =
      samples[samples.length - 1]
    return {
      ok: true,
      value: {
        model,
        firstTarget: center,
        lastFrame: { sceneId, eyeIds, sceneTimestamp, eyeTimestamps },
      },
    }
  } catch (e) {
    return failure(e)
  }
}

export function validateWearerHold(
  fit: WearerFit,
  samples: RigWearerSample[],
  requireDiagonal = !!fit.model.directionOnly
): HoldResult<RigWearerValidation> {
  try {
    const { model } = fit
    const { captures, center } = summarizeHold(
      samples,
      model.poses,
      model.directionOnly,
      fit.lastFrame
    )
    const targetSeparationDegrees = angle(center, fit.firstTarget)
    if (targetSeparationDegrees < 8) {
      throw new Error(
        requireDiagonal
          ? "Keep your head still. Move closer to the display and start over."
          : "Move the second dot at least 8° across the scene, then look at its center."
      )
    }
    const { width, height } = model.sceneLens
    let angularSquared = 0
    let pixelSquared = 0
    let normSquared = 0
    let depthSquared = 0
    let maxAngularDegrees = 0
    let maxNormalizedError = 0
    let maxPixelError = 0
    const meanDirection: Vector3 = [0, 0, 0]
    const eyeSquared = { left: 0, right: 0 }
    for (const [i, capture] of captures.entries()) {
      const predicted = projection(model, samples[i].rays)
      const reference = projectRigPoint(model.sceneLens, capture.target)
      if (!predicted || !reference) {
        throw new Error(
          "The corrected eye rays did not meet inside the scene. Check eye lock and retry the second dot."
        )
      }
      const { point, position } = predicted.intersection
      const direction = normalize(point)!
      meanDirection.forEach((_, index) => {
        meanDirection[index] += direction[index] / captures.length
      })
      const angular = angle(point, capture.target)
      const dx = position[0] - reference[0] / width
      const dy = position[1] - reference[1] / height
      const pixel = Math.hypot(dx * width, dy * height)
      const normalized = Math.hypot(dx, dy)
      angularSquared += angular ** 2
      normSquared += normalized ** 2
      pixelSquared += pixel ** 2
      if (!model.directionOnly) {
        depthSquared +=
          ((point[2] - capture.target[2]) / capture.target[2]) ** 2
      }
      maxAngularDegrees = Math.max(maxAngularDegrees, angular)
      maxNormalizedError = Math.max(maxNormalizedError, normalized)
      maxPixelError = Math.max(maxPixelError, pixel)
      for (const eye of eyes) {
        const corrected = predicted[eye]
        eyeSquared[eye] +=
          angle(
            corrected.direction,
            targetDirection(
              capture.target,
              corrected.origin,
              model.directionOnly
            )
          ) ** 2
      }
    }
    const rms = (s: number) => Math.sqrt(s / captures.length)
    const angularRmsDegrees = rms(angularSquared)
    const normalizedRms = rms(normSquared)
    const leftAngularRmsDegrees = rms(eyeSquared.left)
    const rightAngularRmsDegrees = rms(eyeSquared.right)
    const depthRelativeRms = model.directionOnly ? null : rms(depthSquared)
    const pixelRms = rms(pixelSquared)
    const anchor = angles(fit.firstTarget)
    const reference = angles(center)
    const observed = angles(meanDirection)
    for (const axis of [0, 1]) {
      const span = reference[axis] - anchor[axis]
      if (Math.abs(span) < 3) {
        if (requireDiagonal) {
          throw new Error(
            "Keep your head still and look diagonally to the second dot. Move closer if needed."
          )
        }
        continue
      }
      const gain = (observed[axis] - anchor[axis]) / span
      if (!(gain >= 0.75 && gain <= 1.25)) {
        const label = axis === 0 ? "Horizontal" : "Vertical"
        throw new Error(
          `${label} gaze ${gain <= 0 ? "reversed direction" : "moved the wrong distance"}. Check camera orientation and eye fit, then retry.`
        )
      }
    }
    if (
      leftAngularRmsDegrees > 2.5 ||
      rightAngularRmsDegrees > 2.5 ||
      angularRmsDegrees > 2 ||
      maxAngularDegrees > 3.5 ||
      normalizedRms > 0.04 ||
      (depthRelativeRms !== null && depthRelativeRms > 0.3)
    ) {
      throw new Error(
        `Second dot missed: left ${leftAngularRmsDegrees.toFixed(1)}°, right ${rightAngularRmsDegrees.toFixed(1)}°, scene ${pixelRms.toFixed(1)} px${depthRelativeRms === null ? "" : `, depth ${Math.round(depthRelativeRms * 100)}%`}. Retry or refit the first dot.`
      )
    }
    return {
      ok: true,
      value: {
        passed: true,
        holds: 1,
        pairs: captures.length,
        angularRmsDegrees,
        maxAngularDegrees,
        normalizedRms,
        pixelRms,
        maxNormalizedError,
        maxPixelError,
        leftAngularRmsDegrees,
        rightAngularRmsDegrees,
        targetSeparationDegrees,
        depthRelativeRms,
      },
    }
  } catch (e) {
    return failure(e)
  }
}
