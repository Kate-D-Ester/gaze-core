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

// Damp small residual movements. Taper smoothly to unfiltered output
// for large gaze changes and never carry a reading across tracking loss.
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
      const jitter = Math.min(
        1,
        Math.max(0, (0.09 - Math.hypot(dx, dy)) / 0.06),
      );
      const retained = jitter * Math.exp(-dt / 75);
      if (retained > 0)
        point = [point[0] - retained * dx, point[1] - retained * dy];
    }
    this.last = { point, time, epoch };
    return point;
  }
}
