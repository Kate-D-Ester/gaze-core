import { TurnReference } from "./turn-reference";
import { test, expect } from "bun:test";
import { TurnFixation } from "./fixation";
import { BinocularCheck } from "./disagreement";
import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function sample(time: number, yaw: number, change = 0) {
  return {
    time,
    pose: [yaw, 0, 0, 1, 1],
    iris: [-0.35 * yaw + change, 0] as Point,
    direction: [2 * change, 0] as Point,
    appearance: [0.5 - 2 * change, 0.5] as Point,
  };
}
test("counter-rotation stabilizes gaze and gradual eye motion releases the reference", () => {
  const tracker = new TurnFixation();
  tracker.update([0.5, 0.5], sample(0, 0), 0, 0, 0, 0);
  const p: Point = [0.39, 0.5];
  expect(tracker.update(p, sample(100, 0.5), 0.5, 0, 0, 0)[0]).toBeGreaterThan(
    0.46,
  );
  let result: Point = p;
  for (let i = 1; i <= 5; i++)
    result = tracker.update(
      p,
      sample(100 + i * 100, 0.5, 0.01 * i),
      0.5,
      0,
      0,
      0,
    );
  expect(result).toEqual(p);
  tracker.reset();
  expect(tracker.update(p, sample(800, 0.5), 0.5, 0, 0, 0)).toEqual(p);
});
test("only use the extended direction guard after a supported turn and discard it on loss", () => {
  const check = new BinocularCheck(0);
  const observation = (timestamp: number, yaw: number) =>
    ({
      timestamp,
      pose: { yaw },
      feature: [0, 0, 0, 0, 0.1, 0],
      webcamDirection: [0.9, 0],
    }) as RemoteObservation;
  const a: Point = [0.5, 0.5],
    b: Point = [0.9, 0.9];
  expect(check.update(a, observation(10, 0), null)).toEqual(a);
  expect(check.update(b, observation(80, 0.65), a)).toEqual(a);
  expect(check.update(null, observation(130, 0.65), a)).toBeNull();
  expect(check.update(b, observation(180, 0.65), null)).toEqual(b);
});
test("conflicting signals retain a fixation, then an intentional glance releases it", () => {
  const g = new TurnFixation();
  const center: Point = [0.5, 0.5],
    next: Point = [0.25, 0.5];
  g.update(center, sample(0, 0), 0, 0, 0, 0);
  g.update(center, sample(50, 0.5), 0.5, 0, 0, 0);
  const conflict = sample(100, 0.5, 0.15);
  conflict.appearance = [0.8, 0.5];
  expect(g.update(next, conflict, 0.5, 0, 0, 0)[0]).toBeGreaterThan(0.4);
  expect(g.update(next, sample(150, 0.5, 0.15), 0.5, 0, 0, 0)).toEqual(next);
});

test("a simultaneous head turn and glance releases the old point after confirmation", () => {
  for (const sign of [-1, 1]) {
    const tracker = new TurnFixation();
    tracker.update([0.5, 0.5], sample(0, 0), 0, 0, 0, 0);
    const yaw = sign * 0.5;
    const next: Point = [0.5 - sign * 0.3, 0.5];
    tracker.update(next, sample(80, yaw, sign * 0.15), yaw, 0, 0, 0);
    expect(tracker.anchored).toBe(true);
    const p = tracker.update(next, sample(130, yaw, sign * 0.15), yaw, 0, 0, 0);
    expect(tracker.anchored).toBe(false);
    expect(p).toEqual(next);
  }
});
test("turning with counter-rotating eyes does not trigger joint release", () => {
  const tracker = new TurnFixation();
  tracker.update([0.5, 0.5], sample(0, 0), 0, 0, 0, 0);
  for (const time of [80, 130, 180]) {
    const s = sample(time, 0.5);
    s.appearance = [0.2, 0.5];
    s.direction = [0.3, 0];
    tracker.update([0.2, 0.5], s, 0.5, 0, 0, 0);
    expect(tracker.anchored).toBe(true);
  }
});

test("a steady turn holds for twelve seconds and releases for a slow scan", () => {
  for (const sign of [-1, 1]) {
    const tracker = new TurnFixation();
    tracker.update([0.5, 0.5], sample(0, 0), 0, 0, 0, 0);
    const yaw = sign * 0.5;
    let settled = 0;
    for (let t = 50; t <= 12000; t += 50) {
      const [x] = tracker.update(
        [0.5 - sign * 0.16, 0.5],
        sample(t, yaw),
        yaw,
        0,
        0,
        0,
      );
      if (t === 2000) settled = x;
      if (t > 2000) expect(Math.abs(x - settled)).toBeLessThan(0.005);
    }
    expect(tracker.anchored).toBe(true);
    for (let i = 1; i <= 40; i++) {
      const change = sign * i * 0.0015;
      tracker.update(
        [0.5 - sign * 0.16 - 2 * change, 0.5],
        sample(12000 + i * 50, yaw, change),
        yaw,
        0,
        0,
        0,
      );
    }
    expect(tracker.anchored).toBe(false);
  }
});

test("close-range compensation stays stable through a hold and resets on loss", () => {
  const turn = new TurnReference();
  const center: Point = [0.5, 0.5];
  const turned: Point = [0.41, 0.5];
  for (let t = 0; t <= 250; t += 50) turn.update(center, center, t, 0, 0.2);
  for (let t = 300; t <= 8000; t += 50) {
    const [x] = turn.update(turned, center, t, 0.3, 0.2);
    if (t >= 500) expect(x).toBeCloseTo(0.4865);
  }
  expect(turn.update(turned, center, 8500, 0.3, 0.2)).toEqual(turned);
});
