import { expect, test } from "bun:test";
import type {
  RemoteObservation,
  Point,
} from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { TurnGuard } from "./turn-guard";

const center: Point = [0.5, 0.5];
const corner: Point = [0.1, 0.1];
function sample(timestamp: number, yaw = 0.5) {
  return {
    timestamp,
    pose: { kind: "face", yaw },
    vectors: { leftEye: {}, rightEye: {} },
  } as RemoteObservation;
}
function anchored() {
  const guard = new TurnGuard();
  expect(guard.update(corner, sample(0, 0), 0)).toEqual(corner);
  return guard;
}
test("a turn needs a recent neutral anchor and correction stays bounded", () => {
  expect(new TurnGuard().update(center, sample(100), 0)).toEqual(center);
  const guard = anchored();
  const p = guard.update(center, sample(100), 0)!;
  expect(p[0]).toBeLessThan(center[0]);
  expect(Math.hypot(p[0] - 0.5, p[1] - 0.5)).toBeCloseTo(0.18);
  for (let t = 200; t <= 1400; t += 100) guard.update(center, sample(t), 0);
  expect(guard.update(center, sample(1500), 0)).toEqual(center);
});
test("gaps, new epochs and missing measurements discard the anchor", () => {
  expect(anchored().update(center, sample(201), 0)).toEqual(center);
  expect(anchored().update(center, sample(100), 1)).toEqual(center);
  const guard = anchored();
  expect(guard.update(null, sample(50), 0)).toBeNull();
  expect(guard.update(center, sample(100), 0)).toEqual(center);
  const legacy = anchored();
  legacy.update(center, { ...sample(50), vectors: undefined }, 0);
  expect(legacy.update(center, sample(100), 0)).toEqual(center);
});
test("a rapid gaze shift at fixed yaw releases the correction", () => {
  const guard = anchored();
  guard.update(center, sample(50), 0);
  const other: Point = [0.9, 0.5];
  expect(guard.update(other, sample(100), 0)).toEqual(other);
  expect(guard.update(other, sample(150), 0)).toEqual(other);
});
