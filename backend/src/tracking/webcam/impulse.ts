import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
type Step = {
  time: number;
  pitch: number;
  yaw: number;
  roll: number;
  x: number;
  raw: number;
  iris: number;
  ray: number;
};
// Only lead a fast crossing in mid-screen. Never feed extrapolated positions
// back to the calibration, motion tracker or velocity history.
export class Impulse {
  private history: Step[] = [];
  update(
    point: Point | null,
    raw: Point | null,
    o: RemoteObservation,
    freeAndNear: boolean,
  ): Point | null {
    const { pose: h, webcamDirection: d, feature: a, timestamp: time } = o;
    if (
      !point ||
      !raw ||
      !d ||
      h?.yaw == null ||
      h.pitch == null ||
      h.roll == null ||
      !a ||
      a.length < 6 ||
      o.reason ||
      !freeAndNear ||
      o.singleRgbEye ||
      !(o.quality >= 0.9) ||
      ![
        time,
        ...point,
        ...raw,
        ...d,
        ...a.slice(2, 6),
        h.pitch,
        h.roll,
        h.yaw,
      ].every(Number.isFinite) ||
      Math.abs(d[0]) > 0.6
    ) {
      this.history = [];
      return point;
    }
    const now: Step = {
      time,
      pitch: h.pitch,
      yaw: h.yaw,
      roll: h.roll,
      x: point[0],
      raw: raw[0],
      iris: -(a[2] + a[4]) / 2 - 0.35 * h.yaw,
      ray: -d[0],
    };
    this.history = this.history.filter(
      (s) => time > s.time && time - s.time < 150,
    );
    const before = this.history[0],
      last = this.history.at(-1);
    this.history.push(now);
    if (
      !before ||
      !last ||
      Math.abs(now.x - 0.5) >= 0.25 ||
      Math.abs(h.yaw) <= 0.12
    )
      return point;
    const dx = now.x - before.x,
      s = Math.sign(dx);
    if (
      Math.abs(dx) > 0.14 &&
      Math.hypot(
        now.pitch - before.pitch,
        now.yaw - before.yaw,
        now.roll - before.roll,
      ) < 0.09 &&
      s * (now.x - last.x) > 0.06 &&
      s * (now.raw - before.raw) > 0.09 &&
      s * (now.ray - before.ray) > 0.1 &&
      s * (now.iris - before.iris) > 0.012
    ) {
      const lead = Math.min(
        0.08,
        Math.abs(dx) * Math.min(0.4, 30 / (time - before.time)),
      );
      return [now.x + s * lead, point[1]];
    }
    return point;
  }
}
