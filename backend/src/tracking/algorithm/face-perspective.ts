import type {
  HeadPose,
  Point,
  RemoteMode,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import {
  MIN_FACE_SCALE,
  webcamFocalLength,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/face-perspective";
export * from "../../../../frontend/apps/web/src/features/remote-eye-tracking/face-perspective";

export function pitchBalancedY(
  appearanceY: number,
  projectedY: number,
  [intercept, slope]: Point,
): number {
  const irisY = intercept + slope * projectedY;
  return appearanceY + (irisY - appearanceY) / 3;
}
// Approximate projected setback from the canthi to the center of rotation,
// expressed as a fraction of eye width. Five gaze dots fit only screen axes.
export const EYE_CENTER_SETBACK = 0.16;

export function webcamDepthTravel(
  pose: HeadPose,
  setupPoses: number[][],
): number {
  if (pose.kind !== "face" || pose.yaw === null || pose.pitch === null) {
    return 0;
  }
  const depth = Math.cos(pose.yaw) / pose.scale;
  let nearest = Infinity;
  let farthest = 0;
  for (const sample of setupPoses) {
    const distance = Math.cos(sample[0]!) / Math.exp(sample[5]!);
    if (distance > 0 && Number.isFinite(distance)) {
      nearest = Math.min(nearest, distance);
      farthest = Math.max(farthest, distance);
    }
  }
  if (farthest === 0 || !(depth > 0) || !Number.isFinite(depth)) {
    return 0;
  }
  const reference = Math.max(nearest, Math.min(farthest, depth));
  const difference = depth / reference - 1;
  // Small shifts in landmark spacing are ordinary detector noise. At larger
  // rotations the eye spacing is less reliable as a measure of distance.
  const travel = Math.min(0.2, Math.max(0, Math.abs(difference) - 0.04));
  return Math.sign(difference) * travel;
}

/** Approximate eye direction and project it to the camera plane up to scale. */
export function webcamGeometryPoint(
  observation: RemoteObservation,
  mode: RemoteMode = "webcam",
  eye?: RemoteObservation["singleRgbEye"],
): Point | null {
  const { pose, vectors, width, height } = observation;
  const right = eye ? vectors?.[eye] : vectors?.rightEye;
  const left = eye ? vectors?.[eye] : vectors?.leftEye;
  const face = vectors?.face;
  if (
    pose?.kind !== "face" ||
    pose.yaw === null ||
    pose.scale < MIN_FACE_SCALE ||
    !face ||
    right?.source !== "iris-landmarks" ||
    left?.source !== "iris-landmarks" ||
    !(width > 0 && height > 0)
  ) {
    return null;
  }
  const frontal = Math.cos(pose.yaw);
  const [fx, fy, fz] = face.direction;
  if (frontal < 0.5 || fz < 0.5) {
    return null;
  }
  const focal = webcamFocalLength(observation, mode);
  const distance = frontal / pose.scale;
  // Camera-bearing term accounts for perspective as the eyes translate.
  const headX = fx + ((pose.x - 0.5) * width * fz) / focal;
  const headY = fy + ((pose.y - 0.5) * height * fz) / focal;
  const projected: Point = [
    distance *
      ((frontal * (right.camera[0] + left.camera[0])) / 2 +
        EYE_CENTER_SETBACK * headX),
    distance *
      ((frontal * (right.camera[1] + left.camera[1])) / 2 +
        EYE_CENTER_SETBACK * headY),
  ];
  return projected.every(Number.isFinite) ? projected : null;
}

/** Undo tangent-plane foreshortening after canthus-based roll normalization.
 * This is a head-relative image feature, not an eyeball radius or metric gaze ray.
 */
export function normalizeHeadPlaneEyeOffsets(
  offsets: number[],
  yaw: number,
  pitch: number,
): number[] | null {
  const cy = Math.cos(yaw);
  const cp = Math.cos(pitch);
  if (
    offsets.length !== 4 ||
    ![...offsets, yaw, pitch].every(Number.isFinite) ||
    cy < 0.5 ||
    cp < 0.5
  ) {
    return null;
  }
  const result: number[] = [];
  for (let eye = 0; eye < 2; eye++) {
    const x = offsets[eye * 2]!;
    const y = offsets[eye * 2 + 1]!;
    result.push(x + Math.sin(yaw) * Math.tan(pitch) * y, (y * cy) / cp);
  }
  return result;
}
