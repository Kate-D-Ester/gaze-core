import { z } from "zod";
import {
  createAdaptiveCalibration,
  finishAdaptiveCapture,
} from "../../../frontend/apps/web/src/features/remote-eye-tracking/adaptive-calibration";
import { WebcamPrediction } from "../../../frontend/apps/web/src/features/remote-eye-tracking/calibration";
import { isRemoteCalibration } from "../../../frontend/apps/web/src/features/remote-eye-tracking/calibration-profile-adapter";
import type { RemoteObservation } from "../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const number = z.number().finite().min(-1e12).max(1e12);
const point = z.tuple([number, number]);
const size = z.int().positive().max(32768);
const version = z.string().regex(/^[a-zA-Z0-9.-]{1,80}$/);
const eye = z.strictObject({
  side: z.enum(["left", "right"]),
  source: z.literal("iris-landmarks"),
  origin: point,
  center: point,
  eyeWidth: number,
  camera: point,
  local: point,
});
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
    pose: z
      .strictObject({
        kind: z.literal("face"),
        yaw: number,
        pitch: number,
        roll: number,
        x: number,
        y: number,
        scale: number,
      })
      .nullable(),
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
const frame = z.strictObject({
  type: z.literal("frame"),
  sequence: z.int().nonnegative(),
  epoch: z.int().nonnegative(),
  observation,
});
export class TrackingEngine {
  private predictor?: WebcamPrediction;
  private last = -1;
  handle(input: unknown) {
    if (!input || typeof input !== "object" || !("type" in input))
      throw Error("Invalid message");
    if (input.type === "fit") {
      const { mode, samples, viewport } = fit.parse(input);
      const state = finishAdaptiveCapture(
        createAdaptiveCalibration(mode, false, false, true),
        samples,
        viewport,
      );
      if (!state.result) throw Error("Calibration failed");
      this.predictor = new WebcamPrediction(state.result.model);
      return { type: "ready", model: state.result.model };
    }
    if (input.type === "restore") {
      const { model } = z
        .strictObject({ type: z.literal("restore"), model: z.unknown() })
        .parse(input);
      if (
        !isRemoteCalibration(model) ||
        (model.mode !== "webcam" && model.mode !== "mobile") ||
        model.inputKind !== "base-point"
      )
        throw Error("Unsupported profile");
      this.predictor = new WebcamPrediction(model);
      return { type: "ready" };
    }
    const { sequence, epoch, observation } = frame.parse(input);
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
    };
  }
}
