import { expect, test } from "bun:test";
import { PostureCorrection } from "./posture";

import type {
  RemoteCalibration,
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const mapping = {
  featureMean: [0, 0],
  featureScale: [1, 1],
  coefficients: [
    [0, 1, 0],
    [0, 0, 1],
  ],
};
const model = {
  ...mapping,
  inputKind: "base-point",
  webcamDirection: mapping,
} as unknown as RemoteCalibration;
const reference = { pitch: 0.1, yaw: 0, scale: 0.1 };
const create = () => new PostureCorrection(model, Array(5).fill(reference));
const point: Point = [0.75, 0.46];
function frame(
  time: number,
  pitch = 0.3,
  scale = 0.14,
  yaw = 0,
  opening = 0.33,
) {
  return {
    timestamp: time,
    quality: 1,
    eyes: [{ apertureRatio: opening }, { apertureRatio: opening }],
    pose: { kind: "face", pitch, yaw, scale },
    basePoint: [0.65, 0.08],
    webcamDirection: [0.6, 0.15],
  } as RemoteObservation;
}
test("leaves calibrated poses, isolated pitch or distance changes, and unsupported measurements alone", () => {
  for (const o of [
    frame(0, 0.1),
    frame(0, 0.3, 0.1),
    frame(0, 0.1, 0.1),
    frame(0, 0.3, 0.1, 0.2),
    { ...frame(0), singleRgbEye: "leftEye" as const },
    { ...frame(0), basePoint: null },
    frame(0, NaN),
  ]) {
    expect(create().update(point, o)).toEqual(point);
  }
});
test("closer pitched gaze recovers upper range, resets after loss and returns without residual drift", () => {
  const guard = create();
  const first = guard.update(point, frame(0))!;
  expect(first[1]).toBeLessThan(point[1]);
  for (let i = 1; i < 30; i++) guard.update(point, frame(i * 50));
  expect(guard.update(point, frame(1500))![1]).toBeLessThan(first[1]);
  expect(guard.update(null, frame(1550))).toBeNull();
  expect(guard.update(point, frame(1600))).toEqual(first);
  expect(guard.update(point, frame(1900))).toEqual(first);
  expect(guard.update(point, frame(1950, 0.1, 0.1))).toEqual(point);
});
test("horizontal expansion cannot push on-screen edges outside", () => {
  for (const x of [0, 0.04, 0.96, 1]) {
    const result = create().update([x, 0.5], frame(0, 0.28, 0.14, -0.52))!;
    expect(result[0]).toBeGreaterThanOrEqual(0);
    expect(result[0]).toBeLessThanOrEqual(1);
  }
});
