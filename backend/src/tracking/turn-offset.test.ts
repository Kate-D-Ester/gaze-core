import { expect, test } from "bun:test";
import { TurnOffset } from "./turn-offset";
import type {
  RemoteObservation,
  Point,
} from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function frame(timestamp: number, yaw: number) {
  return {
    timestamp,
    width: 1280,
    height: 720,
    pose: { kind: "face", yaw },
  } as RemoteObservation;
}
const raw: Point = [0.55, 0.5];
function turn() {
  const tracker = new TurnOffset();
  for (let i = 0; i <= 10; i++)
    tracker.update([0.85 - 0.03 * i, 0.5], frame(i * 50, 0.05 * i), 0);
  return tracker;
}
test("a held turn retains an offset and passes through a new fixation", () => {
  const tracker = turn();
  let p = raw;
  for (let i = 11; i <= 60; i++)
    p = tracker.update(raw, frame(i * 50, 0.5), 0)!;
  expect(p[0]).toBeGreaterThan(0.65);
  const q = tracker.update([0.25, 0.7], frame(3050, 0.5), 0)!;
  expect(q[0] - p[0]).toBeCloseTo(-0.3);
  expect(q[1] - p[1]).toBeCloseTo(0.2);
  expect(tracker.update(raw, frame(3100, 0), 0)).toEqual(raw);
});
test("a discontinuity discards turn history", () => {
  for (const [time, epoch] of [
    [800, 0],
    [500, 0],
    [550, 1],
  ])
    expect(turn().update(raw, frame(time, 0.5), epoch)).toEqual(raw);
  const tracker = turn();
  expect(tracker.update(null, frame(550, 0.5), 0)).toBeNull();
  expect(tracker.update(raw, frame(600, 0.5), 0)).toEqual(raw);
  expect(
    turn().update(raw, { ...frame(550, 0.5), singleRgbEye: "rightEye" }, 0),
  ).toEqual(raw);
  expect(turn().update(raw, { ...frame(550, 0.5), width: 640 }, 0)).toEqual(
    raw,
  );
});
test("starting oblique cannot manufacture an offset", () => {
  const tracker = new TurnOffset();
  tracker.update(raw, frame(0, 0.45), 0);
  expect(tracker.update([0.1, 0.1], frame(50, 0.6), 0)).toEqual([0.1, 0.1]);
});
test("coherent iris motion weakens cancellation of an intentional shift", () => {
  const tracker = new TurnOffset();
  function eyes(time: number, yaw: number, x: number) {
    return {
      ...frame(time, yaw),
      vectors: { leftEye: { camera: [x, 0] }, rightEye: { camera: [x, 0] } },
    } as RemoteObservation;
  }
  tracker.update(raw, eyes(0, 0.1, 0), 0);
  const p = tracker.update([0.85, 0.5], eyes(110, 0.45, -0.14), 0)!;
  expect(p[0]).toBeGreaterThan(0.8);
});

test("responsive mode stops carrying the previous fixation across the screen", () => {
  for (const sign of [-1, 1]) {
    const t = new TurnOffset("responsive");
    for (let i = 0; i <= 10; i++)
      t.update(
        [0.5 + sign * (0.35 - 0.03 * i), 0.5],
        frame(i * 50, sign * 0.05 * i),
        0,
      );
    const held = t.update([0.5 + sign * 0.05, 0.5], frame(550, sign * 0.5), 0)!;
    expect((held[0] - 0.5) * sign).toBeGreaterThan(0.05);
    const opposite: Point = [0.5 - sign * 0.42, 0.5];
    t.update(opposite, frame(600, sign * 0.5), 0);
    expect(t.update(opposite, frame(650, sign * 0.5), 0)).toEqual(opposite);
  }
});
