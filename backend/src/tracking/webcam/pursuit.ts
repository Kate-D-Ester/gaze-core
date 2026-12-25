import type {
  CalibrationSample,
  Point,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

import { project, type AbsoluteGaze } from "./absolute-gaze";

function iris(o: RemoteObservation, i: number): Point | null {
  const f = o.feature;
  return f && f.length >= 6 && o.pose?.yaw != null
    ? [f[i] + 0.35 * o.pose.yaw, f[i + 1]]
    : null;
}

export function turnReferences(
  samples: CalibrationSample[],
  camera: AbsoluteGaze["camera"],
) {
  return [
    camera,
    project(samples, (o) => o.basePoint ?? null),
    project(samples, (o) => iris(o, 2), 0.002),
    project(samples, (o) => iris(o, 4), 0.002),
  ];
}

type Reading = {
  time: number;
  pose: number[];
  ray: Point;
  appearance: Point;
  eyes: Point[];
  mapped: Point | null;
  cues: (Point | null)[];
};

function distance(a: number[], b: number[]) {
  return Math.hypot(...a.map((x, i) => x - b[i]));
}

// A slow scan may never pass a single-frame saccade threshold. Compare the
// accumulated motion of both irises and the gaze ray with the image estimate.
// Camera horizontal offsets have the opposite sign to screen coordinates.
function alignedShift(a: Reading, b: Reading) {
  const head = distance(a.pose, b.pose);
  if (head > 0.04) return false;
  const x = b.appearance[0] - a.appearance[0],
    y = b.appearance[1] - a.appearance[1];
  const length = Math.hypot(x, y);
  if (length < 0.035 + head) return false;
  const agrees = (dx: number, dy: number, min: number) => {
    const span = Math.hypot(dx, dy);
    return span > min && x * dx + y * dy > 0.72 * span * length;
  };
  return (
    agrees(a.ray[0] - b.ray[0], b.ray[1] - a.ray[1], 0.016 + head) &&
    a.eyes.every(([ix, iy], i) =>
      agrees(ix - b.eyes[i][0], 1.5 * (b.eyes[i][1] - iy), 0.0045 + 0.3 * head),
    )
  );
}

// Compare displacement in screen units using the same five calibration dots.
// For a large glance from rest, permit a foreshortened image only if the
// projected gaze ray and both eyes corroborate the direction of travel.
function combinedShift(a: Reading, b: Reading, fromRest: boolean): boolean {
  if (!a.mapped || !b.mapped || distance(a.pose, b.pose) < 0.06) return false;
  const dx = b.mapped[0] - a.mapped[0],
    dy = b.mapped[1] - a.mapped[1];
  const length = Math.hypot(dx, dy);
  if (length < 0.075) return false;
  const projections = a.cues.map((start, i) => {
    const end = b.cues[i];
    if (!start || !end) return null;
    const x = end[0] - start[0],
      y = end[1] - start[1];
    return {
      error: Math.hypot(x - dx, y - dy),
      along: (x * dx + y * dy) / length,
    };
  });
  if (projections.every((p) => p && p.error < 0.38 * length)) return true;
  const [ray, image, right, left] = projections;
  if (!fromRest || !ray || !right || !left || !image) return false;
  return (
    length > 0.36 &&
    ray.along > 0.34 &&
    ray.error < 0.27 &&
    Math.abs(right.along - left.along) < 0.7 * length &&
    (right.along + left.along) * 0.5 > 0.2 &&
    (Math.min(right.along, left.along) > 0.06 || image.along > 0.1)
  );
}

export class TurnPursuit {
  private history: Reading[] = [];
  constructor(private readonly references: ReturnType<typeof turnReferences>) {}
  private turns: Reading[] = [];
  private followUntil = -Infinity;
  // Keep pre-turn evidence separate from the settled-head scan. The filtered
  // cursor can still be at the old fixation when both eyes have already moved.
  private turning(now: Reading, previous: Point | null) {
    const last = this.turns.at(-1);
    if (!last || now.time <= last.time || now.time - last.time > 180) {
      this.turns = [now];
      this.followUntil = -Infinity;
      return false;
    }
    this.turns = this.turns.filter((a) => now.time - a.time <= 350);
    // Two distinct samples on each side of a jump reject a single outlier.
    const confirmed = this.turns.some((a, i) => {
      const b = this.turns[i + 1];
      if (
        !b ||
        last.time <= b.time ||
        !previous ||
        !a.mapped ||
        !b.mapped ||
        !now.mapped
      )
        return false;
      if (
        distance(previous, now.mapped) <=
          0.5 * distance(a.mapped, now.mapped) ||
        distance(last.appearance, now.appearance) >=
          0.5 * distance(a.appearance, now.appearance)
      )
        return false;
      const fromRest =
        last.time - b.time <= 130 &&
        distance(a.mapped, b.mapped) < 0.09 &&
        distance(b.mapped, previous) < 0.13 &&
        distance(a.pose, b.pose) < 0.07;
      return (
        combinedShift(a, last, fromRest) && combinedShift(b, now, fromRest)
      );
    });
    if (confirmed) {
      this.turns = [];
      this.followUntil = now.time + 150;
    }
    this.turns.push(now);
    return now.time <= this.followUntil;
  }
  update(o: RemoteObservation, mapped: Point | null, previous: Point | null) {
    const {
      pose: h,
      feature: f,
      basePoint: appearance,
      webcamDirection: ray,
      timestamp: time,
    } = o;
    if (
      !mapped ||
      o.reason ||
      o.singleRgbEye ||
      !(o.quality >= 0.8) ||
      !f ||
      f.length < 6 ||
      !appearance ||
      !ray ||
      h?.kind !== "face" ||
      h.yaw == null ||
      h.pitch == null ||
      h.roll == null ||
      !(h.scale > 0)
    ) {
      this.history = [];
      this.turns = [];
      this.followUntil = -Infinity;
      return false;
    }
    const yaw = h.yaw;
    const now: Reading = {
      time,
      mapped,
      cues: this.references.map((fn) => fn(o)),
      pose: [yaw, h.pitch, h.roll, 2 * h.x, 2 * h.y, Math.log(h.scale)],
      ray,
      appearance,
      eyes: [iris(o, 2)!, iris(o, 4)!],
    };
    const turning = this.turning(now, previous);
    if (Math.abs(yaw) < 0.22) {
      this.history = [];
      return turning;
    }
    const last = this.history.at(-1);
    if (
      !last ||
      time <= last.time ||
      time - last.time > 180 ||
      distance(now.pose, last.pose) > 0.04
    ) {
      this.history = [now];
      return turning;
    }
    this.history = this.history.filter((r) => time - r.time <= 650);
    // Confirm both endpoints. One bad reading cannot initiate a release.
    this.history.push(now);
    return (
      turning ||
      this.history.some((a, i) => {
        const b = this.history[i + 1];
        return (
          b &&
          last.time - b.time >= 50 &&
          alignedShift(a, last) &&
          alignedShift(b, now)
        );
      })
    );
  }
}
