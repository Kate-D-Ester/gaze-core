import { BinocularCheck } from "./disagreement";
import { test, expect } from "bun:test";
import { MovementGuard } from "./movement";
import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
const ref = { x: 0.5, yaw: 0, pitch: 0.1, scale: 0.1 };
function frame(timestamp: number, yaw: number, dir = 0): RemoteObservation {
  return {
    timestamp,
    pose: {
      ...ref,
      kind: "face",
      x: 0.5,
      y: 0.5,
      roll: 0,
      yaw,
      scale: ref.scale * Math.cos(yaw),
    },
    quality: 1,
    webcamDirection: [dir, 0.1],
    basePoint: [0.5 - dir, 0.3],
  } as RemoteObservation;
}
const guard = () => new MovementGuard(Array(5).fill(ref));
const a: Point = [0.25, 0.5],
  b: Point = [0.75, 0.8];
test("stationary frontal gaze ignores spurious correction with no depth change", () => {
  const g = guard();
  expect(g.update(a, b, frame(0, 0))).toEqual(a);
  expect(g.update(b, a, frame(50, 0.002))).toEqual(b);
});
test("motion without matching eye evidence cannot jump to a distant location in one frame", () => {
  const g = guard();
  g.update(a, a, frame(0, 0.35));
  const result = g.update(b, b, frame(50, 0.45))!;
  expect(Math.hypot(result[0] - a[0], result[1] - a[1])).toBeLessThanOrEqual(
    0.061,
  );
});
test("coherent gaze changes while turned bypass damping and loss clears old positions", () => {
  const g = guard();
  g.update(a, a, frame(0, 0.5));
  expect(g.update(b, b, frame(50, 0.5, -0.35))).toEqual(b);
  expect(g.update(null, null, frame(100, 0.5))).toBeNull();
  expect(g.update(a, a, frame(150, 0.5))).toEqual(a);
  expect(g.update(b, b, frame(400, 0.5))).toEqual(b);
});
test("a stable iris pair damps head drift more than a simultaneous iris shift", () => {
  function step(offset: number) {
    const g = guard();
    const sample = (t: number, yaw: number, v: number) => ({
      ...frame(t, yaw),
      feature: [0, 0, v, 0, v, 0],
    });
    g.update(a, a, sample(0, 0, 0));
    const next: Point = [a[0] + 0.08, a[1]];
    return g.update(next, next, sample(50, 0.06, offset))![0];
  }
  expect(step(0)).toBeGreaterThan(a[0]);
  expect(step(0)).toBeLessThan(step(0.09));
});
test("reversed iris offsets during a turn have bounded influence and cannot bridge gaps", () => {
  const sample = (t: number, inverted = false) => ({
    ...frame(t, 0.6),
    feature: [0, 0, 0, 0, inverted ? -0.1 : 0.1, 0],
  });
  const check = new BinocularCheck(0.1);
  expect(check.update(a, sample(50), null)).toEqual(a);
  expect(check.update(b, sample(100, true), a)).toEqual(a);
  const moved = check.update(b, sample(250, true), a)!;
  expect(moved[0]).toBeGreaterThan(a[0]);
  expect(moved[0]).toBeLessThan(b[0]);
  expect(check.update(b, sample(550, true), a)).toEqual(b);
  expect(check.update(null, sample(600), b)).toBeNull();
  expect(check.update(a, sample(650, true), null)).toEqual(a);
});
