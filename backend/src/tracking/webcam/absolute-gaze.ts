import type {
  CalibrationSample,
  RemoteObservation,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
type Vec = [number, number, number];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec, b: Vec, c: number): Vec => [
  a[0] + c * b[0],
  a[1] + c * b[1],
  a[2] + c * b[2],
];
const normalized = (v: Vec): Vec => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};
function sphere(o: RemoteObservation): Point | null {
  // Approximate dimensions in mm. The subsequent five-point projection
  // compensates the scale, so these priors are only used as a secondary cue.
  const span = 63,
    length = 12,
    setback = 5,
    outward = 1.6,
    elevation = -1;
  const h = o.pose,
    v = o.vectors;
  if (
    h?.kind !== "face" ||
    h.roll == null ||
    h.yaw == null ||
    !(h.scale > 0 && o.width > 0 && o.height > 0) ||
    !v?.face ||
    v.leftEye?.source !== "iris-landmarks" ||
    v.rightEye?.source !== "iris-landmarks" ||
    o.reason ||
    o.singleRgbEye
  )
    return null;
  const width = o.width,
    height = o.height,
    fx = width;
  const forward: Vec = [
    v.face.direction[0],
    v.face.direction[1],
    -v.face.direction[2],
  ];
  const cy = Math.cos(h.yaw),
    sy = Math.sin(h.yaw),
    cr = Math.cos(h.roll),
    sr = Math.sin(h.roll);
  const right: Vec = [cy * cr, -cy * sr, sy];
  const down: Vec = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const d =
    ((span * fx) / (h.scale * width)) *
    Math.hypot(
      right[0] - (h.x - 0.5) * sy,
      right[1] - (((h.y - 0.5) * height) / fx) * sy,
    );
  const points: Vec[] = [];
  for (const side of [-1, 1]) {
    const eye = side < 0 ? v.rightEye : v.leftEye;
    const z = d + 0.5 * span * side * sy;
    const bearing = ([x, y]: Point): Vec => [
      (x - width / 2) / fx,
      (y - height / 2) / fx,
      1,
    ];
    const ray = normalized(bearing(eye.center));
    const C = add(
      add(
        add(add([0, 0, 0], bearing(eye.origin), z), forward, -setback),
        right,
        side * outward,
      ),
      down,
      elevation,
    );
    const tangent = add([-C[0], -C[1], -C[2]], ray, dot(C, ray));
    const dz = length ** 2 - dot(tangent, tangent);
    if (dz <= 0) return null;
    const vector = add(tangent, ray, -Math.sqrt(dz));
    if (vector[2] >= -1) return null;
    const p = add(C, vector, -C[2] / vector[2]);
    points.push(p);
  }
  const result = [0, 1].map((i) => (points[0][i] + points[1][i]) / 2) as Point;
  return result.every(Number.isFinite) ? result : null;
}
// Fit an affine basis to the four opposing edges and center. The five targets
// are used only at setup, in normalized screen coordinates.
type Estimate = (o: RemoteObservation) => Point | null;
export function project(
  s: CalibrationSample[],
  fn: Estimate,
  minDet = 0.01,
): Estimate {
  const holds = [0, 1, 2, 3, 4].map((i) => s.filter((x) => x.targetId === i));
  const groups = holds.map((g) =>
    g
      .map((x) => fn(x.observation))
      .filter((p): p is Point => !!p && p.every(Number.isFinite)),
  );
  if (groups.some((g) => g.length < 5)) return () => null;
  const [center, tl, tr, bl, br] = holds.map((g) => g[0].target);
  const width = tr[0] - tl[0],
    height = bl[1] - tl[1];
  if (!(width > 0 && height > 0) || br[0] !== tr[0] || br[1] !== bl[1])
    return () => null;
  const axes = [0, 1].map((i) => {
    const h = groups.map((g) => median(g.map((z) => z[i])));
    return [
      h.reduce((a, b) => a + b, 0) / 5,
      (h[2] + h[4] - h[1] - h[3]) / (2 * width),
      (h[3] + h[4] - h[1] - h[2]) / (2 * height),
    ];
  });
  const [[x, a, b], [y, c, d]] = axes,
    det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < minDet) return () => null;
  return (o) => {
    const p = fn(o);
    if (!p || !p.every(Number.isFinite)) return null;
    const u = p[0] - x,
      v = p[1] - y;
    return [
      center[0] + (u * d - b * v) / det,
      center[1] + (a * v - u * c) / det,
    ];
  };
}

const unit = (x: number) => Math.max(0, Math.min(1, x));
type Cue = { point: Point; support: number; wide: boolean; angle: number };

// Calibrate independent camera and eye directions once. No display history,
// timestamps, or test targets are used to estimate the current position.
export class AbsoluteGaze {
  readonly camera: Estimate;
  private slope: Estimate;
  private globe: Estimate;
  private head: number[];
  private depth: number;
  constructor(samples: CalibrationSample[]) {
    this.head = (["yaw", "pitch", "x", "y", "scale"] as const).map((k) =>
      median(samples.map((s) => s.observation.pose?.[k] ?? NaN)),
    );
    this.depth = median(
      samples.map(({ observation: { pose: h } }) =>
        h?.yaw != null && h.scale > 0 ? Math.cos(h.yaw) / h.scale : NaN,
      ),
    );
    this.camera = project(samples, (o) => o.webcamDirection ?? null);
    this.slope = project(samples, (o) =>
      o.webcamDirection && o.pose?.yaw != null
        ? [
            o.webcamDirection[0],
            o.webcamDirection[1] + 0.2 * (o.pose.yaw - this.head[0]),
          ]
        : null,
    );
    this.globe = project(samples, sphere, 1e-8);
  }

