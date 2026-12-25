import type {
  CalibrationSample,
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
const unit = (n: number) => Math.max(0, Math.min(1, n));
type History = { p: Point; q: Point; time: number; yaw: number; pitch: number };
// Calibrate the two tangent axes from opposite corners. Absolute offsets
// cancel when comparing two glances with similar camera-relative head pose.
export function tangentAxes(samples: CalibrationSample[]) {
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ].map(([x, y]) =>
    samples.filter(
      (s) =>
        (s.target[0] - 0.5) * (x - 0.5) > 0 &&
        (s.target[1] - 0.5) * (y - 0.5) > 0 &&
        s.observation.webcamDirection,
    ),
  );
  if (corners.some((g) => g.length < 3)) return;
  const axis = (i: number) =>
    corners.map((group) =>
      median(group.map((s) => s.observation.webcamDirection![i])),
    );
  const h = axis(0),
    k = axis(1);
  const span = (i: number) =>
    2 *
    (Math.max(...samples.map((s) => s.target[i])) -
      Math.min(...samples.map((s) => s.target[i])));
  const a = (h[1] + h[3] - h[0] - h[2]) / span(0),
    b = (h[2] + h[3] - h[0] - h[1]) / span(1);
  const c = (k[1] + k[3] - k[0] - k[2]) / span(0),
    d = (k[2] + k[3] - k[0] - k[1]) / span(1);
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 0.01) return;
  return { x: [d / det, -b / det] as Point, y: [-c / det, a / det] as Point };
}
export class RelativeRay {
  private history: History[] = [];
  private bias: Point = [0, 0];
  constructor(
    private readonly ref: { scale: number; pitch: number },
    private readonly axes: ReturnType<typeof tangentAxes>,
  ) {}
  reset() {
    this.history = [];
    this.bias = [0, 0];
  }
  update(
    p: Point | null,
    o: RemoteObservation,
    anchored: boolean,
  ): Point | null {
    const { webcamDirection: q, pose: h, timestamp: time } = o;
    if (
      !p ||
      !this.axes ||
      !q ||
      !h ||
      h.pitch == null ||
      h.yaw == null ||
      o.reason ||
      o.singleRgbEye ||
      !(h.scale > 0) ||
      ![time, h.yaw, h.pitch, h.scale, ...p, ...q].every(Number.isFinite)
    ) {
      this.reset();
      return p;
    }
    const dt = time - (this.history.at(-1)?.time ?? time);
    if (dt > 150 || dt <= 0) this.reset();
    this.history = this.history.filter((v) => time - v.time < 1400);
    const gaps: Point[] = [];
    let excursion = 0;
    for (const v of this.history) {
      const angle = Math.abs(h.yaw - v.yaw);
      excursion = Math.max(excursion, angle);
      const dx = p[0] - v.p[0],
        dy = p[1] - v.p[1];
      if (
        angle > 0.09 ||
        Math.abs(h.pitch - v.pitch) > 0.045 ||
        Math.hypot(dx, dy) < 0.18
      )
        continue;
      const a = q[0] - v.q[0],
        b = q[1] - v.q[1];
      const gap: Point = [
        this.axes.x[0] * a + this.axes.x[1] * b - dx,
        this.axes.y[0] * a + this.axes.y[1] * b - dy,
      ];
      if (Math.hypot(...gap) < 0.35) gaps.push(gap);
    }
    this.history.push({ p, q, time, yaw: h.yaw, pitch: h.pitch });
    const growth = h.scale / Math.cos(h.yaw) / this.ref.scale - 1;
    const gain = anchored
      ? 0
      : unit((h.pitch - this.ref.pitch - 0.06) / 0.06) *
        unit((growth - 0.07) / 0.1) *
        unit((excursion - 0.1) / 0.12);
    for (const i of [0, 1] as const) {
      const desired =
        gaps.length && gain ? gain * 0.2 * median(gaps.map((g) => g[i])) : 0;
      this.bias[i] +=
        (desired - this.bias[i]) * -Math.expm1(-Math.max(dt, 0) / 80);
    }
    return [p[0] + this.bias[0], p[1] + this.bias[1]];
  }
}
