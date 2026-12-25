import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
type Sample = {
  time: number;
  head: number[];
  eye: Point;
  appearance: Point;
  direction: Point;
};
const diff = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
const cosine = (a: number[], b: number[]) =>
  (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b));
function corroborates(before: Sample, now: Sample, lag: number[]) {
  const eye = diff(now.eye, before.eye),
    appearance = diff(now.appearance, before.appearance),
    direction = diff(now.direction, before.direction);
  return (
    Math.hypot(...diff(now.head, before.head)) < 0.13 &&
    Math.hypot(...appearance) > 0.1 &&
    Math.hypot(...direction) > 0.2 &&
    Math.hypot(...eye) > 0.035 &&
    cosine(appearance, direction) > 0.4 &&
    cosine(eye, direction) > 0.6 &&
    cosine(direction, lag) > 0.65
  );
}
// Bypass a fraction of the accumulated temporal lag when three
// readings support the direction of a new glance.
export class GlanceLead {
  private history: Sample[] = [];
  private onset = -Infinity;
  reset() {
    this.history = [];
    this.onset = -Infinity;
  }
  update(
    point: Point | null,
    raw: Point | null,
    o: RemoteObservation,
  ): Point | null {
    const {
      timestamp: time,
      feature: f,
      pose: h,
      webcamDirection: d,
      basePoint: appearance,
    } = o;
    if (
      !raw ||
      !point ||
      !appearance ||
      !f ||
      f.length < 6 ||
      !d ||
      o.reason ||
      o.singleRgbEye ||
      h?.yaw == null ||
      h.pitch == null ||
      h.roll == null ||
      Math.abs(h.yaw) > 0.37 ||
      Math.abs(d[0]) > 0.6
    ) {
      this.reset();
      return point;
    }
    const dt = time - (this.history.at(-1)?.time ?? time);
    if (dt <= 0 || dt > 200) this.reset();
    const now: Sample = {
      time,
      head: [h.yaw, h.pitch, h.roll, 2 * h.x, 2 * h.y],
      direction: [-d[0], d[1]],
      appearance,
      eye: [-(f[2] + f[4]) / 2 - 0.35 * h.yaw, f[3] + f[5]],
    };
    const lag = diff(raw, point);
    this.history = this.history.filter((s) => time - s.time <= 550);
    if (
      Math.hypot(...lag) > 0.15 &&
      this.history.some((s) => corroborates(s, now, lag))
    )
      this.onset = time;
    this.history.push(now);
    const blend = 0.85 * Math.max(0, 1 - (time - this.onset) / 125);
    const component = (i: 0 | 1) =>
      point[i] + blend * Math.max(-0.25, Math.min(0.25, lag[i]));
    return [component(0), component(1)];
  }
}