  private poseDistance(o: RemoteObservation) {
    const h = o.pose;
    if (h?.yaw == null || h.pitch == null || !(h.scale > 0)) return Infinity;
    const [yaw, pitch, cx, cy, scale] = this.head;
    return Math.hypot(
      h.yaw - yaw,
      h.pitch - pitch,
      2 * (h.x - cx),
      2 * (h.y - cy),
      0.5 * Math.log(h.scale / scale),
    );
  }
  // Close to the calibration pose, use two separate inversions of the same
  // measurements. Cap their agreement weight and taper it to zero with motion.
  refine(p: Point | null, o: RemoteObservation): Point | null {
    const h = o.pose;
    if (
      !p ||
      h?.yaw == null ||
      h.pitch == null ||
      !(h.scale > 0) ||
      !o.vectors?.leftEye?.camera ||
      !o.vectors?.rightEye?.camera ||
      o.reason ||
      o.singleRgbEye ||
      !o.basePoint
    )
      return p;
    const q = this.camera(o);
    if (!q) return p;
    const [yaw, , , , scale] = this.head;
    const pose = this.poseDistance(o);
    const dx = q[0] - p[0],
      dy = q[1] - p[1];
    const w =
      0.25 *
      unit((0.16 - pose) / 0.08) *
      unit((0.3 - Math.hypot(dx, dy)) / 0.2);
    const x = p[0] - 0.5,
      y = p[1] - 0.5;
    const edge = unit((0.5 - Math.max(Math.abs(x), Math.abs(y))) / 0.16);
    const growth = unit((h.scale / Math.cos(h.yaw) / scale - 1) / 0.2);
    const correction =
      0.08 *
      y *
      (1 - 4 * x * x) *
      growth *
      edge *
      unit((Math.abs(h.yaw - yaw) - 0.05) / 0.1);
    return Number.isFinite(w + dx + dy + correction)
      ? [p[0] + w * dx, p[1] + w * dy - correction]
      : p;
  }

  cue(o: RemoteObservation, eyeY: number): Cue | null {
    const h = o.pose;
    if (
      h?.kind !== "face" ||
      h.yaw == null ||
      h.pitch == null ||
      o.reason ||
      o.singleRgbEye ||
      !(h.scale > 0 && this.depth > 0)
    )
      return null;
    const angle = h.yaw - this.head[0],
      pitch = h.pitch - this.head[1],
      d = Math.cos(h.yaw) / h.scale / this.depth;
    if (!(Math.abs(angle) < 1 && d > 0.4 && d < 2 && Number.isFinite(pitch)))
      return null;
    const growth = 1 / d - 1;
    const wide = Math.abs(angle) > 0.33;
    const support = wide
      ? unit((Math.abs(angle) - 0.33) / 0.11) *
        unit((pitch - 0.04) / 0.08) *
        unit((growth - 0.04) / 0.1)
      : unit((growth - 0.08) / 0.1) *
        unit((pitch - 0.03) / 0.06) *
        unit((0.25 - Math.abs(angle)) / 0.15);
    if (!support) return null;
    const q = this.slope(o);
    if (!q || q.some((x) => !Number.isFinite(x))) return null;
    // Empirical perspective correction. At high yaw the far eye is less
    // reliable, so use the better exposed iris for the vertical component.
    const x =
      0.5 +
      (q[0] - 0.5 - 0.3 * (1 - d)) * (0.5 + 0.5 * d + Math.tan(angle) ** 2);
    if (wide)
      return o.vectors?.leftEye?.camera &&
        o.vectors?.rightEye?.camera &&
        Number.isFinite(eyeY)
        ? { point: [x + 0.08 * angle, eyeY], support, wide, angle }
        : null;
    const globe = this.globe(o);
    if (!globe) return null;
    const u = x + 0.4 * unit(1 - Math.abs(angle) / 0.35) * (globe[0] - x);
    return {
      point: [u, q[1] + (angle ** 2 + pitch) * (u - 0.5)],
      support,
      wide,
      angle,
    };
  }
}
export function estimateGaze(raw: Point | null, cue: Cue | null): Point | null {
  if (!raw || !cue) return raw;
  const w = cue.support * (cue.wide ? 1 : 0.5);
  return [
    raw[0] + w * (cue.point[0] - raw[0]),
    raw[1] + w * (cue.point[1] - raw[1]),
  ];
}
// A held turn already has a near-eye correction in VerticalCue. Never add
// it twice. A new glance can still use the full estimate to resolve lag.
export function reconcileGaze(p: Point | null, cue: Cue | null): Point | null {
  if (!p || !cue) return p;
  // MovementGuard compensates foreshortening in the upper field. Extend
  // that correction below center only with close-range binocular support.
  if (cue.wide) {
    const edge = p[0] - 0.5;
    const gain =
      Math.min(0.15, 1 / Math.cos(cue.angle) - 1) *
      cue.support *
      unit(3 * (p[1] - 0.5)) *
      unit((0.5 - Math.abs(edge)) / 0.15);
    return [p[0] + gain * edge, p[1]];
  }
  const dx = cue.point[0] - p[0],
    dy = cue.point[1] - p[1];
  const gain =
    0.3 *
    cue.support *
    unit((Math.abs(cue.angle) - 0.025) / 0.075) *
    unit((Math.hypot(dx, dy) - 0.04) / 0.05);
  const limit = (x: number) => gain * Math.max(-0.15, Math.min(0.15, x));
  return [unit(p[0] + limit(dx)), unit(p[1] + limit(dy))];
}
