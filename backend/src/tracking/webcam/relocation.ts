import type {
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

type Reading = { timestamp: number; point: Point; pose: number[] };
function distance(a: number[], b: number[]) {
  return Math.hypot(...a.map((value, index) => value - b[index]));
}

// When a turned head is stationary, the desktop filter can remain on a
// previous fixation. Require two agreeing, fresh samples before releasing it.
export class TurnRelocation {
  private history: Reading[] = [];
  reset() {
    this.history = [];
  }
  confirmed(
    point: Point | null,
    o: RemoteObservation,
    displayed: Point | null,
    followingGlance = false,
  ): boolean {
    const { pose: h, timestamp } = o;
    if (
      !point ||
      h?.kind !== "face" ||
      o.reason ||
      o.singleRgbEye ||
      h.pitch == null ||
      h.yaw == null ||
      h.roll == null ||
      !(h.scale > 0)
    ) {
      this.reset();
      return false;
    }
    const pose = [h.yaw, h.pitch, h.roll, 2 * h.x, 2 * h.y, Math.log(h.scale)];
    const interval = timestamp - (this.history.at(-1)?.timestamp ?? -Infinity);
    const slow = interval > 80 && interval <= 200;
    this.history = this.history.filter(
      (r) =>
        timestamp > r.timestamp && timestamp - r.timestamp < (slow ? 410 : 260),
    );
    this.history.push({ timestamp, pose, point });
    const prior = this.history.at(-3);
    if (
      !prior ||
      !displayed ||
      Math.hypot(h.yaw, h.roll) < (slow ? 0.15 : 0.32)
    )
      return false;
    const span = distance(point, prior.point);
    // After a detected glance the final part of the move can be smaller
    // than a new jump. Confirm the landing before resetting the display.
    const middle = this.history.at(-2)!;
    if (
      followingGlance &&
      span > 0.095 &&
      distance(point, displayed) > 0.115 &&
      distance(point, middle.point) < 0.05 &&
      distance(pose, prior.pose) < 0.065 &&
      distance(pose, middle.pose) < 0.065
    ) {
      this.reset();
      return true;
    }
    if (
      span > 0.18 &&
      distance(point, displayed) > 0.7 * 0.18 &&
      distance(point, this.history.at(-2)!.point) < 0.4 * span &&
      (slow ? this.history.slice(-3) : this.history).every(
        (r) => distance(r.pose, prior.pose) <= (slow ? 0.09 : 0.05),
      )
    ) {
      this.reset();
      return true;
    }
    return false;
  }
}

// A slow eye movement may escape the frame-to-frame change detector. Compare
// two short, settled windows before releasing the pre-turn fixation.
type Evidence = {
  time: number;
  pose: number[];
  ray: Point;
  appearance: Point;
  iris: Point;
};
function center(rows: Evidence[], key: keyof Omit<Evidence, "time">) {
  return rows[0][key].map(
    (_, i) => rows.reduce((total, row) => total + row[key][i], 0) / rows.length,
  );
}
export class HeldShift {
  private rows: Evidence[] = [];
  update(o: RemoteObservation, anchored: boolean) {
    const {
      pose: h,
      timestamp: time,
      webcamDirection: ray,
      basePoint: appearance,
      feature: f,
    } = o;
    if (
      !anchored ||
      o.reason ||
      o.singleRgbEye ||
      !ray ||
      Math.abs(ray[0]) >= 0.65 ||
      !appearance ||
      !f ||
      f.length < 6 ||
      h?.yaw == null ||
      h.pitch == null ||
      h.roll == null ||
      !(h.scale > 0)
    ) {
      this.rows = [];
      return false;
    }
    const yaw = h.yaw;
    const dt = time - (this.rows.at(-1)?.time ?? -Infinity);
    if (dt <= 0 || dt > 200) this.rows = [];
    this.rows = this.rows
      .filter((x) => x.time < time && time - x.time < 650)
      .slice(-63);
    this.rows.push({
      time,
      pose: [
        yaw,
        h.pitch,
        h.roll,
        2 * h.x,
        2 * h.y,
        Math.log(h.scale / Math.cos(yaw)),
      ],
      ray,
      appearance,
      iris: [(f[2] + f[4]) / 2 + 0.35 * yaw, f[3] + f[5]],
    });
    if (Math.hypot(yaw, h.roll) < 0.32) return false;
    const recent = this.rows.slice(-8);
    // Keep the quick release for distinct holds. A slow scan at 60 Hz
    // traverses very little of the screen in eight frames.
    if (
      Math.abs(yaw) >= 0.32 &&
      recent.length === 8 &&
      recent.every((r) => Math.abs(r.pose[0] - yaw) < 0.08) &&
      this.moved(recent.slice(0, 4), recent.slice(4))
    )
      return true;
    if (time - this.rows[0].time < 450) return false;
    const pose = this.rows.at(-1)!.pose;
    if (this.rows.some((r) => distance(r.pose, pose) > 0.055)) return false;
    const first = this.rows.filter((r) => r.time - this.rows[0].time <= 200);
    const second = this.rows.filter((r) => time - r.time <= 200);
    if (first.length < 3 || second.length < 3) return false;
    return this.moved(first, second);
  }
  private moved(first: Evidence[], second: Evidence[]) {
    const change = (k: "ray" | "appearance") => {
      const a = center(first, k),
        b = center(second, k),
        shift = distance(a, b);
      return (
        shift > 0.12 &&
        first.every((r) => distance(r[k], a) < 0.65 * shift) &&
        second.every((r) => distance(r[k], b) < 0.65 * shift)
      );
    };
    return (
      distance(center(first, "pose"), center(second, "pose")) < 0.18 &&
      distance(center(first, "iris"), center(second, "iris")) > 0.03 &&
      change("ray") &&
      change("appearance")
    );
  }
}
