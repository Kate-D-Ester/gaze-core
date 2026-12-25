import type {
  Point,
  CalibrationSample,
  RemoteObservation,
  RemoteCalibration,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { projectRemoteMapping } from "../algorithm/calibration";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
const unit = (v: number) => Math.max(0, Math.min(1, v));
export class CornerCorrection {
  private holds: { target: Point; offset: Point }[] = [];
  private yaw: number;
  private pitch: number;
  private roll: number;
  private elevation: number;
  private scale: number;
  constructor(
    samples: CalibrationSample[],
    private model: RemoteCalibration,
    predict: (o: RemoteObservation) => Point | null,
  ) {
    const poses = samples.flatMap((s) =>
      s.observation.pose ? [s.observation.pose] : [],
    );
    this.yaw = median(poses.map((h) => h.yaw ?? NaN));
    this.pitch = median(poses.map((h) => h.pitch ?? NaN));
    this.roll = median(poses.map((h) => h.roll ?? 0));
    this.elevation = median(poses.map((h) => h.y ?? 0.5));
    this.scale = median(poses.map((h) => h.scale / Math.cos(h.yaw ?? NaN)));
    // An isolated replay of calibration holds measures each corner's signed
    // residual. Ignore the approach and keep the live filters cold.
    for (const id of new Set(samples.map((s) => s.targetId))) {
      const group = samples.filter((s) => s.targetId === id),
        target = group[0].target;
      const points = group
        .map((s) => predict(s.observation))
        .slice(6)
        .filter((p): p is Point => !!p && p.every(Number.isFinite));
      if (points.length < 9 || target.some((x) => x === 0.5)) continue;
      const offset = target.map((x, i) =>
        Math.max(-0.06, Math.min(0.06, x - median(points.map((p) => p[i])))),
      ) as Point;
      this.holds.push({ target, offset });
    }
  }
  update(point: Point | null, o: RemoteObservation): Point | null {
    if (!point || this.holds.length !== 4 || o.reason || o.singleRgbEye)
      return point;
    const p = this.outward(point, o);
    const corner = this.holds.find(({ target }) =>
      target.every((x, i) => (x - 0.5) * (p[i] - 0.5) > 0),
    );
    if (!corner) return p;
    const { target, offset } = corner;
    const near = p.map((x, i) =>
      unit((Math.abs(x - 0.5) / Math.abs(target[i] - 0.5) - 0.55) / 0.25),
    );
    const weight = near[0] * near[1] * 0.5;
    return p.map((x, i) => {
      const reserve = unit((0.5 - Math.abs(x - 0.5)) / 0.06);
      return x + weight * offset[i] * reserve;
    }) as Point;
  }

  // Away from the setup pose the blended point can fall short even when one measured
  // axis reaches the edge. Require both independent projections in the same
  // quadrant. Never extrapolate to a calibration target or beyond a cue.
  private outward(p: Point, o: RemoteObservation): Point {
    const h = o.pose,
      model = this.model.webcamDirection;
    if (
      h?.yaw == null ||
      h.pitch == null ||
      !model ||
      model.axis === "vertical" ||
      model.axis === "horizontal" ||
      this.model.inputKind !== "base-point" ||
      !o.basePoint ||
      !o.webcamDirection ||
      !p.every((x) => x >= 0 && x <= 1)
    )
      return p;
    const turn = Math.abs(h.yaw - this.yaw);
    const close =
      unit((h.scale / Math.cos(h.yaw) / this.scale - 1 - 0.12) / 0.16) *
      unit((h.pitch - this.pitch - 0.045) / 0.085) *
      unit((0.18 - turn) / 0.1);
    const tilt = Math.max(
      unit((turn - 0.14) / 0.22),
      unit((Math.abs(h.pitch - this.pitch) - 0.08) / 0.14),
      unit((Math.abs((h.roll ?? 0) - this.roll) - 0.12) / 0.23),
      unit((Math.abs((h.y ?? 0.5) - this.elevation) - 0.03) / 0.06),
    );
    const support =
      Math.max(close, tilt * unit((0.7 - turn) / 0.2)) *
      unit((Math.abs(p[0] - 0.5) - 0.19) / 0.11) *
      unit((Math.abs(p[1] - 0.5) - 0.19) / 0.11);
    if (!(support > 0)) return p;
    const ray = projectRemoteMapping(model, o.webcamDirection),
      app = projectRemoteMapping(this.model, o.basePoint);
    if (![...ray, ...app].every(Number.isFinite)) return p;
    return p.map((x, i) => {
      const dir = Math.sign(x - 0.5),
        a = dir * (ray[i] - 0.5),
        b = dir * (app[i] - 0.5);
      const weight =
        unit((Math.min(a, b) - 0.18) / 0.08) *
        unit((Math.max(a, b) - 0.38) / 0.08);
      // Outside the close-range case, recover only the extent BOTH cues support.
      const extent = Math.min(a, b) + close * Math.abs(a - b);
      const gap = Math.min(0.49, extent) - Math.abs(x - 0.5);
      return (
        x + dir * support * weight * 0.65 * Math.min(0.12, Math.max(0, gap))
      );
    }) as Point;
  }
}
