import { TurnReference } from "./turn-reference";
import { lateralBalance } from "./lateral";
import { projectRemoteMapping } from "../algorithm/calibration";
import type {
  CalibrationSample,
  RemoteCalibration,
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
const unit = (v: number) => Math.min(1, Math.max(0, v));
export function verticalReference(samples: CalibrationSample[]) {
  const ref = (fn: (o: RemoteObservation) => number) =>
    median(samples.map((s) => fn(s.observation)).filter(Number.isFinite));
  const yaw = ref((o) => o.pose?.yaw ?? NaN);
  const pitch = ref((o) => o.pose?.pitch ?? NaN);
  const scale = ref((o) =>
    o.pose?.yaw != null ? o.pose.scale / Math.cos(o.pose.yaw) : NaN,
  );
  const center = samples.filter(
    (s) => s.target[0] === 0.5 && s.target[1] === 0.5,
  );
  const xs = center
    .map((s) => s.observation.basePoint?.[0] ?? NaN)
    .filter(Number.isFinite);
  const centerOffset = xs.length
    ? Math.max(-0.025, Math.min(0.025, (median(xs) - 0.5) * 0.25))
    : 0;
  const eyes = [3, 5].map((i) =>
    median(
      center
        .map((s) => s.observation.feature?.[i] ?? NaN)
        .filter(Number.isFinite),
    ),
  );
  return { yaw, pitch, scale, eyes, centerOffset };
}
/** Vertical correction to the filtered center. Never read target labels after setup. */
export class VerticalCue {
  private anchoredSince?: number;
  private turn = new TurnReference();
  private history: { yaw: number; time: number }[] = [];
  private offset = 0;
  private bias: Point = [0, 0];
  constructor(
    private readonly ref: ReturnType<typeof verticalReference>,
    private model: RemoteCalibration,
  ) {}
  eyeHeight(o: RemoteObservation) {
    const yaw = (o.pose?.yaw ?? NaN) - this.ref.yaw;
    const side = yaw < 0 ? 0 : 1;
    return (
      0.5 +
      10 *
        ((o.feature?.[side ? 5 : 3] ?? NaN) -
          this.ref.eyes[side] +
          0.06 * Math.abs(yaw))
    );
  }
  closeToCamera(o: RemoteObservation) {
    const p = o.pose;
    return p?.yaw != null && p.scale / Math.cos(p.yaw) > 1.12 * this.ref.scale;
  }
  lateral(
    point: Point | null,
    o: RemoteObservation,
    free: boolean,
  ): Point | null {
    const h = o.pose,
      ray = this.model.webcamDirection;
    if (
      !point ||
      h?.yaw == null ||
      h.pitch == null ||
      !o.basePoint ||
      !o.feature ||
      !(h.scale > 0) ||
      ![
        h.pitch,
        h.yaw,
        h.scale,
        this.ref.yaw,
        this.ref.pitch,
        this.ref.scale,
        o.timestamp,
      ].every(Number.isFinite) ||
      !(this.ref.scale > 0) ||
      Math.abs(h.yaw) > 1.2 ||
      o.reason ||
      o.singleRgbEye
    ) {
      this.anchoredSince = undefined;
      this.turn.reset();
      return point;
    }
    const direction =
      ray && o.webcamDirection
        ? projectRemoteMapping(ray, o.webcamDirection)
        : undefined;
    const yaw = h.yaw - this.ref.yaw,
      growth = h.scale / Math.cos(h.yaw) / this.ref.scale - 1;
    const balanced = lateralBalance(
      point,
      yaw,
      h.pitch - this.ref.pitch,
      growth,
      this.ref.centerOffset,
      free && ray?.axis !== "vertical" ? direction?.[0] : undefined,
    );
    if (
      free ||
      !direction ||
      ray?.axis === "vertical" ||
      ray?.axis === "horizontal"
    ) {
      this.anchoredSince = undefined;
      this.turn.reset();
      return balanced;
    }
    this.anchoredSince ??= o.timestamp;
    const estimate = this.turn.update(
      balanced,
      direction,
      o.timestamp,
      yaw,
      growth,
    );
    if (this.turn.ready) return estimate;
    // No stable pre-turn reference. Fade the transient projection after
    // acquisition so that it cannot keep stretching an established hold.
    const settled = unit((o.timestamp - this.anchoredSince - 350) / 250);
    const residual =
      0.04 *
      unit((growth - 0.08) / 0.12) *
      unit((h.pitch - this.ref.pitch - 0.04) / 0.08) *
      unit((Math.abs(yaw) - 0.15) / 0.15);
    return [
      balanced[0] +
        settled * (point[0] - balanced[0] - residual * (point[0] - 0.5)),
      balanced[1] + settled * (point[1] - balanced[1] - residual * yaw),
    ];
  }
  reset() {
    this.anchoredSince = undefined;
    this.turn.reset();
    this.bias = [0, 0];
    this.history = [];
    this.offset = 0;
  }
  update(
    point: Point | null,
    o: RemoteObservation,
    freeTurn = false,
  ): Point | null {
    const { pose, feature, basePoint, timestamp: time } = o;
    if (
      !point ||
      !pose ||
      pose.pitch == null ||
      pose.yaw == null ||
      !feature ||
      !basePoint ||
      o.singleRgbEye ||
      o.reason ||
      !Number.isFinite(time)
    ) {
      this.reset();
      return point;
    }
    const yaw = pose.yaw - this.ref.yaw;
    const dt = time - (this.history.at(-1)?.time ?? time);
    if (dt > 200 || dt <= 0) this.reset();
    this.history = this.history.filter((v) => time - v.time < 550);
    this.history.push({ yaw, time });
    const ys = this.history.map((v) => v.yaw);
    const range = Math.max(...ys) - Math.min(...ys);
    const growth = pose.scale / Math.cos(pose.yaw) / this.ref.scale - 1;
    const support =
      unit((time - this.history[0].time - 180) / 180) *
      unit((pose.pitch - this.ref.pitch - 0.04) / 0.08) *
      unit((growth - 0.04) / 0.1) *
      unit((0.08 - range) / 0.05);
    // During held turns, prefer the local eye displacement on the side with a clearer view.
    const eye = this.eyeHeight(o);
    const turn =
      0.8 *
      unit((Math.abs(yaw) - 0.34) / 0.1) *
      Math.max(-0.22, Math.min(0.22, eye - point[1]));
    const desired = support * turn;
    if (!Number.isFinite(desired)) {
      this.reset();
      return point;
    }
    this.offset += (desired - this.offset) * -Math.expm1(-Math.max(0, dt) / 60);
    const adjusted: Point = [point[0], point[1] + this.offset];
    const ray = this.model.webcamDirection;
    if (
      !ray ||
      ray.axis === "horizontal" ||
      !o.webcamDirection ||
      dt <= 0 ||
      dt > 200
    ) {
      this.bias = [0, 0];
      return adjusted;
    }
    // Move vertically only by the residual shared by both calibrated estimates.
    const a = projectRemoteMapping(this.model, basePoint)[1] - adjusted[1];
    const b = projectRemoteMapping(ray, o.webcamDirection)[1] - adjusted[1];
    const shared =
      a * b > 0 ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0;
    const near =
      unit((0.12 - range) / 0.08) *
      unit((growth - 0.12) / 0.1) *
      unit((0.42 - Math.abs(yaw)) / 0.12);
    const gain = -Math.expm1(-dt / 130);
    this.bias[0] += gain * (near * 0.08 * yaw - this.bias[0]);
    this.bias[1] +=
      gain *
      (near * Math.max(-0.12, Math.min(0.12, 0.45 * shared)) - this.bias[1]);
    const result: Point = [
      adjusted[0] + this.bias[0],
      adjusted[1] + this.bias[1],
    ];
    if (!freeTurn) return result;
    // When looking across a turn, the vertical gaze ray can be biased by
    // yaw. Prefer appearance on that side, and the yaw-adjusted ray on the
    // other. Never move an established fixation or push the cursor down.
    return upperField(
      result,
      yaw,
      pose.pitch - this.ref.pitch,
      growth,
      a + adjusted[1],
      b + adjusted[1],
    );
  }
}

export function upperField(
  point: Point,
  yaw: number,
  pitch: number,
  growth: number,
  appearance: number,
  direction: number,
): Point {
  const [x, y] = point;
  if (![x, y, yaw, pitch, growth, appearance, direction].every(Number.isFinite))
    return point;
  const support =
    unit((Math.abs(x - 0.5) - 0.12) / 0.12) *
    unit((growth - 0.08) / 0.1) *
    unit((Math.abs(yaw) - 0.16) / 0.1) *
    unit((0.58 - y) / 0.13);
  if (!support) return point;
  const side = unit((yaw * (x - 0.5) - 0.025) / 0.08);
  const estimate = side * appearance + (1 - side) * (direction + 0.5 * yaw);
  const confidence =
    side * unit((pitch - 0.05) / 0.08) +
    (1 - side) * unit((0.14 - pitch) / 0.08);
  return [
    x,
    y +
      support * confidence * 0.65 * Math.max(-0.16, Math.min(0, estimate - y)),
  ];
}
