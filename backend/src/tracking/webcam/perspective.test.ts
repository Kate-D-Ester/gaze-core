import { expect, test } from "bun:test";
import { perspectiveInput, projectedSpan } from "./perspective";
import {
  webcamGeometryPoint,
  webcamFocalLength,
  EYE_CENTER_SETBACK,
} from "../algorithm/face-perspective";
import type { RemoteObservation } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
test("projecting a centered face preserves its original span and mirror symmetry", () => {
  expect(projectedSpan(0.5, 0.1, 0.5, 0.5, 0.6)).toBeCloseTo(Math.cos(0.5), 10);
  expect(projectedSpan(0.5, 0.1, 0.7, 0.42, 0.6)).toBeCloseTo(
    projectedSpan(-0.5, -0.1, 0.3, 0.42, 0.6),
    10,
  );
});
test("both terms use the projected span and the original vectors remain unchanged", () => {
  const eye = { source: "iris-landmarks", camera: [0.05, -0.1, 1] };
  const o = {
    width: 1920,
    height: 1080,
    pose: { kind: "face", yaw: 0.5, roll: 0.1, scale: 0.1, x: 0.7, y: 0.42 },
    vectors: {
      face: { direction: [0.4, 0.1, 0.9] },
      leftEye: eye,
      rightEye: eye,
    },
  } as unknown as RemoteObservation;
  const copy = structuredClone(o),
    projected = webcamGeometryPoint(perspectiveInput(o), "webcam")!;
  const span = projectedSpan(0.5, 0.1, 0.7, 0.42, 1080 / 1920);
  expect(projected[0]).toBeCloseTo(
    (span / 0.1) *
      (span * 0.05 +
        EYE_CENTER_SETBACK *
          (0.4 + (0.2 * 1920 * 0.9) / webcamFocalLength(o, "webcam"))),
    10,
  );
  expect(o).toEqual(copy);
});
