import { test, expect } from "bun:test";
import { RelativeRay, tangentAxes } from "./relative-ray";

import type {
  CalibrationSample,
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
function observation(
  timestamp: number,
  yaw: number,
  q: Point,
): RemoteObservation {
  return {
    timestamp,
    webcamDirection: q,
    pose: { yaw, pitch: 0.2, scale: 0.175 },
  } as RemoteObservation;
}
function calibrate(singular = false) {
  const samples: CalibrationSample[] = [];
  for (const x of [0.1, 0.9])
    for (const y of [0.1, 0.9])
      for (let i = 0; i < 4; i++)
        samples.push({
          target: [x, y],
          targetId: Math.floor(samples.length / 4),
          observation: {
            ...observation(i * 50, 0, singular ? [0, 0] : [0.5 - x, y - 0.5]),
            pose: { pitch: 0, yaw: 0, scale: 0.12 },
          },
        } as CalibrationSample);
  return new RelativeRay({ pitch: 0, scale: 0.12 }, tangentAxes(samples));
}
test("relative correction requires displacement and a return to similar yaw and pitch", () => {
  const ray = calibrate();
  const p: Point = [0.25, 0.5],
    q: Point = [0.55, 0.5];
  ray.update(p, observation(0, 0, [0.25, 0]), false);
  expect(ray.update(p, observation(50, 0.3, [0.25, 0]), false)).toEqual(p);
  const next = ray.update(q, observation(100, 0, [-0.15, 0]), false)!;
  expect(next[0]).toBeGreaterThan(0.55);
  expect(next[0]).toBeLessThan(0.57);
  expect(next[1]).toBe(0.5);
  expect(ray.update(null, observation(120, 0, [0, 0]), false)).toBeNull();
  expect(ray.update(q, observation(150, 0, [-0.15, 0]), false)).toEqual(q);
});
test("no correction after loss, a long gap, a failed fit, or an ongoing fixation", () => {
  const p: Point = [0.25, 0.5],
    q: Point = [0.55, 0.5];
  for (const [ray, t, anchored] of [
    [calibrate(), 300, false],
    [calibrate(), 100, true],
    [calibrate(true), 100, false],
    [new RelativeRay({ pitch: 0, scale: 0 }, undefined), 100, false],
  ] as const) {
    ray.update(p, observation(0, 0, [0.25, 0]), false);
    ray.update(p, observation(50, 0.3, [0.25, 0]), false);
    expect(ray.update(q, observation(t, 0, [-0.15, 0]), anchored)).toEqual(q);
  }
});
