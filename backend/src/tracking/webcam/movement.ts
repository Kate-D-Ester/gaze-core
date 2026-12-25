import { TurnFixation } from "./fixation";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

type Pose = { x: number; yaw: number; pitch: number; scale: number };
type Reading = {
  time: number;
  pose: number[];
  point: Point;
  iris?: Point;
  direction?: Point | null;
  appearance?: Point | null;
};
const unit = (x: number) => Math.max(0, Math.min(1, x));
const distance = (a: number[], b: number[]) =>
  Math.hypot(...a.map((x, i) => x - b[i]));
function eyeShift(a: Reading, b: Reading, quality: number) {
  const u = a.appearance,
    v = b.appearance,
    d = a.direction,
    e = b.direction;
  if (!u || !v || !d || !e || distance(a.point, b.point) <= 0.07) return false;
  const head = distance(a.pose, b.pose);
  const ray = distance(d, e);
  // Camera and screen have opposite horizontal axes.
  const agree =
    (d[0] - e[0]) * (v[0] - u[0]) + (e[1] - d[1]) * (v[1] - u[1]) > 0.008;
  const corroborated =
    agree && ray > 0.12 + head && distance(u, v) > 0.1 + head;
  return (
    corroborated ||
    (quality >= 0.9 && Math.abs(e[0]) < 0.7 && ray > 0.12 + head * 1.25)
  );
}

export class MovementGuard {
  private history: Reading[] = [];
  private output?: Point;
  private speed = 0;
  private glance = -Infinity;
  private reference: Pose;
  private fixation: TurnFixation;
  followingGlance(o: RemoteObservation) {
    return (
      !this.anchored &&
      o.timestamp >= this.glance &&
      o.timestamp - this.glance < 800 &&
      Math.abs(o.pose?.yaw ?? 0) > 0.32
    );
  }
  get anchored() {
    return this.fixation.anchored;
  }
  constructor(holds: Pose[]) {
    this.fixation = new TurnFixation();
    this.reference = {
      x: median(holds.map((p) => p.x)),
      yaw: median(holds.map((p) => p.yaw)),
      pitch: median(holds.map((p) => p.pitch)),
      scale: median(holds.map((p) => p.scale / Math.cos(p.yaw))),
    };
  }
  reset() {
    this.fixation.reset();
    this.history = [];
    this.output = undefined;
    this.speed = 0;
    this.glance = -Infinity;
  }
  update(
    base: Point | null,
    corrected: Point | null,
    o: RemoteObservation,
    pursuing = false,
  ): Point | null {
    const h = o.pose,
      time = o.timestamp;
    if (
      !base ||
      !corrected ||
      o.reason ||
      o.singleRgbEye ||
      h?.kind !== "face" ||
      h.yaw == null ||
      h.pitch == null ||
      h.roll == null ||
      !(h.scale > 0) ||
      ![time, h.yaw, h.pitch, h.roll, h.scale, h.x, h.y].every(Number.isFinite)
    ) {
      this.reset();
      return corrected ? base : null;
    }
    const ref = this.reference;
    const angle = Math.abs(h.yaw - ref.yaw);
    // Near frontal, use the desktop estimate unless BOTH depth and pitch
    // have substantially changed since the five holds.
    const growth = h.scale / Math.cos(h.yaw) / ref.scale - 1;
    const depth =
      unit((growth - 0.2) / 0.08) * unit((h.pitch - ref.pitch - 0.07) / 0.09);
    const turn = unit((angle - 0.14) / 0.24);
    const mix = turn + (1 - turn) * depth;
    const point: Point = [
      base[0] + mix * (corrected[0] - base[0]),
      base[1] + mix * (corrected[1] - base[1]),
    ];
    const features = o.feature;
    const current: Reading = {
      time,
      point,
      pose: [h.yaw, h.pitch, h.roll, 2 * h.x, 2 * h.y, Math.log(h.scale)],
      iris:
        features && features.length >= 6
          ? [(features[2] + features[4]) / 2, (features[3] + features[5]) / 2]
          : undefined,
      direction: o.webcamDirection,
      appearance: o.basePoint,
    };
    const finish = (p: Point): Point => {
      this.output = p;
      const { iris, direction, appearance, pose } = current;
      if (!iris || !direction || !appearance) {
        this.fixation.reset();
        return p;
      }
      const result = this.fixation.update(
        p,
        { time, iris, direction, appearance, pose: pose.slice(0, 5) },
        h.yaw! - ref.yaw,
        h.pitch! - ref.pitch,
        growth,
        h.x - ref.x,
        pursuing,
      );

      // Compensate residual horizontal foreshortening in the upper field.
      // Taper to zero at screen edges, near the camera and around neutral.
      const [x, y] = result;
      const gain = Math.min(0.1, 1 / Math.cos(Math.min(angle, 1)) - 1);
      const support =
        unit((0.5 - y) / 0.25) *
        unit((0.2 - growth) / 0.1) *
        unit((0.5 - Math.abs(x - 0.5)) / 0.12);
      return [x + gain * support * (x - 0.5), y];
    };
    const last = this.history.at(-1);
    const dt = time - (last?.time ?? -Infinity);
    if (!last || !this.output || dt <= 0 || dt > 200) {
      this.reset();
      this.history.push(current);
      return finish(point);
    }
    this.speed = Math.max(
      this.speed * Math.exp(-dt / 160),
      (distance(current.pose, last.pose) * 50) / dt,
    );
    this.history = this.history.filter((s) => time - s.time <= 220);
    if (
      this.history.some(
        (s) =>
          eyeShift(s, current, o.quality) ||
          (dt > 80 &&
            this.speed < 0.03 &&
            s.iris &&
            current.iris &&
            s.direction &&
            current.direction &&
            s.appearance &&
            current.appearance &&
            distance(s.iris, current.iris) > 0.045 &&
            distance(s.direction, current.direction) > 0.16 &&
            distance(s.appearance, current.appearance) > 0.1),
      )
    )
      this.glance = time;
    this.history.push(current);
    const glance =
      time - this.glance < (dt > 80 ? 310 : 190) && this.speed < 0.055;
    const motion =
      unit((this.speed - 0.012) / 0.06) *
      unit((angle + this.speed - 0.04) / 0.11);
    // RGB features 2–5 hold the right and left iris offsets. Dampen small
    // drift during a turn, releasing for eye motion or large relocations.
    const irisShift = this.history.some(
      (s) =>
        s.iris &&
        current.iris &&
        time - s.time <= 180 &&
        distance(s.iris, current.iris) >
          0.025 + 0.25 * distance(s.pose, current.pose),
    );
    const span = distance(point, this.output);
    const hold =
      current.iris && !irisShift && time - this.glance > 200
        ? 850 * unit((0.3 - span) / 0.16) * unit((this.speed - 0.022) / 0.035)
        : 0;
    const tau = Math.max(hold, 320 * motion, 112 * unit((angle - 0.15) / 0.3));
    if (pursuing || glance || tau === 0) return finish(point);
    const gain = -Math.expm1(-dt / tau);
    const alpha =
      angle > 0.18 && span > 0 ? Math.min(gain, (dt * 0.0012) / span) : gain;
    const [x, y] = this.output;
    return finish([x + alpha * (point[0] - x), y + alpha * (point[1] - y)]);
  }
}
