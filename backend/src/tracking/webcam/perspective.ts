import {
  EYE_CENTER_SETBACK,
  webcamFocalLength,
} from "../algorithm/face-perspective";
import type { RemoteObservation } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

// Project the inter-eye baseline at its actual camera bearing. The local
// desktop worker uses image width as its nominal focal length for head pose.
export function projectedSpan(
  yaw: number,
  roll: number,
  x: number,
  y: number,
  aspect: number,
) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  return Math.hypot(
    c * Math.cos(roll) - (x - 0.5) * s,
    c * Math.sin(roll) + (y - 0.5) * aspect * s,
  );
}

// Adapt only the iris geometry input of the webcam tracker. The desktop
// projection multiplies the eye term twice by cos(yaw), the head term once.
// Re-express the two terms so that the desktop code uses the projected span
// for both. Preserve the original pose and all shared recording data.
export function perspectiveInput(o: RemoteObservation): RemoteObservation {
  const { pose: h, vectors: v, width, height } = o;
  if (
    !h ||
    h.kind !== "face" ||
    h.yaw == null ||
    h.roll == null ||
    !v?.face ||
    !(width > 0 && height > 0) ||
    Math.abs(h.yaw) > 1
  )
    return o;
  const c = Math.cos(h.yaw),
    ratio = projectedSpan(h.yaw, h.roll, h.x, h.y, height / width) / c;
  if (!Number.isFinite(ratio) || ratio === 1) return o;
  const [fx, fy, fz] = v.face.direction;
  const focal = webcamFocalLength(o, "webcam");
  const head = [
    fx + ((h.x - 0.5) * width * fz) / focal,
    fy + ((h.y - 0.5) * height * fz) / focal,
  ];
  const vectors = { ...v };
  for (const key of ["leftEye", "rightEye"] as const) {
    const eye = v[key];
    if (eye?.source !== "iris-landmarks") continue;
    const camera: typeof eye.camera = [...eye.camera];
    for (const i of [0, 1] as const)
      camera[i] =
        ratio * ratio * camera[i] +
        ((ratio - 1) * EYE_CENTER_SETBACK * head[i]!) / c;
    vectors[key] = { ...eye, camera };
  }
  return { ...o, vectors };
}
