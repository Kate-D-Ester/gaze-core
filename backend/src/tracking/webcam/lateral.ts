import type { Point } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
const unit = (x: number) => Math.min(1, Math.max(0, x));

// At close range the camera ray is sensitive to face bearing. Use its
// horizontal component only after a new glance has released the fixation.
// The residuals are empirical, bounded and expressed in screen fractions.
export function lateralBalance(
  point: Point,
  yaw: number,
  pitch: number,
  growth: number,
  centerOffset: number,
  rayX?: number,
): Point {
  let [x, y] = point;
  const angle = Math.abs(yaw);
  if (
    ![x, y, yaw, pitch, growth, centerOffset].every(Number.isFinite) ||
    angle > 1 ||
    growth <= 0.08
  )
    return point;
  if (rayX != null && Number.isFinite(rayX)) {
    const weight =
      unit((angle - 0.33) / 0.1) *
      unit((growth - 0.08) / 0.1) *
      unit((pitch - 0.04) / 0.08);
    const bearing = (0.22 + 0.15 * (y - 0.5)) * yaw;
    const estimate = 0.5 + (rayX - 0.5 + bearing) / Math.cos(yaw);
    x += weight * 0.55 * Math.max(-0.15, Math.min(0.15, estimate - x));
  }
  const support = unit((growth - 0.09) / 0.1) * unit((pitch - 0.08) / 0.06);
  const edge = x - 0.5;
  const translation =
    unit((0.25 - angle) / 0.15) *
    centerOffset *
    unit((Math.abs(edge) - 0.06) / 0.12);
  const expansion =
    unit((angle - 0.3) / 0.15) *
    unit((-edge * yaw - 0.03) / 0.05) *
    unit((0.36 - Math.abs(edge)) / 0.08) *
    edge *
    0.1;
  x += support * (translation + expansion);
  // Residual vertical tilt reverses sign when looking across the turn.
  const lower =
    unit((growth - 0.08) / 0.12) *
    unit((pitch - 0.04) / 0.08) *
    unit((0.4 - angle) / 0.1) *
    unit((y - 0.5) / 0.12);
  const wide =
    rayX != null
      ? unit((growth - 0.08) / 0.12) *
        unit((pitch - 0.04) / 0.08) *
        unit((angle - 0.32) / 0.1)
      : 0;
  const tilt =
    lower * 0.8 * yaw * (x - 0.5) - wide * yaw * (0.2 * (x - 0.5) + 0.02);
  return [x, y + Math.max(-0.1, Math.min(0.1, tilt))];
}
