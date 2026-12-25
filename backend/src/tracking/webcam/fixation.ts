import type { Point } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

type Sample = {
  time: number;
  pose: number[];
  iris: Point;
  direction: Point;
  appearance: Point;
};
const unit = (v: number) => Math.min(1, Math.max(0, v));
const distance = (a: number[], b: number[]) =>
  Math.hypot(...a.map((v, i) => v - b[i]));

// Subtract the approximate counter-rotation of the iris during a turn.
// Require agreement with both gaze estimates before abandoning a fixation.
function shifted(a: Sample, b: Sample) {
  const head = distance(a.pose, b.pose);
  const horizontal = b.iris[0] - a.iris[0] + 0.35 * (b.pose[0] - a.pose[0]);
  // Camera direction and screen appearance have opposite horizontal axes.
  const alignment =
    (a.direction[0] - b.direction[0]) * (b.appearance[0] - a.appearance[0]) +
    (b.direction[1] - a.direction[1]) * (b.appearance[1] - a.appearance[1]);
  if (
    alignment <
    0.65 *
      distance(a.direction, b.direction) *
      distance(a.appearance, b.appearance)
  )
    return false;
  const vertical = 2 * (b.iris[1] - a.iris[1]);
  return (
    Math.hypot(horizontal, vertical) > 0.035 + 0.2 * head &&
    distance(a.direction, b.direction) > 0.075 + head &&
    distance(a.appearance, b.appearance) > 0.07 + head
  );
}

// When gaze and head move together, the usual pose-dependent threshold
// can exceed the entire eye excursion. Require a second, settled reading
// and matching directions from the iris, gaze ray, image and mapped point.
function jointShift(
  a: Sample,
  last: Sample,
  b: Sample,
  point: Point,
  anchor: Point,
) {
  if (Math.abs(a.direction[0]) >= 0.625 || Math.abs(b.direction[0]) >= 0.625)
    return false;
  const ray: Point = [
    1.2 * (a.direction[0] - b.direction[0]),
    2 * (b.direction[1] - a.direction[1]),
  ];
  const length = Math.hypot(...ray);
  const aligned = (x: number, y: number, min: number) => {
    const size = Math.hypot(x, y);
    return size > min && x * ray[0] + y * ray[1] > 0.8 * size * length;
  };
  return (
    length > 0.2 &&
    aligned(point[0] - anchor[0], point[1] - anchor[1], 0.2) &&
    aligned(
      -3 * (b.iris[0] - a.iris[0] + 0.35 * (b.pose[0] - a.pose[0])),
      14 * (b.iris[1] - a.iris[1]),
      0.13,
    ) &&
    aligned(
      b.appearance[0] - a.appearance[0],
      b.appearance[1] - a.appearance[1],
      0.13,
    ) &&
    Math.hypot(
      1.2 * (last.direction[0] - b.direction[0]),
      2 * (last.direction[1] - b.direction[1]),
    ) <
      0.45 * length &&
    distance(last.appearance, b.appearance) <
      0.45 * distance(a.appearance, b.appearance)
  );
}
export class TurnFixation {
  private previous?: Point;
  private expansion = 0;
  private settledSample?: Sample;
  private history: Sample[] = [];
  private anchor?: { point: Point; time: number };
  get anchored() {
    return this.anchor != null;
  }
  private lastShift = -Infinity;
  reset() {
    this.previous = undefined;
    this.settledSample = undefined;
    this.history = [];
    this.expansion = 0;
    this.anchor = undefined;
    this.lastShift = -Infinity;
  }
  update(
    p: Point,
    s: Sample,
    yaw: number,
    pitch: number,
    growth: number,
    translation: number,
    pursuing = false,
  ): Point {
    const { time } = s;
    this.history = this.history.filter(
      (a) => time > a.time && time - a.time < 330,
    );
    const recent = this.history.filter((a) => time - a.time < 180);
    const last = recent.at(-1),
      anchor = this.anchor;
    const joint =
      anchor &&
      last &&
      Math.abs(yaw) > 0.22 &&
      this.history.some((a) => jointShift(a, last, s, p, anchor.point));
    // Catch gradual shifts that never cross the short-window threshold.
    if (
      !this.settledSample ||
      distance(this.settledSample.pose, s.pose) > 0.04 ||
      time - this.settledSample.time > 650
    )
      this.settledSample = s;
    if (
      pursuing ||
      shifted(this.settledSample, s) ||
      joint ||
      recent.some((a) => shifted(a, s))
    ) {
      this.settledSample = s;
      this.anchor = undefined;
      this.lastShift = time;
    }
    const angle = Math.abs(yaw);
    if (
      angle < 0.22 &&
      time - this.lastShift > 180 &&
      (!this.anchor ||
        recent.every((r) => Math.abs(r.pose[0] - s.pose[0]) < 0.12))
    )
      this.anchor = { point: p, time };
    const dt = time - (this.history.at(-1)?.time ?? time);
    this.history.push(s);
    const first = recent[0] ?? s;
    const speed =
      time > first.time
        ? (100 * Math.abs(s.pose[0] - first.pose[0])) / (time - first.time)
        : 0;
    // Decay the reference even on a sustained turn. Cap its influence so
    // small undetected eye movements can still move the pointer.
    const ref = this.anchor;
    const weight = ref
      ? 0.88 *
        unit((angle - 0.22) / 0.18) *
        Math.exp(-Math.max(0, time - ref.time - 600) / 6000)
      : 0;
    const [x, y] = p;
    const desired =
      unit((0.065 - speed) / 0.055) * unit((angle - 0.25) / 0.2) * (1 - weight);
    this.expansion += (desired - this.expansion) * -Math.expm1(-dt / 500);
    const settled = this.expansion * unit((angle - 0.18) / 0.15);
    const close = unit((growth - 0.08) / 0.1) * unit((pitch - 0.04) / 0.08);
    // Empirical residuals for horizontal compression and upper-field tilt.
    const dx =
      settled *
      (ref ? 1 : close) *
      0.4 *
      Math.min(0.4, yaw * yaw) *
      (x - 0.5) *
      unit((0.5 - Math.abs(x - 0.5)) / 0.17);
    const dy =
      -settled *
      0.65 *
      close *
      Math.max(0, yaw * (x - 0.5)) *
      unit((0.65 - y) / 0.2);
    const cap = 0.25;
    const blend = (v: number, i: number) =>
      ref ? v + weight * Math.max(-cap, Math.min(cap, ref.point[i] - v)) : v;
    // At closer range separate lateral motion from the displacement due to yaw.
    const near = unit((growth - 0.16) / 0.18) * unit((0.35 - angle) / 0.18);
    const lateral =
      0.75 * (translation - 0.3 * yaw) + 0.15 * growth * (x - 0.5);
    const offset = near * Math.max(-0.06, Math.min(0.06, lateral));
    const point: Point = [blend(x + dx, 0) - offset, blend(y + dy, 1)];

    const prev = this.previous;
    const gain =
      (ref ? 1 : 0) *
      unit((angle - 0.38) / 0.12) *
      unit((time - this.lastShift - 280) / 150) *
      Math.exp(-dt / 500);
    const stabilize = (v: number, i: number) =>
      prev ? v + gain * Math.max(-0.18, Math.min(0.18, prev[i] - v)) : v;
    return (this.previous = [stabilize(point[0], 0), stabilize(point[1], 1)]);
  }
}
