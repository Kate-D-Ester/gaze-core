import { expect, test } from "bun:test";
import { Reacquisition } from "./recovery";
import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
const observation = (timestamp: number, single = false) =>
  ({
    timestamp,
    pose: { kind: "face", yaw: 0.48, pitch: 0.1, x: 0.5, y: 0.5, scale: 0.12 },
    quality: 1,
    singleRgbEye: single,
  }) as unknown as RemoteObservation;
const center: Point = [0.5, 0.5],
  edge: Point = [0.96, 0.92];
test("a one-eye spike after a short dropout is damped until binocular tracking resumes", () => {
  const guard = new Reacquisition();
  expect(guard.update(center, observation(0))).toEqual(center);
  expect(guard.update(null, observation(40))).toBeNull();
  expect(guard.update(edge, observation(80, true))).toEqual(center);
  expect(guard.update(edge, observation(120))).toEqual(edge);
});
test("low confidence never renews an old position", () => {
  const guard = new Reacquisition();
  guard.update(center, observation(0));
  const moving = guard.update(edge, observation(360, true))!;
  expect(moving[0]).toBeGreaterThan(0.5);
  expect(moving[0]).toBeLessThan(0.96);
  expect(guard.update(edge, observation(810, true))).toEqual(edge);
});
