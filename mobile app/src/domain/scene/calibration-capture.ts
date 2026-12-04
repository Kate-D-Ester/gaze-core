import type { EyeObservation, SceneObservation } from "../../cameras/types"
import { transformCameraPoint, type CameraTransform } from "../../vision/camera-transform"
import type { Point } from "./calibration"
import type { CalibrationSample } from "./session"

type Received<T> = { value: T; receivedAt: number }

export type CalibrationTarget = {
  point: Point
  kind: NonNullable<CalibrationSample["referenceKind"]>
}

export function calibrationReference(
  scene: SceneObservation,
  target: CalibrationTarget,
  transform: CameraTransform
): Point | null {
  if (target.kind === "one-point") return target.point
  const point = target.kind === "marker" ? scene.marker?.center : scene.hands[0]?.landmarks[8]
  return point ? transformCameraPoint([point.x, point.y], transform) : null
}

export function readCalibrationSample(
  eyeFrame: Received<EyeObservation> | null,
  sceneFrame: Received<SceneObservation> | null,
  target: CalibrationTarget,
  transform: CameraTransform,
  cameraDelayMs: number,
  now: number
): CalibrationSample | null {
  const eye = eyeFrame?.value
  if (
    !eye || eye.status !== "tracking" || !eye.gazeFeature || !eye.model?.ready ||
    !sceneFrame || now - eyeFrame.receivedAt > 250 || now - sceneFrame.receivedAt > 250
  ) return null

  const scene = sceneFrame.value
  const expectedEyeTimeNs = scene.timestampNs - cameraDelayMs * 1_000_000
  if (Math.abs(eye.timestampNs - expectedEyeTimeNs) > 100_000_000) return null

  const point = calibrationReference(scene, target, transform)
  if (!point || Math.hypot(point[0] - target.point[0], point[1] - target.point[1]) > 0.025) return null

  return {
    feature: [eye.gazeFeature.x, eye.gazeFeature.y],
    scene: point,
    timestampMs: now,
    frameId: eye.frameId,
    eyeTimestampNs: eye.timestampNs,
    sceneFrameId: scene.frameId,
    sceneTimestampNs: scene.timestampNs,
    cameraDelayMs,
    referenceKind: target.kind,
  }
}
