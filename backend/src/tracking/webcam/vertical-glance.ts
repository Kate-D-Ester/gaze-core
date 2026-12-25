import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

type State = {
  time: number;
  yaw: number;
  pitch: number;
  ray: number;
  image: number;
  iris: number;
  y: number;
  x: number;
};

// Catch up on a clear upward glance after fixation release. Downward changes
// during partial blinks can look like intentional glances, so leave them alone.
export class VerticalGlance {
  private history: State[] = [];
  private move?: { time: number; y: number };
  update(
    p: Point | null,
    raw: Point | null,
    o: RemoteObservation,
    anchored: boolean,
  ): Point | null {
    const {
      pose: h,
      timestamp: time,
      webcamDirection: d,
      feature: f,
      basePoint: b,
    } = o;
    if (
      !p ||
      !raw ||
      !d ||
      !b ||
      !f ||
      h?.yaw == null ||
      h.pitch == null ||
      o.reason ||
      o.singleRgbEye ||
      !(o.quality >= 0.9) ||
      ![time, h.yaw, h.pitch, ...raw, ...p, d[1], b[1], f[3], f[5]].every(
        Number.isFinite,
      )
    ) {
      this.history = [];
      this.move = undefined;
      return p;
    }
    const s = {
      time,
      yaw: h.yaw,
      pitch: h.pitch,
      ray: d[1],
      image: b[1],
      iris: f[3] + f[5],
      x: raw[0],
      y: raw[1],
    };
    this.history = this.history.filter(
      (a) => time > a.time && time - a.time < 175,
    );
    const source = this.history.find((a) => {
      const head = Math.hypot(s.yaw - a.yaw, s.pitch - a.pitch);
      return (
        head < 0.07 &&
        Math.abs(s.x - a.x) < 0.13 &&
        a.y - s.y > 0.17 &&
        a.ray - s.ray > 0.075 + 0.5 * head &&
        a.image - s.image > 0.08 + 0.5 * head &&
        a.iris - s.iris > 0.013 + 0.06 * head
      );
    });
    this.history.push(s);
    const lag = p[1] - s.y;
    if (!anchored && source && lag > 0.12) this.move = { time, y: source.y };
    if (
      anchored ||
      s.y < 0.06 ||
      !this.move ||
      time < this.move.time ||
      time - this.move.time > 160 ||
      lag <= 0 ||
      this.move.y - s.y < 0.15
    ) {
      this.move = undefined;
      return p;
    }
    if (lag < 0.07) return p;
    return [p[0], p[1] - Math.min(0.19, lag * 0.8)];
  }
}
