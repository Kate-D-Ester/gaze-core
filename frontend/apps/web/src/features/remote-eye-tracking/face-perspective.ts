import type { FacePerspectiveInput } from "./face-perspective.types"
import type {
  Point,
  RemoteMode,
  RemoteObservation,
} from "./remote-eye-tracking.types"

export const MIN_FACE_SCALE = 0.025

const NOMINAL_FOV = (63 * Math.PI) / 180
// Approximate projected setback from the canthi to the center of rotation,
// expressed as a fraction of eye width. Five gaze dots fit only screen axes.
const EYE_CENTER_SETBACK = 0.16

export function webcamFocalLength(
  { width, height }: Pick<RemoteObservation, "width" | "height">,
  mode: RemoteMode
): number {
  // A quarter turn exchanges the phone camera axes but preserves its optics.
  const reference = mode === "mobile" ? Math.min(width, height) : height
  return reference / (2 * Math.tan(NOMINAL_FOV / 2))
}

/** Approximate eye direction and project it to the camera plane up to scale. */
export function webcamGeometryPoint(
  observation: RemoteObservation,
  mode: RemoteMode = "webcam"
): Point | null {
  const { pose, vectors, width, height } = observation
  const right = vectors?.rightEye
  const left = vectors?.leftEye
  const face = vectors?.face
  if (
    pose?.kind !== "face" ||
    pose.yaw === null ||
    pose.scale < MIN_FACE_SCALE ||
    !face ||
    right?.source !== "iris-landmarks" ||
    left?.source !== "iris-landmarks" ||
    !(width > 0 && height > 0)
  ) {
    return null
  }
  const frontal = Math.cos(pose.yaw)
  const [fx, fy, fz] = face.direction
  if (frontal < 0.5 || fz < 0.5) {
    return null
  }
  const focal = webcamFocalLength(observation, mode)
  const distance = frontal / pose.scale
  // Camera-bearing term accounts for perspective as the eyes translate.
  const headX = fx + ((pose.x - 0.5) * width * fz) / focal
  const headY = fy + ((pose.y - 0.5) * height * fz) / focal
  const projected: Point = [
    distance *
      ((frontal * (right.camera[0] + left.camera[0])) / 2 +
        EYE_CENTER_SETBACK * headX),
    distance *
      ((frontal * (right.camera[1] + left.camera[1])) / 2 +
        EYE_CENTER_SETBACK * headY),
  ]
  return projected.every(Number.isFinite) ? projected : null
}

/** Undo tangent-plane foreshortening after canthus-based roll normalization.
 * This is a head-relative image feature, not an eyeball radius or metric gaze ray.
 */
export function normalizeHeadPlaneEyeOffsets(
  offsets: number[],
  yaw: number,
  pitch: number
): number[] | null {
  const cy = Math.cos(yaw)
  const cp = Math.cos(pitch)
  if (
    offsets.length !== 4 ||
    ![...offsets, yaw, pitch].every(Number.isFinite) ||
    cy < 0.5 ||
    cp < 0.5
  ) {
    return null
  }
  const result: number[] = []
  for (let eye = 0; eye < 2; eye++) {
    const x = offsets[eye * 2]!
    const y = offsets[eye * 2 + 1]!
    result.push(x + Math.sin(yaw) * Math.tan(pitch) * y, (y * cy) / cp)
  }
  return result
}

/**
 * Relative perspective terms for a learned screen mapping, never metric depth.
 * Under weak perspective, inter-eye spacing is proportional to cos(yaw) / Z.
 * Removing that foreshortening separates turning from changing distance.
 * Screen displacement then depends on both eye position and distance × direction;
 * calibration learns the relationship of measured ocular offsets to direction.
 */
export function buildFacePerspectiveFeatures({
  pose,
  offsets,
}: FacePerspectiveInput): number[] | null {
  const { yaw, pitch, roll, x, y, scale } = pose
  if (
    pose.kind !== "face" ||
    yaw === null ||
    pitch === null ||
    roll === null ||
    offsets.length !== 4 ||
    ![yaw, pitch, roll, x, y, scale, ...offsets].every(Number.isFinite) ||
    scale < MIN_FACE_SCALE
  ) {
    return null
  }
  const foreshortening = Math.cos(yaw)
  if (foreshortening < 0.5) {
    return null
  }
  const relativeDistance = foreshortening / scale
  const features = [
    relativeDistance,
    (x - 0.5) * relativeDistance,
    (y - 0.5) * relativeDistance,
    ...offsets.map((offset) => offset * relativeDistance),
    yaw * relativeDistance,
    pitch * relativeDistance,
  ]
  return features.every(Number.isFinite) ? features : null
}
