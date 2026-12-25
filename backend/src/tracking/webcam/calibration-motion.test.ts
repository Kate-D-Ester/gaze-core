import { test, expect } from "bun:test";
import {
  firstRetry,
  recoverConsensus,
  prepareCalibration,
  recoverMovingHold,
} from "./calibration-motion";
import {
  WEBCAM_QUICK_TARGETS as dots,
  createAdaptiveCalibration,
  finishAdaptiveCapture,
} from "../algorithm/adaptive-calibration";
import type {
  CalibrationSample,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function fixture(count = 24): CalibrationSample[] {
  return dots.flatMap((target, targetId) =>
    Array.from({ length: count }, (_, i) => ({
      target,
      targetId,
      observation: {
        timestamp: targetId * 3000 + i * 50,
        width: 640,
        height: 480,
        quality: 0.9,
        reason: null,
        feature: [...target, 0],
        basePoint: [...target],
        baseModelVersion: "blazegaze-v1",
        pose: {
          kind: "face",
          yaw: 0.27 + Math.sin(i) * 0.01,
          pitch: 0.03,
          roll: 0,
          x: 0.5,
          y: 0.5,
          scale: 0.2,
        },
      } as RemoteObservation,
    })),
  );
}
test("preserves a steady off-axis setup, minimum holds and unsupported inputs", () => {
  for (const samples of [
    fixture(),
    fixture(18),
    fixture(17),
    fixture().slice(24),
  ]) {
    expect(prepareCalibration(samples)).toBe(samples);
  }
  const bad = fixture();
  bad[0].observation.pose = null;
  expect(prepareCalibration(bad)).toBe(bad);
});
test("removes early or late motion without moving a target or synthesizing readings", () => {
  const samples = fixture();
  const bad = samples.filter((s, i) =>
    s.targetId % 2 ? i % 24 < 6 : i % 24 >= 18,
  );
  for (const s of bad) {
    s.observation.pose!.yaw = 0.67;
    s.observation.basePoint = [0.5, 0.5];
  }
  const snapshot = structuredClone(samples);
  const out = prepareCalibration(samples);
  expect(samples).toEqual(snapshot);
  expect(out).toHaveLength(90);
  expect(
    out.every((s, i) => s === samples.filter((x) => !bad.includes(x))[i]),
  ).toBe(true);
  expect(
    finishAdaptiveCapture(
      createAdaptiveCalibration("webcam", false, false, true),
      out,
      { width: 1512, height: 949 },
    ).result,
  ).toBeTruthy();
  expect(prepareCalibration(out)).toBe(out);
});
test("translation, depth and tilt are independent of gaze target values", () => {
  const samples = fixture();
  for (const [i, s] of samples.entries())
    if (i % 24 >= 20) {
      const pose = s.observation.pose!;
      if (s.targetId === 0) pose.x += 0.14;
      else if (s.targetId === 1) pose.scale *= 1.4;
      else if (s.targetId === 2) pose.roll = 0.35;
      else if (s.targetId === 3) pose.y -= 0.12;
      else pose.pitch = -0.24;
    }
  expect(prepareCalibration(samples)).toHaveLength(100);
  for (const s of samples) s.target = [1 - s.target[0], 1 - s.target[1]];
  expect(prepareCalibration(samples)).toEqual(
    samples.filter((_, i) => i % 24 < 20),
  );
});
test("does not fabricate a frontal hold from a sweep or a fully turned dot", () => {
  const samples = fixture();
  for (const [i, s] of samples.entries()) {
    if (s.targetId === 1) s.observation.pose!.yaw = 0.7;
    if (s.targetId === 2) s.observation.pose!.yaw = (i % 24) / 24;
  }
  expect(prepareCalibration(samples)).toBe(samples);
});

test("moderate motion needs independent eye evidence", () => {
  const samples = fixture();
  const moving = samples.slice(0, 6);
  for (const s of moving) s.observation.pose!.yaw = 0.39;
  expect(prepareCalibration(samples)).toBe(samples);
  for (const s of moving) s.observation.basePoint = [0.9, 0.9];
  expect(prepareCalibration(samples)).toEqual(samples.slice(6));
});

test("a split hold with fewer than 18 consistent readings is left to the fitter", () => {
  const samples = fixture();
  for (const s of samples.slice(0, 7)) s.observation.pose!.yaw = 0.72;
  expect(prepareCalibration(samples)).toBe(samples);
});

test("isolates a single displaced hold only if implicated in the failed calibration", () => {
  const samples = fixture();
  const holds = dots.map((_, id) => samples.filter((s) => s.targetId === id));
  for (const s of holds[3]) s.observation.pose!.yaw = -0.1;
  expect(firstRetry(holds, [0, 3])).toEqual([3]);
  expect(firstRetry(holds, [1, 2])).toEqual([1, 2]);
  for (const s of holds[1]) s.observation.pose!.yaw = -0.1;
  expect(firstRetry(holds, [0, 1, 3])).toEqual([0, 1, 3]);
});
test("live recovery only selects measurements from a moving, failed dot", () => {
  const s = fixture();
  const holds = dots.map((_, i) => s.filter((r) => r.targetId === i));
  expect(recoverMovingHold(holds, [0])).toBeNull();
  for (const row of holds[0].slice(-9)) row.observation.pose!.yaw = 0.65;
  expect(recoverMovingHold(holds, [1])).toBeNull();
  const selected = recoverMovingHold(holds, [0])!;
  expect(selected).toHaveLength(114);
  expect(selected.slice(18)).toEqual(s.slice(24));
  expect(selected.every((row) => s.includes(row))).toBe(true);
});
test("last-resort pose selection keeps five complete chronological holds without inventing frames", () => {
  const rows = fixture();
  const holds = dots.map((_, i) => rows.filter((s) => s.targetId === i));
  for (const h of holds)
    for (const s of h.slice(0, 6)) s.observation.pose!.yaw = 0.7;
  expect(recoverConsensus(holds)).toEqual(holds.flatMap((h) => h.slice(6)));
  expect(recoverConsensus(holds.slice(1))).toBeNull();
  expect(recoverConsensus(holds.map((h) => h.slice(6)))).toBeNull();
  holds[0][5].observation.pose = null;
  expect(recoverConsensus(holds)).toBeNull();
});
