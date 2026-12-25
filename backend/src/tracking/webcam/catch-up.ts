import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
type Reading = {
  time: number;
  yaw: number;
  pitch: number;
  x: number;
  ray: number;
};
// Near the camera, a horizontal saccade during a turn can outpace the
// desktop filter. Catch up only in the direction confirmed by the ray.
// Do not extrapolate beyond the current posture-corrected observation.
export class GlanceCatchUp {
  private history: Reading[] = [];
  update(
    point: Point | null,
    raw: Point | null,
    o: RemoteObservation,
    freeAndNear: boolean,
  ): Point | null {
    const { pose: h, webcamDirection: d, timestamp: time } = o;
    if (
      !point ||
      !raw ||
      !d ||
      o.reason ||
      o.singleRgbEye ||
      h?.yaw == null ||
      h.pitch == null ||
      ![time, ...point, ...raw, ...d, h.pitch, h.yaw].every(Number.isFinite)
    ) {
      this.history = [];
      return point;
    }
    const { yaw, pitch } = h;
    this.history = this.history.filter(
      (s) => time > s.time && time - s.time <= 150,
    );
    const first = this.history[0];
    const before = this.history.find(
      (s) =>
        Math.abs(yaw - s.yaw) < 0.1 &&
        Math.abs(pitch - s.pitch) < 0.1 &&
        Math.abs(s.x - raw[0]) > 0.22 &&
        Math.sign(s.x - raw[0]) * (d[0] - s.ray) > 0.12,
    );
    this.history.push({ time, x: raw[0], ray: d[0], yaw, pitch });
    if (
      !freeAndNear ||
      !before ||
      !(o.quality >= 0.9) ||
      Math.abs(d[0]) >= 0.6 ||
      (Math.abs(yaw) <= 0.1 && Math.abs(yaw - first.yaw) <= 0.025)
    )
      return point;
    const sign = Math.sign(raw[0] - before.x);
    const lag = sign * (raw[0] - point[0]);
    if (lag <= 0.035) return point;
    const x = point[0] + sign * Math.min(0.34, lag);
    return [Math.min(1, Math.max(0, x)), point[1]];
  }
}
