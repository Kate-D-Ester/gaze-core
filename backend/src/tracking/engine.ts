import {
  fitWebcamTurn,
  scoreFreeMotion,
  scoreHeadMovementCheck,
} from "./algorithm/head-motion-calibration";
import { z } from "zod";
import {
  createAdaptiveCalibration,
  finishAdaptiveCapture,
} from "./algorithm/adaptive-calibration";
import {
  remoteTrackingPoint,
  WebcamPrediction,
  predictRemoteGazeWithoutHeadCorrection,
} from "./algorithm/calibration";
import { isRemoteCalibration } from "../../../frontend/apps/web/src/features/remote-eye-tracking/calibration-profile-adapter";
import type { RemoteObservation } from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const number = z.number().finite().min(-1e12).max(1e12);
const point = z.tuple([number, number]);
const size = z.int().positive().max(32768);
const version = z.string().regex(/^[a-zA-Z0-9.-]{1,80}$/);
const eye = z.strictObject({
  side: z.enum(["left", "right"]),
  source: z.enum(["iris-landmarks", "ir-pupil"]),
  origin: point,
  center: point,
  eyeWidth: number,
  camera: point,
  local: point,
});
const vector = z.tuple([number, number, number]);
const pupil = z.strictObject({ center: point, confidence: number }).nullable();
const geometry = z.strictObject({
  version: z.literal("ir-rigid-head-v2"),
  headConfidence: number,
  frame: z.strictObject({
    rotation: z.array(vector).length(3),
    translation: vector,
    intrinsics: z.strictObject({
      fx: number,
      fy: number,
      cx: number,
      cy: number,
    }),
  }),
  pupils: z.tuple([pupil, pupil]),
});
const pose = z
  .strictObject({
    kind: z.enum(["face", "eye-reference"]),
    yaw: number.nullable(),
    pitch: number.nullable(),
    roll: number.nullable(),
    x: number,
    y: number,
    scale: number,
  })
  .nullable();
const observation = z
  .strictObject({
    timestamp: number,
    width: size,
    height: size,
    quality: number,
    feature: z.array(number).max(64).nullable(),
    featureVersion: version.optional(),
    basePoint: point.nullable(),
    baseModelVersion: version.optional(),
    webcamDirection: point.optional(),
    pose,
    singleRgbEye: z.enum(["leftEye", "rightEye"]).optional(),
    cameraOcularOffsets: z.array(number).length(4).optional(),
    lidAdjustment: z
      .strictObject({
        weight: number,
        rawAppearanceX: number.optional(),
        rawDirectionX: number.optional(),
        rawAppearanceY: number,
        rawDirectionY: number.optional(),
      })
      .optional(),
    vectors: z
      .strictObject({
        coordinateSpace: z.literal(
          "camera-image-x-right-y-down-z-toward-camera",
        ),
        face: z
          .strictObject({
            origin: point,
            direction: z.tuple([number, number, number]),
          })
          .nullable(),
        leftEye: eye.nullable(),
        rightEye: eye.nullable(),
      })
      .optional(),
    binocularGeometry: geometry.optional(),
    unavailable: z.boolean(),
  })
  .transform(({ unavailable, ...value }): RemoteObservation => ({
    ...value,
    eyes: [],
    faceBox: null,
    reason: unavailable ? "unavailable" : null,
    method: "webcam",
    processingMs: 0,
  }));
const fit = z.strictObject({
  type: z.literal("fit"),
  mode: z.enum(["webcam", "mobile"]).default("webcam"),
  samples: z
    .array(z.strictObject({ observation, target: point, targetId: z.int() }))
    .min(90)
    .max(600),
  viewport: z.strictObject({ width: size, height: size }),
});
const sample = z.strictObject({
  observation,
  target: point,
  targetId: z.int().nonnegative(),
});
const profile =
  z.custom<
    import("../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types").RemoteCalibration
  >(isRemoteCalibration);
