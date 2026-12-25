import { test, expect } from "bun:test";

import { VerticalGlance } from "./vertical-glance";
import { CornerCorrection } from "./corners";

import type {
  Point,
  CalibrationSample,
  RemoteObservation,
  RemoteCalibration,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function sample(timestamp: number, y: number): RemoteObservation {
  return {
    timestamp,
    pose: { kind: "face", yaw: 0, pitch: 0.1, scale: 0.1 },
    quality: 1,
    webcamDirection: [0.5, y],
    basePoint: [0.5, y],
    feature: [0, 0, 0.5, y / 10, 0.5, y / 10],
  } as RemoteObservation;
}
test("a released upward glance needs agreement and never overshoots its estimate", () => {
  const p: Point = [0.5, 0.6],
    r: Point = [0.5, 0.3];
  for (const bad of [
    undefined,
    { singleRgbEye: "rightEye" },
    { quality: 0.6 },
    { basePoint: [0.5, 0.6] },
    { pose: { yaw: 0.4, pitch: 0.1 } },
    { timestamp: 290 },
  ]) {
    const g = new VerticalGlance();
    g.update(p, p, sample(0, 0.6), true);
    const out = g.update(
      p,
      r,
      { ...sample(55, 0.3), ...bad } as RemoteObservation,
      false,
    )!;
    if (bad) expect(out).toBe(p);
    else {
      expect(out[0]).toBe(p[0]);
      expect(out[1]).toBeLessThan(0.6);
      expect(out[1]).toBeGreaterThanOrEqual(0.3);
    }
  }
  const g = new VerticalGlance();
  g.update(p, p, sample(0, 0.6), true);
  expect(g.update(p, r, sample(55, 0.3), true)).toBe(p);
  expect(g.update(null, r, sample(75, 0.3), false)).toBeNull();
  expect(g.update(p, r, sample(95, 0.3), false)).toBe(p);
});
const targets: Point[] = [
  [0.5, 0.5],
  [0.04, 0.04],
  [0.96, 0.04],
  [0.04, 0.96],
  [0.96, 0.96],
];
function calibrate(missing = false) {
  const rows = targets.slice(0, missing ? 4 : 5).flatMap((target, targetId) =>
    Array.from(
      { length: 18 },
      (_, i) =>
        ({
          targetId,
          target,
          observation: {
            ...sample(i, target[1]),
            basePoint: targetId === 1 ? [0.08, 0.06] : target,
          },
        }) as CalibrationSample,
    ),
  );
  const id = {
    coefficients: [
      [0, 1, 0],
      [0, 0, 1],
    ],
    featureScale: [1, 1],
    featureMean: [0, 0],
  };
  return new CornerCorrection(
    rows,
    {
      ...id,
      inputKind: "base-point",
      webcamDirection: id,
    } as unknown as RemoteCalibration,
    (o) => o.basePoint ?? null,
  );
}
test("corner errors stay local, preserve center and respect missing calibration", () => {
  const c = calibrate(),
    o = sample(1, 0.5),
    p: Point = [0.09, 0.08];
  const a = c.update(p, o)!;
  expect(a[0]).toBeCloseTo(0.07);
  expect(a[1]).toBeCloseTo(0.07);
  for (const q of [
    [0.94, 0.06],
    [0.5, 0.5],
    [0, 0],
  ] as Point[])
    expect(c.update(q, o)).toEqual(q);
  expect(c.update(p, { ...o, singleRgbEye: "leftEye" })).toBe(p);
  expect(c.update(null, o)).toBeNull();
  expect(calibrate(true).update(p, o)).toBe(p);
});
test("at closer range only corroborated outward evidence can extend the corner", () => {
  const c = calibrate(),
    p: Point = [0.88, 0.1],
    o = {
      ...sample(0, 0.5),
      pose: { kind: "face", yaw: 0, pitch: 0.3, scale: 0.145 },
      webcamDirection: [1.04, 0.18],
      basePoint: [0.88, 0.04],
    } as RemoteObservation;
  const a = c.update(p, o)!;
  expect(a[0]).toBeGreaterThan(p[0]);
  expect(a[0]).toBeLessThan(1);
  expect(a[1]).toBeLessThan(p[1]);
  expect(c.update(p, { ...o, basePoint: [0.25, 0.76] })).toEqual(p);
});
