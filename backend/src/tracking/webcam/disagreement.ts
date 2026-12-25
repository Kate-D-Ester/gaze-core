import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
import type {
  Point,
  RemoteObservation,
  CalibrationSample,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

export function binocularReference(samples: CalibrationSample[]) {
  const offsets = samples.flatMap(({ observation: { feature: f } }) =>
    f && f.length >= 6 ? [f[4] - f[2]] : [],
  );
  return offsets.length ? median(offsets) : 0;
}

// During a wide turn an occluded iris can flip the usual binocular disparity.
// Temporarily reduce the influence of those samples before the display filter
// treats a run of them as a new fixation. Never bridge tracking loss.
export class BinocularCheck {
  private anchor?: { point: Point; time: number };
  private suspect = -Infinity;
  private seenFrontal = false;
  private last = -Infinity;
  constructor(private readonly reference: number) {}
  reset() {
    this.anchor = undefined;
    this.suspect = -Infinity;
    this.seenFrontal = false;
    this.last = -Infinity;
  }
  update(
    point: Point | null,
    o: RemoteObservation,
    previous: Point | null,
  ): Point | null {
    const { feature: f, timestamp: time } = o;
    if (time <= this.last || time - this.last > 200) {
      this.anchor = undefined;
      previous = null;
      this.suspect = -Infinity;
      this.seenFrontal = false;
    }
    this.last = time;
    if (!point || !f || f.length < 6 || o.reason || o.singleRgbEye) {
      this.anchor = undefined;
      this.suspect = -Infinity;
      this.seenFrontal = false;
      return point;
    }
    if (Math.abs(o.pose?.yaw ?? Infinity) < 0.4) this.seenFrontal = true;
    const extended = this.seenFrontal;
    const reversed =
      Math.abs(o.pose?.yaw ?? 0) > 0.45 &&
      this.reference > 0.04 &&
      f[4] - f[2] < -0.2 * this.reference;
    const extreme =
      Math.abs(o.pose?.yaw ?? 0) > 0.45 &&
      Math.abs(o.webcamDirection?.[0] ?? 0) > 0.6;
    if (reversed || (extended && extreme)) this.suspect = time;
    if (time - this.suspect > (extended ? 250 : 0)) {
      this.anchor = { point: previous ?? point, time };
      return point;
    }
    if (!this.anchor) return point;
    const weight = Math.exp(
      -Math.max(0, time - this.anchor.time - 120) / (extended ? 1600 : 700),
    );
    return [
      point[0] + weight * (this.anchor.point[0] - point[0]),
      point[1] + weight * (this.anchor.point[1] - point[1]),
    ];
  }
}
