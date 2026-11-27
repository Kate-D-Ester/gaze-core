import type { GazeMeasurement } from "../scene-eye-tracking/scene.types"

/** Keep screen gaze in normalized viewport coordinates and retain signal-loss gaps. */
export function screenGazeMeasurement(
  point: [number, number] | null,
  timestamp: number,
  usable: boolean,
  confidence = 0,
  invalidReason?: string
): GazeMeasurement {
  const valid =
    usable &&
    !!point &&
    point.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
  return {
    timestamp,
    eyeId: timestamp,
    sceneId: null,
    eyeTimestamp: timestamp,
    sceneTimestamp: null,
    confidence:
      valid && Number.isFinite(confidence)
        ? Math.max(0, Math.min(1, confidence))
        : 0,
    position: valid ? point : null,
    pixels: null,
    valid,
    reason: valid ? "" : invalidReason || "Gaze unavailable",
    extrapolated: false,
  }
}
