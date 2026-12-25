import type { CalibrationSample } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";

// Compensation is fitted only after all five binocular holds pass pose validation.
export function poseHolds(samples: CalibrationSample[]) {
  return Array.from({ length: 5 }, (_, id) => {
    const poses = samples
      .filter((s) => s.targetId === id)
      .map((s) => s.observation.pose!);
    const mid = (k: "yaw" | "pitch" | "scale" | "x") =>
      median(poses.map((p) => p[k]!));
    return {
      yaw: mid("yaw"),
      pitch: mid("pitch"),
      scale: mid("scale"),
      x: mid("x"),
    };
  });
}
