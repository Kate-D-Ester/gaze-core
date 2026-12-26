import type { TrackerController } from "../eye-tracking/use-tracker.types"
import type { CameraTransform } from "../eye-tracking/camera-transform"
import type { SceneCamera } from "./scene-camera"
import { MAX_FRAME_AGE_MS, MAX_PAIR_SKEW_MS } from "./calibration"
import { measuredEyeRay } from "./rig-wearer"
import type { RigLens, RigRole } from "./rig-vision.types"
import type { MeasuredRigProfile, RigCameraModes } from "./rig-profile"
import type { FrameDimensions } from "../eye-tracking/eye-tracking.types"
import type { RigWearerSnapshot } from "./rig-wearer.types"

export function rigCameraModes(
  left: TrackerController,
  right: TrackerController | undefined,
  scene: SceneCamera
): RigCameraModes | null {
  const snapshot = scene.getSnapshot()
  const front = snapshot.source?.captureSize
  const a = left.source?.captureSize
  const b = right?.source?.captureSize
  if (!right || !a || !b || !front || !snapshot.frame) {
    return null
  }
  const mode = (
    input: FrameDimensions,
    output: FrameDimensions,
    transform: CameraTransform
  ) => ({
    captureWidth: input.width,
    captureHeight: input.height,
    width: output.width,
    height: output.height,
    rotation: transform.rotation,
    mirrorX: transform.mirrorX,
    mirrorY: transform.mirrorY,
  })
  return {
    left: mode(a, left.dimensions, left.transform),
    right: mode(b, right.dimensions, right.transform),
    scene: mode(front, snapshot.frame, snapshot.transform),
  }
}

export const hasReflection = (transform: CameraTransform) =>
  transform.mirrorX !== transform.mirrorY

// Worker results update the displayed eye canvas and latest frame together, in the same callback.
function readPixels(
  canvas: HTMLCanvasElement | null,
  transform: CameraTransform
): ImageData | null {
  if (!canvas?.width || !canvas.height) {
    return null
  }
  const context = canvas.getContext("2d")
  if (!context) {
    return null
  }
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  if (hasReflection(transform)) {
    const row = new Uint32Array(
      pixels.data.buffer,
      pixels.data.byteOffset,
      pixels.data.byteLength / 4
    )
    for (let y = 0; y < pixels.height; y++) {
      row.subarray(y * pixels.width, (y + 1) * pixels.width).reverse()
    }
  }
  return pixels
}
function currentFrames(
  left: TrackerController,
  right: TrackerController | undefined,
  scene: SceneCamera
) {
  if (
    !right ||
    !left.source ||
    !right.source ||
    left.connection !== "live" ||
    right.connection !== "live" ||
    scene.getSnapshot().connection !== "live"
  ) {
    return null
  }
  const a = left.latest.current
  const b = right.latest.current
  const s = scene.latest
  if (!a || !b || !s) {
    return null
  }
  const times = [a.timestamp, b.timestamp, s.timestamp]
  const now = performance.now()
  if (
    !times.every(
      (t) => Number.isFinite(t) && now >= t && now - t <= MAX_FRAME_AGE_MS
    ) ||
    Math.max(...times) - Math.min(...times) > MAX_PAIR_SKEW_MS
  ) {
    return null
  }
  return { a, b, s }
}
export function readRigImages(
  left: TrackerController,
  right: TrackerController | undefined,
  scene: SceneCamera,
  roles: readonly RigRole[]
) {
  if (!right || !roles.length) {
    return null
  }
  const now = performance.now()
  const times: number[] = []
  const images: Partial<Record<RigRole, ImageData>> = {}
  for (const role of roles) {
    const eye = role === "left" ? left : right
    const isScene = role === "scene"
    const source = isScene ? scene.getSnapshot() : eye
    const frame = isScene ? scene.latest : eye.latest.current
    if (
      source.connection !== "live" ||
      !frame ||
      !Number.isFinite(frame.timestamp) ||
      frame.timestamp > now ||
      now - frame.timestamp > MAX_FRAME_AGE_MS
    ) {
      return null
    }
    times.push(frame.timestamp)
  }
  if (Math.max(...times) - Math.min(...times) > MAX_PAIR_SKEW_MS) {
    return null
  }
  for (const role of roles) {
    const eye = role === "left" ? left : right
    const image =
      role === "scene"
        ? readPixels(scene.rawCanvas, scene.getSnapshot().transform)
        : readPixels(eye.sourceCanvas.current, eye.transform)
    if (!image) {
      return null
    }
    images[role] = image
  }
  return images
}

export function measuredEyeEvidence(
  eye: TrackerController,
  lens: RigLens,
  now: number,
  previewUnlocked = false
) {
  const frame = eye.latest.current
  const fresh =
    !!frame &&
    now >= frame.timestamp &&
    now - frame.timestamp <= MAX_FRAME_AGE_MS
  const ray =
    eye.connection === "live" &&
    eye.settings.format === "spatial" &&
    (eye.settings.locked || previewUnlocked) &&
    fresh
      ? measuredEyeRay(
          frame,
          eye.settings.radiusMm,
          lens,
          hasReflection(eye.transform)
        )
      : null
  let hint = "Measured eye ray ready"
  if (!ray) {
    if (eye.settings.format !== "spatial") {
      hint = "Select Auto tracking"
    } else if (!eye.settings.locked) {
      hint = "Eye model unlocked"
    } else if (!fresh || eye.connection !== "live") {
      hint = "Waiting for fresh eye frames"
    } else {
      hint = "Waiting for a clear pupil and fitted eye"
    }
  }
  return {
    ray,
    measuredDirection: ray?.direction ?? null,
    ready: !!ray,
    hint,
    confidence: frame?.detection.ellipse?.confidence ?? null,
    observation: null,
  }
}

export function measuredPair(
  left: TrackerController,
  right: TrackerController,
  profile: MeasuredRigProfile,
  now: number
) {
  const a = left.latest.current
  const b = right.latest.current
  if (!a || !b) {
    return null
  }
  if (Math.abs(a.timestamp - b.timestamp) > MAX_PAIR_SKEW_MS) {
    return null
  }
  const first = measuredEyeEvidence(left, profile.lenses.left, now).ray
  const second = measuredEyeEvidence(right, profile.lenses.right, now).ray
  return first && second
    ? {
        rays: { first, second },
        eyeIds: [a.id, b.id] as [number, number],
        eyeTimestamps: [a.timestamp, b.timestamp] as [number, number],
        confidence: Math.min(
          a.detection.ellipse!.confidence,
          b.detection.ellipse!.confidence
        ),
      }
    : null
}
export function readWearerSnapshot(
  left: TrackerController,
  right: TrackerController | undefined,
  scene: SceneCamera,
  profile: MeasuredRigProfile | null
): RigWearerSnapshot | null {
  if (!right || !profile) {
    return null
  }
  const frames = currentFrames(left, right, scene)
  const pair = frames && measuredPair(left, right, profile, performance.now())
  if (!frames || !pair) {
    return null
  }
  const image = readPixels(scene.rawCanvas, scene.getSnapshot().transform)
  return image
    ? {
        ...pair,
        image,
        sceneId: frames.s.id,
        sceneTimestamp: frames.s.timestamp,
      }
    : null
}
