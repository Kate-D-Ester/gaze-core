import type {
  RemoteObservation,
  Point,
} from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

import { EYE_CENTER_SETBACK } from "./algorithm/face-perspective";
type Sample = { time: number; point: Point; eyes?: [Point, Point] };
function eyeOffsets({
  vectors,
  pose,
}: RemoteObservation): [Point, Point] | undefined {
  const left = vectors?.leftEye?.camera,
    right = vectors?.rightEye?.camera;
  if (!left || !right || pose?.yaw == null) return;
  // Approximate rotation of the eye centre in camera coordinates.
  const x = EYE_CENTER_SETBACK * Math.sin(pose.yaw);
  const y = EYE_CENTER_SETBACK * Math.sin(pose.pitch ?? 0);
  const relative = (p: Point): Point => [p[0] + x, p[1] + y];
  return [relative(left), relative(right)];
}

function driftWeight(
  ref: Sample,
  current: Sample,
  axis: number,
  drift: number,
) {
  if (!ref.eyes || !current.eyes) return 1;
  // Horizontal camera coordinates are mirrored relative to the display.
  const sign = Math.sign(drift) * (axis === 0 ? 1 : -1);
  const support = Math.max(
    0,
    Math.min(
      sign * (current.eyes[0][axis] - ref.eyes[0][axis]),
      sign * (current.eyes[1][axis] - ref.eyes[1][axis]),
    ),
  );
  // Half weight at a shared displacement of 2% of eye width.
  return 1 / (1 + (support / 0.02) ** 2);
}
const FRONTAL = 0.2;
const YAW_STEP = 0.035;
const MAX_OFFSET = 0.35;

// Experimental: estimate drift only during outward rotation. In fixed mode, a steady pose
// carries a translation, so subsequent eye movement passes through at unit gain.
export class TurnOffset {
  constructor(private readonly mode: "fixed" | "responsive" = "fixed") {}

  private history: Sample[] = [];
  private reference?: Sample & { yaw: number };
  private offset: Point = [0, 0];
  private stream?: { epoch: number; width: number; height: number };
  reset() {
    this.history = [];
    this.reference = undefined;
    this.stream = undefined;
    this.offset = [0, 0];
  }
  update(
    point: Point | null,
    observation: RemoteObservation,
    epoch: number,
  ): Point | null {
    const { timestamp: time, pose, width, height } = observation;
    const yaw = pose?.yaw;
    if (
      !point ||
      observation.reason ||
      observation.singleRgbEye ||
      pose?.kind !== "face" ||
      yaw == null ||
      !Number.isFinite(yaw)
    ) {
      this.reset();
      return point;
    }
    const last = this.history.at(-1);
    if (
      !last ||
      time <= last.time ||
      time - last.time > 200 ||
      this.stream?.epoch !== epoch ||
      this.stream.width !== width ||
      this.stream.height !== height ||
      (this.reference && this.reference.yaw * yaw < 0)
    )
      this.reset();
    this.stream = { epoch, width, height };
    const angle = Math.abs(yaw);
    if (!this.reference && angle >= FRONTAL) return point;
    this.history = this.history.filter((s) => time - s.time < 100);
    this.history.push({ time, point, eyes: eyeOffsets(observation) });
    const mean = (i: number) =>
      this.history.reduce((sum, s) => sum + s.point[i], 0) /
      this.history.length;
    const meanEye = (side: number): Point => {
      const axis = (i: number) =>
        this.history.reduce((s, f) => s + f.eyes![side][i], 0) /
        this.history.length;
      return [axis(0), axis(1)];
    };
    const current: Sample & { yaw: number } = {
      time,
      yaw,
      point: [mean(0), mean(1)],
      eyes: this.history.every((f) => f.eyes)
        ? [meanEye(0), meanEye(1)]
        : undefined,
    };
    const ref = this.reference;
    if (!ref || angle < FRONTAL) {
      this.reference = current;
      this.offset = [0, 0];
      return point;
    }
    const change = angle - Math.abs(ref.yaw);
    if (change > YAW_STEP) {
      // Bound both the contribution of one angular step and the total correction.
      const gain = this.mode === "responsive" ? 2 / 3 : 0.85;
      const updateAxis = (i: number) => {
        const drift = ref.point[i] - current.point[i];
        const delta = Math.max(-2 * change, Math.min(2 * change, drift));
        return Math.max(
          -MAX_OFFSET,
          Math.min(
            MAX_OFFSET,
            this.offset[i] + gain * delta * driftWeight(ref, current, i, drift),
          ),
        );
      };
      this.offset = [updateAxis(0), updateAxis(1)];
    } else if (change < -YAW_STEP) {
      const ratio = angle / Math.abs(ref.yaw);
      this.offset = [this.offset[0] * ratio, this.offset[1] * ratio];
    }
    if (Math.abs(change) > YAW_STEP || time - ref.time >= 150)
      this.reference = current;
    const weight = Math.min(1, (angle - FRONTAL) / 0.2);
    const apply = (axis: number) => {
      const offset = this.offset[axis];
      if (this.mode === "fixed") return point[axis] + weight * offset;
      // Taper a stale correction when the measured gaze moves toward
      // the opposite edge. Forget it once it loses all support.
      const distance = Math.sign(offset) * (current.point[axis] - 0.5);
      const support = Math.max(0, Math.min(1, 2 / 3 + 2 * distance));
      if (support === 0) this.offset[axis] = 0;
      return point[axis] + weight * offset * support;
    };
    return [apply(0), apply(1)];
  }
}
