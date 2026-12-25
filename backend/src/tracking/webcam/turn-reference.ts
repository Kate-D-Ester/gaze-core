import type { Point } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const unit = (x: number) => Math.max(0, Math.min(1, x));
const cap = (x: number, max: number) => Math.max(-max, Math.min(max, x));
type Sample = { time: number; point: Point };

// Keep a short average of the corrected gaze *before* turning. A single
// passing frontal frame can otherwise overwrite the reference mid-turn.
export class TurnReference {
  private turned = false;
  private last?: { time: number; yaw: number };
  private pool: Sample[] = [];
  private reference?: Sample;
  get ready() {
    return !!this.reference;
  }
  reset() {
    this.turned = false;
    this.pool = [];
    this.reference = undefined;
    this.last = undefined;
  }
  update(
    point: Point,
    ray: Point,
    time: number,
    yaw: number,
    growth: number,
  ): Point {
    const last = this.last;
    if (
      ![...point, ...ray, time, yaw, growth].every(Number.isFinite) ||
      growth <= 0.1
    ) {
      this.reset();
      return point;
    }
    if (!last || time <= last.time || time - last.time > 200) {
      this.reset();
      this.last = { time, yaw };
      return point;
    }
    this.last = { time, yaw };
    const speed = (Math.abs(yaw - last.yaw) * 50) / (time - last.time);
    this.pool = this.pool.filter((s) => time - s.time <= 350);
    if (speed < 0.02 && Math.abs(yaw) < 0.1 && growth > 0.12) {
      const [x, y] = point;
      // Near the camera, allow for a larger gaze excursion. Limit how far
      // either axis of the independent calibrated direction can pull it.
      const sample: Point = [
        x + cap((x - 0.5) * 0.35 * growth, 0.03) + 0.3 * cap(ray[0] - x, 0.05),
        y + 0.7 * cap(ray[1] - y, 0.08),
      ];
      this.pool.push({ point: sample, time });
      if (this.pool.length >= 3) {
        const mean = (i: number) =>
          this.pool.reduce((sum, s) => sum + s.point[i], 0) / this.pool.length;
        this.reference = { point: [mean(0), mean(1)], time };
      }
    }
    const ref = this.reference;
    if (!ref || ref.time === time) return point;
    const age = time - ref.time;
    const dx = ref.point[0] - point[0],
      dy = ref.point[1] - point[1];
    const distance = Math.hypot(dx, dy);
    if (age >= 4200 || distance >= 0.17) {
      this.reset();
      return point;
    }
    // Depth variation alone is not a turn.
    if (Math.abs(yaw) > 0.1) this.turned = true;
    if (!this.turned) return point;
    const weight =
      0.85 *
      unit(age / 200) *
      unit((4200 - age) / 600) *
      unit((0.17 - distance) / 0.07);
    return [point[0] + weight * dx, point[1] + weight * dy];
  }
}
