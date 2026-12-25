import { expect, test } from "bun:test";
import { TrackingEngine } from "../engine";
import { WEBCAM_QUICK_TARGETS as dots } from "../algorithm/adaptive-calibration";
import { AbsoluteGaze } from "./absolute-gaze";
import { TurnPursuit, turnReferences } from "./pursuit";
import {
  measurement,
  training,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/preview";
import type { RemoteObservation } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function observation(
  timestamp: number,
  yaw: number,
  x = 0.5,
  y = 0.5,
): RemoteObservation {
  // Synthetic binocular camera. Yaw counter-rotates the iris when gaze is fixed.
  const ix = 0.15 * (0.5 - x) - 0.35 * yaw;
  const iy = 0.1 * (y - 0.5);
  return {
    timestamp,
    width: 1280,
    height: 720,
    quality: 1,
    method: "webcam",
    eyes: [],
    faceBox: null,
    reason: null,
    processingMs: 0,
    pose: {
      kind: "face",
      x: 0.5,
      y: 0.5,
      scale: 0.13 * Math.cos(yaw),
      yaw,
      pitch: 0,
      roll: 0,
    },
    feature: [x, y, ix - 0.03, iy, ix + 0.03, iy, ...Array(23).fill(0)],
    basePoint: [x, y],
    baseModelVersion: "blazegaze-v1",
    webcamDirection: [(0.5 - x) * 0.6, (y - 0.5) * 0.5],
  };
}

const samples = dots.flatMap((target, targetId) =>
  Array.from({ length: 24 }, (_, i) => ({
    target,
    targetId,
    observation: observation(targetId * 2400 + i * 50, 0, ...target),
  })),
);
function calibratedEngine() {
  const engine = new TrackingEngine();
  engine.handle({
    type: "fit",
    mode: "webcam",
    samples: training(samples),
    viewport: { width: 1440, height: 900 },
  });
  return engine;
}
test("gradual eye movements at a held turn escape the pre-turn fixation at different camera rates", () => {
  const engine = calibratedEngine();
  let sequence = 0,
    epoch = 0;
  for (const hz of [15, 30, 60]) {
    for (const turn of [-0.55, 0.55]) {
      for (const [dx, dy] of [
        [0.25, 0],
        [-0.12, 0],
        [0, 0.12],
        [0, -0.25],
      ]) {
        epoch++;
        let last;
        for (let i = 0; i <= Math.ceil(2.75 * hz); i++) {
          const t = (1000 * i) / hz;
          const yaw =
            turn * Math.min(1, Math.max(0, (t - 1000) / 400)) +
            0.005 * Math.sin(t / 160);
          const amount = Math.min(1, Math.max(0, (t - 2000) / 500));
          const o = observation(t, yaw, 0.5 + amount * dx, 0.5 + amount * dy);
          last = engine.handle({
            type: "frame",
            epoch,
            sequence: sequence++,
            observation: measurement(o),
          }).point;
          if (t === 2000)
            expect(Math.hypot(last![0] - 0.5, last![1] - 0.5)).toBeLessThan(
              0.03,
            );
        }
        expect(last).toBeTruthy();
        expect(
          Math.hypot(last![0] - 0.5 - dx, last![1] - 0.5 - dy),
        ).toBeLessThan(0.035);
      }
    }
  }
});
test("one spike, eye disagreement, head rotation and loss cannot release a stable fixation", () => {
  for (const cause of [
    "spike",
    "disagreement",
    "head",
    "loss",
    "gap",
    "low quality",
  ]) {
    const tracker = new TurnPursuit(
      turnReferences(samples, new AbsoluteGaze(samples).camera),
    );
    for (let i = 0; i < 12; i++) {
      const moved = i >= 6;
      const t = 50 * i + (moved && cause === "gap" ? 300 : 0);
      const yaw = moved && cause === "head" ? 0.45 : 0.55;
      const o = observation(
        t,
        yaw,
        moved && cause !== "head" && (cause !== "spike" || i === 6)
          ? 0.65
          : 0.5,
      );
      if (moved && cause === "disagreement") o.feature![4] = 0.03 - 0.35 * yaw;
      if (moved && cause === "low quality") o.quality = 0.45;
      if (i === 6 && cause === "loss") o.reason = "unavailable";
      expect(tracker.update(o, o.basePoint!, [0.5, 0.5])).toBeFalse();
    }
  }
});

test("a fast combined turn and glance reaches the new fixation without waiting for head stillness", () => {
  const engine = calibratedEngine();
  let sequence = 0,
    epoch = 0;
  for (const hz of [15, 30, 60])
    for (const turn of [-0.55, 0.55])
      for (const delay of [-50, 0, 100, 250]) {
        for (const [dx, dy] of [
          [0, 0],
          [0.12, 0],
          [-0.35, 0],
          [0, 0.25],
          [0, -0.12],
          [-0.2, 0.2],
        ]) {
          epoch++;
          for (let i = 0; i <= hz * 1.6; i++) {
            const t = (1000 * i) / hz;
            const yaw = turn * Math.min(1, Math.max(0, (t - 1000) / 140));
            const amount = Math.min(1, Math.max(0, (t - 1000 - delay) / 100));
            const o = observation(t, yaw, 0.5 + amount * dx, 0.5 + amount * dy);
            const p = engine.handle({
              type: "frame",
              epoch,
              sequence: sequence++,
              observation: measurement(o),
            }).point!;
            if (t >= 1220 + delay || (!dx && !dy))
              expect(Math.hypot(p[0] - 0.5 - dx, p[1] - 0.5 - dy)).toBeLessThan(
                0.035,
              );
          }
        }
      }
});
