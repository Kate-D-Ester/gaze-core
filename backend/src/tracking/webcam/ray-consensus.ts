import type {
  Point,
  RemoteObservation,
  RemoteCalibration,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { projectRemoteMapping } from "../algorithm/calibration";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
const unit = (v: number) => Math.min(1, Math.max(0, v));
type Evidence = { timestamp: number; yaw: number; pitch: number; x: number };
export class RayConsensus {
  private bias = 0;
  private history: Evidence[] = [];
  constructor(
    private scale: number,
    private model: RemoteCalibration,
  ) {}
  reset() {
    this.history = [];
    this.bias = 0;
  }
  update(
    p: Point | null,
    o: RemoteObservation,
    anchored: boolean,
  ): Point | null {
    const h = o.pose,
      t = o.timestamp,
      dir = o.webcamDirection,
      map = this.model.webcamDirection;
    if (
      !p ||
      anchored ||
      o.reason ||
      o.singleRgbEye ||
      !dir ||
      !map ||
      map.axis === "vertical" ||
      h?.yaw == null ||
      h.pitch == null ||
      !Number.isFinite(h.pitch) ||
      !Number.isFinite(t) ||
      !Number.isFinite(p[0]) ||
      !(this.scale > 0)
    ) {
      this.reset();
      return p;
    }
    const yaw = h.yaw,
      cos = Math.cos(yaw),
      growth = h.scale / cos / this.scale - 1;
    const dt = t - (this.history.at(-1)?.timestamp ?? t);
    if (this.history.length && (dt <= 0 || dt > 200)) {
      this.reset();
      return p;
    }
    if (growth < 0.12 || !Number.isFinite(growth) || cos < 0.5) {
      this.reset();
      return p;
    }
    const horizontal = projectRemoteMapping(map, dir)[0];
    // Empirical attenuation of apparent ray span and origin shift at close range.
    const x =
      0.5 + cos * ((horizontal - 0.5) / (1 + 0.55 * growth) - 0.25 * growth);
    if (!Number.isFinite(x)) {
      this.reset();
      return p;
    }
    this.history = this.history.filter((a) => t - a.timestamp <= 240);
    this.history.push({ timestamp: t, yaw, pitch: h.pitch, x });
    const range = (k: keyof Evidence) => {
      const values = this.history.map((a) => a[k]);
      return Math.max(...values) - Math.min(...values);
    };
    const angle = Math.abs(yaw),
      delta = median(this.history.map((a) => a.x)) - p[0];
    const trust =
      unit((growth - 0.12) / 0.06) *
      unit((t - this.history[0].timestamp - 80) / 80) *
      unit((angle - 0.1) / 0.08) *
      unit((0.4 - angle) / 0.12) *
      unit((0.045 - range("yaw")) / 0.025) *
      unit((0.04 - range("pitch")) / 0.025) *
      unit((0.2 - range("x")) / 0.08) *
      unit((0.24 - Math.abs(delta)) / 0.1);
    const desired = 0.5 * trust * Math.max(-0.08, Math.min(0.08, delta));
    this.bias += (desired - this.bias) * -Math.expm1(-dt / 90);
    return [unit(p[0] + this.bias), p[1]];
  }
}
