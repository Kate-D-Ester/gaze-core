import { webcamGeometryPoint } from "../algorithm/face-perspective";
import { projectRemoteMapping } from "../algorithm/calibration";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
import type {
  Point,
  RemoteCalibration,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const unit = (v: number) => Math.min(1, Math.max(0, v));
type Pose = { yaw: number; pitch: number; scale: number };
type Sample = Pick<Pose, "pitch" | "yaw"> & { time: number };
const apparentSize = (p: Pose) => p.scale / Math.cos(p.yaw);

// Residual correction. Only active for a simultaneous increase
// in pitch and apparent size relative to the five observed calibration holds.
// Screen coordinates and angle coefficients below are empirical, not a 3-D fit.
export class PostureCorrection {
  private history: Sample[] = [];
  private offset = 0;
  private reference: Pose;
  constructor(
    private model: RemoteCalibration,
    holds: Pose[],
  ) {
    this.reference = {
      yaw: median(holds.map((p) => p.yaw)),
      pitch: median(holds.map((p) => p.pitch)),
      scale: median(holds.map(apparentSize)),
    };
  }
  reset() {
    this.history = [];
    this.offset = 0;
  }
  update(point: Point | null, o: RemoteObservation): Point | null {
    const result = this.correct(point, o);
    const { pose: h, webcamDirection: ray, basePoint } = o;
    const geometry = this.model.webcamGeometry,
      direction = this.model.webcamDirection;
    if (
      !result ||
      !geometry ||
      !direction ||
      !ray ||
      !basePoint ||
      o.singleRgbEye ||
      o.reason ||
      h?.yaw == null
    )
      return result;
    const yaw = Math.abs(h.yaw - this.reference.yaw);
    const growth = h.scale / Math.cos(h.yaw) / this.reference.scale - 1;
    if (!(growth > 0.1 && yaw < 0.4)) return result;
    const iris = webcamGeometryPoint(o, this.model.mode);
    if (!iris) return result;
    const g = projectRemoteMapping(geometry, iris),
      q = projectRemoteMapping(direction, ray);
    if (![...g, ...q].every(Number.isFinite)) return result;
    const near = unit((growth - 0.1) / 0.1);
    let [x, y] = result;
    // At closer distances, use both horizontal estimates to limit the
    // effect of a change in eye origin. Never extrapolate beyond them.
    if (geometry.axis !== "vertical" && direction.axis !== "vertical") {
      const dx = 0.6 * g[0] + 0.4 * q[0] - x;
      x +=
        0.3 *
        near *
        unit((0.4 - yaw) / 0.12) *
        Math.max(-0.12, Math.min(0.12, dx));
    }
    // Pitch can push the projected iris below both image estimates.
    // Limit downward drift only when the other cues put gaze higher.
    if (
      geometry.axis !== "horizontal" &&
      direction.axis !== "horizontal" &&
      y > 0.5 &&
      yaw < 0.3
    ) {
      const appearance = projectRemoteMapping(this.model, basePoint)[1];
      if (!Number.isFinite(appearance)) return [x, y];
      const disagreement = g[1] - Math.max(appearance, q[1]);
      const weight =
        0.5 *
        near *
        unit((disagreement - 0.15) / 0.3) *
        unit((0.3 - yaw) / 0.1) *
        unit((y - 0.5) / 0.13);
      y +=
        weight *
        Math.min(0, Math.max(-0.15, 0.6 * q[1] + 0.4 * appearance - y));
    }
    return [x, y];
  }
  private correct(point: Point | null, o: RemoteObservation): Point | null {
    const h = o.pose,
      ray = this.model.webcamDirection;
    if (
      !point ||
      !o.basePoint ||
      !o.webcamDirection ||
      o.reason ||
      o.singleRgbEye ||
      h?.kind !== "face" ||
      h.yaw == null ||
      h.pitch == null ||
      !(h.scale > 0) ||
      Math.abs(h.yaw) > 1 ||
      !ray ||
      ray.axis === "horizontal" ||
      this.model.inputKind !== "base-point" ||
      ![
        ...point,
        ...o.basePoint,
        ...o.webcamDirection,
        h.pitch,
        h.yaw,
        h.scale,
        o.timestamp,
      ].every(Number.isFinite)
    ) {
      this.reset();
      return point;
    }
    const time = o.timestamp;
    const elapsed = time - (this.history.at(-1)?.time ?? -Infinity);
    if (elapsed <= 0 || elapsed > 200) this.reset();
    const pitch = h.pitch - this.reference.pitch;
    const yaw = h.yaw - this.reference.yaw;
    const growth = h.scale / Math.cos(h.yaw) / this.reference.scale - 1;
    const support = unit((pitch - 0.04) / 0.08) * unit((growth - 0.04) / 0.1);
    if (!(support > 0)) {
      this.reset();
      return point;
    }
    this.history = this.history.filter((s) => time - s.time < 350);
    this.history.push({ time, pitch, yaw });
    const first = this.history[0];
    const motion = Math.hypot(yaw - first.yaw, pitch - first.pitch);
    const direction = projectRemoteMapping(ray, o.webcamDirection)[1];
    const appearance = projectRemoteMapping(this.model, o.basePoint)[1];
    if (!Number.isFinite(direction) || !Number.isFinite(appearance)) {
      this.reset();
      return point;
    }
    const [x, y] = point;
    const turn = unit((Math.abs(yaw) - 0.1) / 0.25);
    const steady =
      unit((pitch - 0.05) / 0.08) *
      unit((growth - 0.08) / 0.1) *
      unit((0.085 - motion) / 0.055);
    const dt = elapsed > 0 && elapsed <= 200 ? elapsed : 80;
    const front = this.frontalY(y, o.basePoint[1], direction, steady, dt);
    // A turned head compresses the estimated horizontal extent. Bound the
    // expansion near the edges and only apply it well outside calibration.
    const width =
      unit((Math.abs(yaw) - 0.24) / 0.2) *
      support *
      unit((0.18 - motion) / 0.1);
    const dx = 1.25 * ((x - 0.5) * Math.tan(yaw) ** 2 + 0.1 * yaw);
    const room = Math.max(0, 0.5 - Math.sign(dx) * (x - 0.5));
    const adjustedX =
      x + width * Math.sign(dx) * Math.min(0.18, Math.abs(dx), 0.8 * room);
    const rayY = direction + 0.5 * yaw;
    const weight = 0.4 * unit((0.6 - rayY) / 0.5);
    const independentY = rayY + weight * (appearance - rayY);
    const turned =
      y + support * 0.85 * Math.max(-0.45, Math.min(0, independentY - y));
    return [adjustedX, front + turn * (turned - front)];
  }
  // Smooth the bias alone, retaining the original timing of deliberate glances.
  private frontalY(
    y: number,
    base: number,
    direction: number,
    support: number,
    dt: number,
  ) {
    if (!support) {
      this.offset = 0;
      return y;
    }
    const gap = Math.max(0, y - base);
    const confidence = unit(
      (Math.max(Math.abs(direction - 0.5), Math.abs(y - 0.5)) - 0.05) / 0.1,
    );
    const upper = unit((0.16 - base) / 0.1) * unit((0.49 - direction) / 0.32);
    const lower = unit((y - 0.88) / 0.19) * unit((base - 0.28) / 0.25);
    const blend =
      0.45 * unit((gap - 0.04) / 0.2) * (1 - 0.75 * lower) + 0.52 * upper;
    const desired = Math.min(0.38, gap * blend * support * confidence);
    this.offset += -Math.expm1(-dt / 450) * (desired - this.offset);
    return y - this.offset;
  }
}
