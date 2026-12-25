import { test, expect } from "bun:test";
import { Impulse } from "./impulse";
import type {
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
const sample = (timestamp: number, x: number, yaw = 0.3) =>
  ({
    timestamp,
    pose: { yaw, pitch: 0, roll: 0 },
    quality: 0.95,
    webcamDirection: [-x, 0],
    feature: [0, 0, -x / 3, 0, -x / 3, 0],
  }) as RemoteObservation;
const a: Point = [0.15, 0.52],
  b: Point = [0.47, 0.52];
test("transient horizontal lead cannot exceed 8% and never feeds itself", () => {
  const g = new Impulse();
  expect(g.update(a, a, sample(0, 0), true)).toBe(a);
  expect(g.update(b, b, sample(50, 0.3), true)?.[0]).toBeCloseTo(0.55);
  expect(g.update(b, b, sample(100, 0.3), true)).toBe(b);
});
test("stationary iris, moving head, tracking gap or unsupported pose disable extrapolation", () => {
  for (const [s, free] of [
    [sample(50, 0), true],
    [sample(50, 0.3, 0.42), true],
    [sample(200, 0.3), true],
    [sample(50, 0.3), false],
  ] as const) {
    const g = new Impulse();
    g.update(a, a, sample(0, 0), true);
    expect(g.update(b, b, s, free)).toBe(b);
  }
});
