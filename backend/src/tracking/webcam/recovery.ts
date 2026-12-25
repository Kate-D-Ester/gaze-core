import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
const unit = (n: number) => Math.min(1, Math.max(0, n));

// A short tracking gap may be followed by an unreliable single-eye frame.
// Keep missing readings missing. A confident binocular update takes effect immediately.
export class Reacquisition {
  private last?: { time: number; point: Point; pose: number[] };
  update(point: Point | null, o: RemoteObservation): Point | null {
    const { timestamp: time, pose: h } = o;
    const age = time - (this.last?.time ?? -Infinity);
    if (age <= 0 || age > 800) this.last = undefined;
    if (
      !point ||
      h?.kind !== "face" ||
      h.yaw == null ||
      h.pitch == null ||
      !(h.scale > 0)
    )
      return point;
    const pose = [h.yaw, h.pitch, 2 * h.x, 2 * h.y, Math.log(h.scale)];
    if (!o.singleRgbEye && o.quality >= 0.8 && !o.reason) {
      this.last = { time, point, pose };
      return point;
    }
    if (!this.last) return point;
    const ref = this.last;
    const travel = Math.hypot(...pose.map((x, i) => x - ref.pose[i]));
    const weak = o.singleRgbEye
      ? 1
      : Math.max(
          unit((Math.abs(h.yaw) - 0.18) / 0.22),
          unit((travel - 0.04) / 0.12),
        );
    const w =
      weak * Math.exp(-Math.max(0, age - 100) / 600) * unit((800 - age) / 200);
    return [
      point[0] + w * (ref.point[0] - point[0]),
      point[1] + w * (ref.point[1] - point[1]),
    ];
  }
}
