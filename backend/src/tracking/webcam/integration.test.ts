import { WebcamPrediction } from "../algorithm/calibration";
import { WebcamDisplayFilter } from "./point-filter";
import { SCREEN_ACCURACY_TARGETS } from "../../../../frontend/apps/web/src/features/tracking-calibration/screen-calibration";
import {
  areaTargets,
  recentAreaHold,
  recentCenterHold,
  fitAllQuarters,
} from "../../../../frontend/apps/web/src/features/tracking-calibration/session-alignment";
import { remoteTrackingPoint } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration";
import { expect, test } from "bun:test";
import { TrackingEngine } from "../engine";
import { WEBCAM_QUICK_TARGETS as dots } from "../algorithm/adaptive-calibration";
import { WebcamProfiles } from "./profiles";
import {
  measurement,
  training,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/preview";
import type {
  CalibrationSample,
  Point,
  RemoteCalibration,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { isRemoteCalibration } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration-profile-adapter";

const viewport = { width: 1440, height: 900 };
const samples: CalibrationSample[] = dots.flatMap((target, targetId) =>
  Array.from({ length: 24 }, (_, i) => {
    const [x, y] = target;
    const irisX = (0.5 - x) * 0.15,
      irisY = (y - 0.5) * 0.1;
    return {
      target,
      targetId,
      observation: {
        timestamp: targetId * 2400 + i * 50,
        width: 1280,
        height: 720,
        quality: 1,
        feature: [x, y, irisX - 0.03, irisY, irisX + 0.03, irisY],
        basePoint: [x, y],
        baseModelVersion: "blazegaze-v1",
        webcamDirection: [(0.5 - x) * 0.6, (y - 0.5) * 0.5],
        pose: {
          kind: "face",
          x: 0.5,
          y: 0.5,
          scale: 0.13,
          yaw: 0,
          pitch: 0,
          roll: 0,
        },
        reason: null,
        method: "webcam",
        processingMs: 0,
        eyes: [],
        faceBox: null,
      },
    };
  }),
);
const fit = {
  type: "fit",
  mode: "webcam",
  samples: training(samples),
  viewport,
};
const capture = {
  ...fit,
  type: "calibrate",
  phase: "personal",
  candidate: null,
  training: [],
  quickWebcam: true,
  refineAfterHead: false,
  headMovement: false,
};
function frameObservation(i: number) {
  const sample = samples[i ? 24 : 0].observation;
  return {
    ...sample,
    timestamp: 20000 + i * 50,
    pose: { ...sample.pose!, yaw: i ? 0.34 : 0 },
  };
}
function frame(i: number, epoch = 0) {
  return {
    type: "frame",
    epoch,
    sequence: i,
    observation: measurement(frameObservation(i)),
    display: { alignment: null, offset: [0, 0] },
  };
}
function restore(
  profiles: WebcamProfiles,
  owner: string,
  model: RemoteCalibration,
) {
  const engine = new TrackingEngine({ profiles, owner });
  engine.handle({ type: "restore", model: JSON.parse(JSON.stringify(model)) });
  return engine;
}
test("a five-dot calibration restores the same prediction on a new connection without sharing motion history or crossing accounts", () => {
  const profiles = new WebcamProfiles();
  const scope = { owner: "A", profiles };
  const response = new TrackingEngine(scope).handle(capture);
  if (!("state" in response) || !response.state?.result)
    throw Error("failed calibration");
  const model = response.state.result.model;
  expect(isRemoteCalibration(JSON.parse(JSON.stringify(model)))).toBe(true);
  expect(response.state.training).toHaveLength(120);
  expect(JSON.stringify(response)).not.toContain('"observation"');
  expect(profiles.get("A", model)).toBeDefined();
  expect(
    profiles.get("A", { ...model, regularization: model.regularization + 1 }),
  ).toBeUndefined();
  expect(profiles.get("B", model)).toBeUndefined();
  const reconnected = restore(profiles, "A", model);
  const other = restore(profiles, "B", model);
  const baseline = new WebcamPrediction(model);
  const filter = new WebcamDisplayFilter();
  const direct = new TrackingEngine(scope);
  direct.handle(fit);
  let difference = false;
  for (let i = 0; i < 8; i++) {
    const msg = frame(i);
    const expected = filter.update(
      baseline.predict(frameObservation(i), msg.epoch),
      msg.observation.timestamp,
      msg.epoch,
    );
    const actual = reconnected.handle(msg);
    expect(actual.point).not.toBeNull();
    expect(actual.point).toEqual(direct.handle(msg).point);
    expect(actual).toHaveProperty("stabilized", true);
    const fallback = other.handle(msg);
    expect(fallback).toHaveProperty("stabilized", true);
    expect(fallback.point).toEqual(expected);
    if (JSON.stringify(actual.point) !== JSON.stringify(expected))
      difference = true;
  }
  expect(difference).toBe(true);
  expect(reconnected.handle(frame(8, 1)).point).toEqual(
    restore(profiles, "A", model).handle(frame(8, 1)).point,
  );
  const lost = frame(9, 1);
  lost.observation.unavailable = true;
  expect(reconnected.handle(lost).point).toBeNull();
  expect(() => reconnected.handle(lost)).toThrow("Out of order");
});
test("both calibration entry points trim motion outliers, preserve the response format and reject incomplete holds", () => {
  const frames = structuredClone(fit.samples);
  for (const s of frames.slice(24, 29)) s.observation.pose!.yaw = 0.5;
  const engine = new TrackingEngine();
  const response = engine.handle({ ...capture, samples: frames });
  if (!("state" in response) || !response.state?.result)
    throw Error("failed calibration");
  expect(response.state.training).toHaveLength(115);
  expect(response.state.result.model).toEqual(
    engine.handle({ ...fit, samples: frames }).model!,
  );
  expect(response.state.training[24]).toEqual([
    frames[29].observation.timestamp,
    1,
  ]);
  expect(() => engine.handle({ ...fit, samples: frames.slice(7) })).toThrow(
    "Calibration failed",
  );
});
test("expired and evicted fits leave the standard profile usable", () => {
  const profiles = new WebcamProfiles(1);
  const model = new TrackingEngine({ profiles, owner: "A" }).handle(fit).model!;
  const ref = profiles.get("A", model)!;
  expect(ref).toBeDefined();
  profiles.set("B", model, ref);
  expect(profiles.get("A", model)).toBeUndefined();
  const expired = new WebcamProfiles(1, 0);
  expired.set("A", model, ref);
  expect(expired.get("A", model)).toBeUndefined();
  expect(restore(expired, "A", model).handle(frame(0)).point).not.toBeNull();
});

test("a spare single-eye frame does not disable compensation or make an incomplete binocular hold eligible", () => {
  const profiles = new WebcamProfiles();
  const scope = { owner: "A", profiles };
  const frames = structuredClone(fit.samples);
  frames[0].observation.singleRgbEye = "leftEye";
  const model = new TrackingEngine(scope).handle({
    ...fit,
    samples: frames,
  }).model!;
  expect(model.sampleCount).toBe(119);
  expect(profiles.get("A", model)).toBeDefined();
  for (const s of frames.slice(0, 7)) s.observation.singleRgbEye = "leftEye";
  const fallback = new TrackingEngine(scope).handle({
    ...fit,
    samples: frames,
  }).model!;
  expect(fallback.sampleCount).toBe(120);
  expect(profiles.get("A", fallback)).toBeUndefined();
});
test("camera clock rollback and tracking gaps start a fresh gaze history", () => {
  const profiles = new WebcamProfiles();
  const model = new TrackingEngine({ profiles, owner: "A" }).handle(fit).model!;
  const engine = restore(profiles, "A", model);
  for (const [i, t] of [20, 40, 60, 1, 2000].entries()) {
    const msg = frame(i);
    msg.observation.timestamp = t;
    const result = engine.handle(msg);
    if (t === 1 || t === 2000)
      expect(result.point).toEqual(
        restore(profiles, "A", model).handle(msg).point,
      );
  }
});

test("restored webcam display points without turn references get server jitter control only", () => {
  const model = new TrackingEngine().handle(fit).model!;
  const engine = restore(new WebcamProfiles(), "A", model);
  const raw = restore(new WebcamProfiles(), "A", model);
  const first = frame(0);
  const initial = engine.handle(first).point!;
  for (const i of [1, 2, 3, 4]) {
    const msg = frame(0, i === 3 ? 1 : 0);
    msg.sequence = i;
    msg.observation.timestamp += i * 40;
    msg.observation.basePoint = [i === 2 ? 0.9 : 0.51, 0.5];
    const reference = raw.handle({ ...msg, display: undefined });
    expect(reference).not.toHaveProperty("stabilized");
    const response = engine.handle(msg);
    expect(response).toHaveProperty("stabilized", true);
    if (i === 1) {
      const x = response.point![0];
      expect(x).toBeGreaterThan(initial[0]);
      expect(x).toBeLessThan(reference.point![0]);
    } else expect(response.point).toEqual(reference.point);
  }
});

test("movement adjustments retain the owner's compensation and apply once after tracking", () => {
  const profiles = new WebcamProfiles();
  const base = new TrackingEngine({ profiles, owner: "A" }).handle(fit).model!;
  const drift = {
    axis: "yaw" as const,
    reference: 0,
    travel: 0.34,
    correction: [0.02, -0.03] as [number, number],
  };
  const gain = { ...base, webcamTurnGain: 0.2 };
  const adjusted = { ...base, webcamDrift: drift };
  expect(profiles.get("A", gain)).toBe(profiles.get("A", base));
  expect(profiles.get("B", adjusted)).toBeUndefined();
  const plain = restore(profiles, "A", base);
  const vertical = restore(profiles, "A", gain);
  const moved = restore(profiles, "A", adjusted);
  const reset = restore(profiles, "A", { ...adjusted, webcamDrift: undefined });
  for (let i = 0; i < 12; i++) {
    const msg = frame(i);
    const p = plain.handle(msg).point!;
    const a = vertical.handle(msg),
      b = moved.handle(msg);
    expect(a.point![0]).toBeCloseTo(p[0], 8);
    expect(a.point![1]).toBeCloseTo(p[1] + (i ? 0.048 : 0), 8);
    expect(b.point![0]).toBeCloseTo(p[0] + (i ? 0.02 : 0), 8);
    expect(b.point![1]).toBeCloseTo(p[1] - (i ? 0.03 : 0), 8);
    expect(reset.handle(msg).point).toEqual(p);
  }
});

test("quarter refinement, recenter and manual offset use one compensated estimate across poses", () => {
  const profiles = new WebcamProfiles();
  const model = new TrackingEngine({ profiles, owner: "A" }).handle(fit).model!;
  const engine = restore(profiles, "A", model);
  const plain = restore(profiles, "A", model);
  const display = {
    offset: [0.01, 0],
    alignment: {
      method: "translation",
      targetCount: 5,
      verified: false,
      offset: [0, 0.01],
      areas: {
        "top-left": [
          [0.04, 0.03],
          [0.04, 0.03],
          [0.04, 0.03],
        ],
      },
    },
  };
  for (const [i, [yaw, x, weight]] of [
    [0, 0.5, 1],
    [0.34, 0.5, 0.5],
    [0, 0.65, 0],
    [0, 0.5, 1],
  ].entries()) {
    const msg = frame(1, i);
    msg.sequence = i;
    msg.observation.pose!.yaw = yaw;
    msg.observation.pose!.x = x;
    msg.observation.pose!.scale = 0.13 * Math.cos(yaw);
    const result = engine.handle({ ...msg, display });
    if (!("areaWeight" in result) || !result.point)
      throw Error("missing weight");
    expect(result.point).toEqual(plain.handle(msg).point!);
    expect(result.areaWeight).toBeCloseTo(weight, 1);
    expect(result.calibrated![0]).toBeCloseTo(
      result.point[0] + 0.01 + 0.04 * result.areaWeight!,
      7,
    );
    expect(result.calibrated![1]).toBeCloseTo(
      result.point[1] + 0.01 + 0.03 * result.areaWeight!,
      7,
    );
  }
});

test("five setup dots, five checks and all 21 refinement holds keep the spatial fit and improve a separate target", () => {
  const profiles = new WebcamProfiles();
  const model = new TrackingEngine({ profiles, owner: "A" }).handle(fit).model!;
  const engine = restore(profiles, "A", model);
  let sequence = 0;
  // A consistent horizontal bias in one quarter. Calibration and check
  // locations are never passed to the live predictor.
  function observe([tx, y]: Point) {
    const x = tx - (tx < 0.5 && y < 0.5 ? 0.025 : 0);
    const ix = (0.5 - x) * 0.15,
      iy = (y - 0.5) * 0.1;
    return {
      ...samples[0].observation,
      timestamp: ++sequence * 60,
      basePoint: [x, y] as Point,
      feature: [x, y, ix - 0.03, iy, ix + 0.03, iy],
      webcamDirection: [(0.5 - x) * 0.6, (y - 0.5) * 0.5] as Point,
    };
  }
  function hold(target: Point, targetId: number) {
    const attempts = Array.from({ length: 30 }, () => {
      const o = observe(target);
      const r = engine.handle({
        type: "frame",
        epoch: 0,
        sequence,
        observation: measurement(o),
        display: { alignment: null, offset: [0, 0] },
      });
      if (!("areaWeight" in r) || !r.point)
        throw Error("lost compensated reading");
      return {
        target,
        targetId,
        timestamp: o.timestamp,
        point: r.point,
        areaWeight: r.areaWeight,
      };
    });
    const latest = targetId === 20 ? recentCenterHold : recentAreaHold;
    return latest(attempts, (r) => r.timestamp);
  }
  const reference = SCREEN_ACCURACY_TARGETS.flatMap(hold);
  const dots = areaTargets("all");
  expect(SCREEN_ACCURACY_TARGETS.length + dots.length + model.targetCount).toBe(
    31,
  );
  const readings = dots.slice(0, -1).flatMap(hold);
  const center = hold(dots.at(-1)!, 20);
  const result = fitAllQuarters(
    readings,
    center,
    viewport,
    [0, 0],
    {},
    reference,
  );

  expect(result.improved).toEqual(["top-left"]);
  const alignment = {
    method: "translation" as const,
    offset: [0, 0] as Point,
    targetCount: 5,
    verified: false as const,
    areas: result.areas,
  };
  const point: Point = [0.18, 0.22];
  let obs = observe(point);
  for (let i = 0; i < 8; i++) {
    engine.handle({
      type: "frame",
      epoch: 0,
      sequence,
      observation: measurement(obs),
      display: { alignment, offset: [0, 0] },
    });
    obs = observe(point);
  }
  const response = engine.handle({
    type: "frame",
    epoch: 0,
    sequence,
    observation: measurement(obs),
    display: { alignment, offset: [0, 0] },
  });
  if (!("areaWeight" in response) || !response.calibrated || !response.point)
    throw Error("missing result");
  expect(response.calibrated).toEqual(
    remoteTrackingPoint(response.point, alignment, [0, 0], model, {
      ...obs,
      serviceAreaWeight: response.areaWeight,
    })!,
  );
  expect(Math.abs(response.calibrated[0] - point[0])).toBeLessThan(
    Math.abs(response.point[0] - point[0]),
  );
});
