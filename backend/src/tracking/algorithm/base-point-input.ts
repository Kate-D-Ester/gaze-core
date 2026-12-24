import { predictBasePointSpatial } from "./base-point-spatial";
import type {
  Point,
  RemoteCalibration,
  RemoteObservation,
} from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";
import { hasRgbBasePoint } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-input";
export * from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-input";

/** Predict valid eye readings; measured pose coverage is reported separately from availability. */
export function predictBasePointCandidate(
  model: RemoteCalibration,
  observation: RemoteObservation,
): Point | null {
  const featureVersion =
    observation.featureVersion ?? `legacy-${observation.feature?.length ?? 0}`;
  if (
    model.inputKind !== "base-point" ||
    model.featureVersion !== featureVersion ||
    model.baseModelVersion !== observation.baseModelVersion ||
    !hasRgbBasePoint(observation)
  ) {
    return null;
  }
  return predictBasePointSpatial(model, observation.basePoint!);
}
