import type { Point, RemoteObservation } from "./remote-eye-tracking.types"

export const WEBCAM_FRAMING_HINT =
  "Move back slightly or adjust your position until your whole face is in view."

/** The RGB face box is in camera pixels and may extend beyond the image. */
export function isFaceClipped(observation: RemoteObservation): boolean | null {
  const { faceBox, width, height } = observation
  if (!faceBox || observation.reason || !(width > 0 && height > 0)) {
    return null
  }
  return (
    faceBox.x < 0 ||
    faceBox.y < 0 ||
    faceBox.x + faceBox.width > width ||
    faceBox.y + faceBox.height > height
  )
}

/** Turn detector status codes into setup guidance without changing the raw exported observation. */
export function observationStatus(
  reason: string | null | undefined
): string | null {
  if (!reason) {
    return null
  }
  const messages: Record<string, string> = {
    "face-not-found": "Face the camera so both eyes are visible",
    "multiple-faces": "Keep one person in the camera view",
    blink: "Eyes closed or partly covered — keep your irises visible",
    "eyes-too-small": "Move closer or use a higher-resolution camera",
    "eyes-out-of-frame": "Bring both eyes into the camera view",
    "eye-obscured": "Gaze paused. Turn slightly until both irises are visible.",
    "invalid-landmarks": "Improve your framing and front lighting",
    "invalid-pose": "Face the camera more directly",
    "head-pose-too-extreme":
      "Turn slightly toward the camera so both eyes stay clear",
    "pose-unavailable": "Keep your face visible in even lighting",
    "invalid-appearance-prediction": "Waiting for a clear eye image",
    "stale-frame": "Waiting for the next camera frame",
    "invalid-frame": "Waiting for a clear camera frame",
    "invalid-model-geometry": "Improve your framing and front lighting",
  }
  return messages[reason] ?? reason
}
/** Describe the first failing stage without altering recording eligibility. */
export function remoteRecordingReason(
  detectorReason: string | null | undefined,
  validSignal: boolean,
  point: Point | null,
  supported: boolean
): string | undefined {
  if (detectorReason) {
    return detectorReason
  }
  if (!validSignal) {
    return "eye-signal-unavailable"
  }
  if (!point) {
    return "mapping-unavailable"
  }
  if (!supported) {
    return "outside-calibrated-head-range"
  }
  if (
    point.some((value) => !Number.isFinite(value) || value < 0 || value > 1)
  ) {
    return "outside-screen"
  }
  return undefined
}
