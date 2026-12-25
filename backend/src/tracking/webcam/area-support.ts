import type {
  RemoteCalibration,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

function support(distance: number, full: number, limit: number) {
  return Math.min(1, Math.max(0, (limit - distance) / (limit - full)));
}

// Quarter corrections describe a screen-space residual near the setup pose.
// A turn foreshortens the face, so compare depth after removing that effect.
// Only the local residual fades. Global alignment and recenter remain intact.
export function areaSupport(model: RemoteCalibration, o: RemoteObservation) {
  const h = o.pose;
  if (
    o.reason ||
    o.singleRgbEye ||
    h?.kind !== "face" ||
    h.yaw == null ||
    h.pitch == null ||
    h.roll == null ||
    !(h.scale > 0)
  )
    return 0;
  const { min, max } = model.poseBounds;
  const center = (i: number) => (min[i] + max[i]) / 2;
  const translation = Math.hypot(h.x - center(3), h.y - center(4));
  const rotation = Math.hypot(h.yaw - center(0), h.roll - center(2));
  const depth = Math.log(h.scale / Math.max(0.4, Math.cos(h.yaw)));
  const referenceDepth =
    center(5) - Math.log(Math.max(0.4, Math.cos(center(0))));
  return Math.min(
    support(translation, 0.025, 0.075),
    support(rotation, 0.12, 0.55),
    support(Math.abs(h.pitch - center(1)), 0.12, 0.32),
    support(Math.abs(depth - referenceDepth), 0.12, 0.32),
  );
}
