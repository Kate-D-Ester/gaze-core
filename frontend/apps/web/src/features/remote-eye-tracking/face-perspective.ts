import type { FacePerspectiveInput } from "./face-perspective.types"
import type { RemoteMode, RemoteObservation } from "./remote-eye-tracking.types"

export const MIN_FACE_SCALE = 0.025
export const MAX_WEBCAM_PITCH_GAIN = 8

const NOMINAL_FOV = (63 * Math.PI) / 180

export function webcamFocalLength(
  { width, height }: Pick<RemoteObservation, "width" | "height">,
  mode: RemoteMode
): number {
  // A quarter turn exchanges the phone camera axes but preserves its optics.
  const reference = mode === "mobile" ? Math.min(width, height) : height
  return reference / (2 * Math.tan(NOMINAL_FOV / 2))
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
