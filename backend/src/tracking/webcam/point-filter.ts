import { TurnRelocation } from "./relocation";
import { GazeBubbleProcessor } from "../../../../frontend/apps/web/src/features/gaze-bubble/gaze-bubble";
import { webcamMotion } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/calibration";
import type {
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

// Same normalized center as the desktop overlay, before screen animation.
export class PointFilter {
  private filter = new GazeBubbleProcessor();
  private relocation = new TurnRelocation();
  private last: Point | null = null;
  constructor(private viewport: { width: number; height: number }) {}
  reset() {
    this.filter.reset();
    this.last = null;
    this.relocation.reset();
  }
  update(
    point: Point | null,
    o: RemoteObservation,
    followingGlance = false,
    pursuing = false,
  ): Point | null {
    if (this.relocation.confirmed(point, o, this.last, followingGlance))
      this.filter.reset();
    if (!point) {
      this.filter.reset();
      this.last = null;
      return null;
    }
    return (this.last =
      this.filter.update(
        {
          point,
          timestamp: o.timestamp,
          motion: pursuing ? undefined : webcamMotion(o),
        },
        {
          ...this.viewport,
          profile: "remote-webcam",
          stabilize: false,
          verified: false,
          errorRadiusPx: null,
        },
        o.timestamp,
      )?.center ?? null);
  }
}

// A saved profile can outlive its in-memory turn references. Keep small
// webcam jitter on the server, without anchoring or delaying large changes.
export class WebcamDisplayFilter {
  private last?: { point: Point; time: number; epoch: number };

  update(point: Point | null, time: number, epoch: number): Point | null {
    const last = this.last;
    if (!point) {
      this.last = undefined;
      return null;
    }
    const dt = time - (last?.time ?? -Infinity);
    if (last && last.epoch === epoch && dt > 0 && dt < 180) {
      const dx = point[0] - last.point[0],
        dy = point[1] - last.point[1];
      const jitter = Math.max(0, 1 - Math.hypot(dx, dy) / 0.05);
      const retained = jitter * Math.exp(-dt / 45);
      if (retained > 0)
        point = [point[0] - retained * dx, point[1] - retained * dy];
    }
    this.last = { point, time, epoch };
    return point;
  }
}
