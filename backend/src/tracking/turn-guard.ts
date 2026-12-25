import type {
  Point,
  RemoteObservation,
} from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

type Reading = { time: number; yaw: number; point: Point };

// Short-lived continuity aid for a rapid head turn. Never use targets,
// extrapolate a missing eye reading, or recursively feed back a corrected point.
export class TurnGuard {
  private anchor?: Reading;
  private previous?: Reading;
  private epoch?: number;

  reset() {
    this.anchor = this.previous = undefined;
  }

  update(
    point: Point | null,
    observation: RemoteObservation,
    epoch: number,
  ): Point | null {
    const { timestamp: time, pose } = observation;
    const yaw = pose?.yaw;
    if (
      !point ||
      observation.reason ||
      observation.singleRgbEye ||
      pose?.kind !== "face" ||
      yaw == null ||
      !Number.isFinite(yaw) ||
      !observation.vectors?.leftEye ||
      !observation.vectors.rightEye
    ) {
      this.reset();
      return point;
    }
    const previous = this.previous;
    if (
      this.epoch !== epoch ||
      (previous && (time <= previous.time || time - previous.time > 200))
    ) {
      this.reset();
    }
    this.epoch = epoch;
    this.previous = { time, yaw, point };
    if (Math.abs(yaw) < 0.25) {
      this.anchor = this.previous;
      return point;
    }
    const anchor = this.anchor;
    if (!anchor || !previous) return point;
    const age = time - anchor.time;
    // Release on a rapid eye shift with little change in head angle.
    const jump = Math.hypot(
      point[0] - previous.point[0],
      point[1] - previous.point[1],
    );
    if (age >= 1500 || (Math.abs(previous.yaw - yaw) < 0.025 && jump > 0.15)) {
      this.anchor = undefined;
      return point;
    }
    const strength =
      Math.min(1, (Math.abs(yaw) - 0.25) / 0.25) *
      Math.min(1, (1500 - age) / 500);
    const dx = anchor.point[0] - point[0],
      dy = anchor.point[1] - point[1];
    const weight = strength * Math.min(0.6, 0.18 / Math.hypot(dx, dy));
    return [point[0] + weight * dx, point[1] + weight * dy];
  }
}
