import { expect, test } from "bun:test";
import { TurnRelocation, HeldShift } from "./relocation";
import type {
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
const origin: Point = [0.25, 0.3],
  other: Point = [0.75, 0.4];
function frame(timestamp: number, yaw = 0.45) {
  return {
    timestamp,
    pose: {
      kind: "face",
      x: 0.5,
      y: 0.5,
      pitch: 0.25,
      yaw,
      roll: 0,
      scale: 0.1,
    },
  } as RemoteObservation;
}
test("stable held turn needs two consistent readings before release", () => {
  const r = new TurnRelocation();
  expect(r.confirmed(origin, frame(0), null)).toBeFalse();
  expect(r.confirmed(other, frame(50), origin)).toBeFalse();
  expect(r.confirmed(other, frame(100), origin)).toBeTrue();
  expect(r.confirmed(other, frame(150), origin)).toBeFalse();
});
test("isolated jumps, head movement, missing data, late confirmation and frontal holds do not release", () => {
  for (const [last, observation] of [
    [origin, frame(100)],
    [other, frame(100, 0.55)],
    [other, frame(100, 0)],
    [null, frame(100)],
    [other, frame(350)],
  ] as const) {
    const r = new TurnRelocation();
    r.confirmed(origin, frame(0), null);
    r.confirmed(other, frame(50), origin);
    expect(r.confirmed(last, observation, origin)).toBeFalse();
  }
});
test("two low-rate confirmations can span more than 260 ms without accepting a dropout", () => {
  const r = new TurnRelocation();
  expect(r.confirmed(origin, frame(0, 0.2), null)).toBeFalse();
  expect(r.confirmed(other, frame(140, 0.2), origin)).toBeFalse();
  expect(r.confirmed(other, frame(280, 0.2), origin)).toBeTrue();
});
test("a held shift requires corroborating iris, appearance and direction readings", () => {
  for (const consistent of [false, true]) {
    const r = new HeldShift();
    for (let i = 0; i < 8; i++) {
      const delta = i >= 4 ? 0.2 : 0;
      const moved = r.update(
        {
          ...frame(i * 55),
          feature: [0, 0, delta, 0, delta, 0],
          basePoint: [0.5 - delta, 0.5],
          webcamDirection: [consistent ? delta : 0, 0],
        },
        true,
      );
      expect(moved).toBe(consistent && i === 7);
    }
  }
});
