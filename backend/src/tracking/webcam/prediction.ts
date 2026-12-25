import { WebcamPrediction } from "../algorithm/calibration";
import { VerticalGlance } from "./vertical-glance";
import { CornerCorrection } from "./corners";
import { AbsoluteGaze, estimateGaze, reconcileGaze } from "./absolute-gaze";
import { RayConsensus } from "./ray-consensus";
import { Impulse } from "./impulse";
import { RelativeRay, tangentAxes } from "./relative-ray";
import { GlanceCatchUp } from "./catch-up";
import { GlanceLead } from "./glance";
import { perspectiveInput } from "./perspective";
import { TurnPursuit, turnReferences } from "./pursuit";
import { HeldShift } from "./relocation";
import { VerticalCue, verticalReference } from "./vertical";
import { Reacquisition } from "./recovery";
import { BinocularCheck, binocularReference } from "./disagreement";
import { MovementGuard } from "./movement";
import { PostureCorrection } from "./posture";
import { PointFilter, WebcamDisplayFilter } from "./point-filter";
import { poseHolds } from "./holds";
import type {
  RemoteCalibration,
  RemoteObservation,
  CalibrationSample,
  Point,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

type Viewport = { width: number; height: number };
function references(
  samples: CalibrationSample[],
  model: RemoteCalibration,
  viewport: Viewport,
) {
  const absolute = new AbsoluteGaze(samples);
  return {
    model,
    viewport,
    absolute,
    holds: poseHolds(samples),
    disparity: binocularReference(samples),
    vertical: verticalReference(samples),
    axes: tangentAxes(samples),
    turn: turnReferences(samples, absolute.camera),
  };
}
type References = ReturnType<typeof references>;

// Replay only the calibration holds to measure residuals. Share the fitted
// references across reconnects, never the probe's cursor or motion history.
export function fitCompensation(
  samples: CalibrationSample[],
  model: RemoteCalibration,
  viewport: Viewport,
) {
  const ref = references(samples, model, viewport);
  const probe = new MotionTracker(ref);
  const corners = new CornerCorrection(samples, model, (o) => probe.predict(o));
  return { ref, corners };
}
export type Compensation = ReturnType<typeof fitCompensation>;

class MotionTracker {
  private mapping: WebcamPrediction;
  private binocular: BinocularCheck;
  private movement: MovementGuard;
  private posture: PostureCorrection;
  private vertical: VerticalCue;
  private relative: RelativeRay;
  private consensus: RayConsensus;
  private corrected: PointFilter;
  private control: PointFilter;
  private previous: Point | null = null;
  private pursuit: TurnPursuit;
  private pursuing = false;
  private heldShift = new HeldShift();
  private recovery = new Reacquisition();
  private lead = new GlanceLead();
  private catchUp = new GlanceCatchUp();
  private impulse = new Impulse();
  private verticalGlance = new VerticalGlance();

  constructor(
    private ref: References,
    private corners?: CornerCorrection,
  ) {
    this.pursuit = new TurnPursuit(ref.turn);
    this.mapping = new WebcamPrediction(ref.model);
    this.binocular = new BinocularCheck(ref.disparity);
    this.movement = new MovementGuard(ref.holds);
    this.posture = new PostureCorrection(ref.model, ref.holds);
    this.vertical = new VerticalCue(ref.vertical, ref.model);
    this.relative = new RelativeRay(ref.vertical, ref.axes);
    this.consensus = new RayConsensus(ref.vertical.scale, ref.model);
    this.corrected = new PointFilter(ref.viewport);
    this.control = new PointFilter(ref.viewport);
  }

  predict(o: RemoteObservation): Point | null {
    const mapped = this.mapping.predict(o.reason ? null : perspectiveInput(o));
    const measured = this.ref.absolute.refine(mapped, o);
    const adjusted = this.posture.update(measured, o);
    // A confirmed change of fixation supersedes the pre-turn anchor.
    const pursuing = this.pursuit.update(o, adjusted, this.previous);
    if (
      this.heldShift.update(o, this.movement.anchored) ||
      (pursuing && !this.pursuing)
    ) {
      this.movement.reset();
      this.binocular.reset();
      this.corrected.reset();
      this.control.reset();
      this.consensus.reset();
      this.previous = null;
    }
    this.pursuing = pursuing;
    const following = this.movement.followingGlance(o);
    const candidate = this.corrected.update(
      this.binocular.update(adjusted, o, this.previous),
      o,
      following,
      pursuing,
    );
    const base = this.control.update(
      adjusted ? measured : null,
      o,
      following,
      pursuing,
    );
    const combined = this.movement.update(base, candidate, o, pursuing);
    this.previous = combined;
    const anchored = this.movement.anchored;
    const output = this.recovery.update(
      this.vertical.update(combined, o, !anchored),
      o,
    );
    // Let independent eye direction lead intentional glances. While anchored,
    // preserve the held fixation instead of chasing head-induced displacement.
    const cue =
      adjusted && !anchored
        ? this.ref.absolute.cue(o, this.vertical.eyeHeight(o))
        : null;
    const estimate = estimateGaze(adjusted, cue);
    const led = this.lead.update(output, estimate, o);
    const balanced = this.vertical.lateral(led, o, !anchored);
    const free = !anchored && this.vertical.closeToCamera(o);
    const caught = this.catchUp.update(
      balanced,
      cue?.wide ? adjusted : estimate,
      o,
      free,
    );
    const fast = this.impulse.update(caught, estimate, o, free);
    const stabilized = this.relative.update(fast, o, anchored);
    const point = reconcileGaze(
      this.consensus.update(stabilized, o, anchored),
      cue,
    );
    if (!this.corners) return point;
    const responsive = this.verticalGlance.update(point, estimate, o, anchored);
    return this.corners.update(responsive, o);
  }
}

export class CompensatedWebcam {
  private tracker?: MotionTracker;
  private readonly residual = new WebcamDisplayFilter();
  private epoch?: number;
  private last = -Infinity;
  constructor(private readonly calibration: Compensation) {}
  predict(o: RemoteObservation, epoch: number): Point | null {
    // Keep the time-based histories bounded even if a client sends
    // repeated or implausibly close timestamps. Reset on a camera outage.
    const dt = o.timestamp - this.last;
    if (!this.tracker || epoch !== this.epoch || dt < 1 || dt > 800) {
      this.tracker = new MotionTracker(
        this.calibration.ref,
        this.calibration.corners,
      );
    }
    this.epoch = epoch;
    this.last = o.timestamp;
    const p = this.tracker.predict(o);
    // Ray and corner corrections run after the primary fixation filter.
    const valid = !o.reason && p?.every(Number.isFinite) ? p : null;
    return this.residual.update(valid, o.timestamp, epoch);
  }
}