const capture = z.strictObject({
  type: z.literal("calibrate"),
  mode: z.enum(["webcam", "mobile", "ir"]),
  phase: z.enum(["personal", "head", "refinement"]),
  headMovement: z.boolean(),
  quickWebcam: z.boolean(),
  refineAfterHead: z.boolean(),
  candidate: profile.nullable(),
  training: z.array(sample).max(900),
  samples: z.array(sample).max(3600),
  attemptCount: z.int().min(0).max(4500).default(0),
  refinementSamples: z.array(sample).max(600).optional(),
  viewport: z.strictObject({ width: size, height: size }),
});
const sweep = z.strictObject({
  type: z.literal("sweep"),
  attempts: z.array(sample).min(1).max(200),
});
type Attempts = z.output<typeof sweep>["attempts"];
function calibrate(input: unknown, attempts: Attempts) {
  const c = capture.parse(input);
  if (
    c.attemptCount !== attempts.length ||
    (attempts.length && (c.mode !== "ir" || c.phase !== "head"))
  )
    throw Error("Invalid sweep");
  if (
    c.mode !== "ir" &&
    (!c.quickWebcam || c.headMovement || c.phase !== "personal")
  )
    throw Error("Unsupported capture");
  if (c.phase !== "personal" && c.candidate?.mode !== c.mode)
    throw Error("Invalid calibration");
  const state = createAdaptiveCalibration(
    c.mode,
    c.headMovement,
    c.refineAfterHead,
    c.quickWebcam,
  );
  const next = finishAdaptiveCapture(
    {
      ...state,
      phase: c.phase,
      candidate: c.candidate,
      training: c.training,
      refinementSamples: c.refinementSamples,
      ...(c.phase === "refinement" && {
        refinementHeadCapture: { samples: [], sphereDiagnostic: null },
      }),
    },
    c.samples,
    c.viewport,
    c.phase === "head" ? attempts : undefined,
  );
  // Return only fit results and sample references, never echo the measurement stream.
  const {
    result,
    training,
    refinementSamples,
    refinementHeadCapture,
    ...rest
  } = next;
  const ids = (values: typeof training) =>
    values.map((s) => [s.observation.timestamp, s.targetId]);
  return {
    type: "calibrated" as const,
    point: undefined,
    model: undefined,
    state: {
      ...rest,
      training: ids(training),
      refinementSamples: refinementSamples && ids(refinementSamples),
      refinementHeadCapture: refinementHeadCapture && {
        ...refinementHeadCapture,
        samples: ids(refinementHeadCapture.samples),
      },
      result: result && {
        ...result,
        samples: ids(result.samples),
        headSamples: ids(result.headSamples),
        refinement: result.refinement && {
          ...result.refinement,
          samples: ids(result.refinement.samples),
        },
      },
    },
  };
}
const movement = z.strictObject({
  type: z.literal("movement"),
  viewport: z.strictObject({ width: size, height: size }),
  task: z.union([
    z.enum(["x", "y", "scale", "yaw", "pitch", "roll"]),
    z.strictObject({
      min: z.array(number).length(6),
      max: z.array(number).length(6),
    }),
  ]),
  readings: z
    .array(
      z.strictObject({
        target: point,
        targetId: z.int().min(0).max(99),
        timestamp: number,
        pose,
        singleRgbEye: z.enum(["leftEye", "rightEye"]).optional(),
        projected: point.nullable(),
      }),
    )
    .max(6000),
});
function movementCorrection(input: unknown) {
  const { task, viewport, readings } = movement.parse(input);
  const samples = readings.map(
    ({ target, targetId, timestamp, pose, singleRgbEye, projected }) => ({
      target,
      targetId,
      observation: observation.parse({
        timestamp,
        pose,
        singleRgbEye,
        basePoint: projected,
        quality: 1,
        width: viewport.width,
        height: viewport.height,
        feature: null,
        unavailable: !projected,
      }),
    }),
  );
  const project = (o: RemoteObservation | null) => o?.basePoint ?? null;
  const result =
    typeof task === "string"
      ? scoreHeadMovementCheck(task, samples, viewport, project)
      : fitWebcamTurn(scoreFreeMotion(samples, viewport, project), task);
  return {
    type: "movement" as const,
    result,
    point: undefined,
    model: undefined,
  };
}
const correction = {
  targetCount: z.int().min(1).max(100),
  verified: z.literal(false),
  areas: z
    .partialRecord(
      z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]),
      z.array(point).length(3),
    )
    .optional(),
};
const display = z.strictObject({
  offset: point,
  alignment: z
    .discriminatedUnion("method", [
      z.strictObject({
        ...correction,
        method: z.literal("translation"),
        offset: point,
      }),
      z.strictObject({
        ...correction,
        method: z.literal("affine"),
        coefficients: z.tuple([vector, vector]),
      }),
    ])
    .nullable(),
});
const frame = z.strictObject({
  display: display.optional(),
  type: z.literal("frame"),
  sequence: z.int().nonnegative(),
  epoch: z.int().nonnegative(),
  observation,
});
export class TrackingEngine {
  private model?: import("../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types").RemoteCalibration;
  private predictor?: WebcamPrediction;
  private last = -1;
  private attempts: Attempts = [];
  handle(input: unknown) {
    if (!input || typeof input !== "object" || !("type" in input))
      throw Error("Invalid message");
    if (input.type === "movement") return movementCorrection(input);
    if (input.type === "sweep") {
      const batch = sweep.parse(input);
      if (this.attempts.length + batch.attempts.length > 4500)
        throw Error("Sweep too long");
      this.attempts.push(...batch.attempts);
      return { type: "received" as const, point: undefined, model: undefined };
    }
    if (input.type === "calibrate") {
      const attempts = this.attempts;
      this.attempts = [];
      return calibrate(input, attempts);
    }
    if (input.type === "fit") {
      const { mode, samples, viewport } = fit.parse(input);
      const state = finishAdaptiveCapture(
        createAdaptiveCalibration(mode, false, false, true),
        samples,
        viewport,
      );
      if (!state.result) throw Error("Calibration failed");
      this.model = state.result.model;
      this.predictor = new WebcamPrediction(state.result.model);
      return { type: "ready", model: state.result.model };
    }
    if (input.type === "restore") {
      const { model } = z
        .strictObject({ type: z.literal("restore"), model: z.unknown() })
        .parse(input);
      if (
        !isRemoteCalibration(model) ||
        (model.mode !== "ir" && model.inputKind !== "base-point")
      )
        throw Error("Unsupported profile");
      this.model = model;
      this.predictor = new WebcamPrediction(model);
      return { type: "ready" };
    }
    const { sequence, epoch, observation, display } = frame.parse(input);
    if (sequence <= this.last || !this.predictor) throw Error("Out of order");
    this.last = sequence;
    const point = observation.reason
      ? this.predictor.predict(null, epoch)
      : this.predictor.predict(observation, epoch);
    return {
      type: "point",
      sequence,
      point,
      timestamp: observation.timestamp,
      quality: observation.quality,
      calibrated:
        display && this.model
          ? remoteTrackingPoint(
              point,
              display.alignment,
              display.offset,
              this.model,
              observation,
            )
          : undefined,
      before:
        this.model &&
        !observation.reason &&
        (!this.model.motionFit ||
          this.model.motionFit.movingReadout ||
          this.model.headCorrection)
          ? predictRemoteGazeWithoutHeadCorrection(this.model, observation)
          : null,
    };
  }
}
