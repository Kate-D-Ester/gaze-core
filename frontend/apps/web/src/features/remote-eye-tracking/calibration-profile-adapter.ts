import { isRgbMode } from "./remote-eye-tracking.types"
import {
  hasOnlyKeys,
  isFiniteNumber,
  isMatrix,
  isRecord,
  isVector,
} from "../tracking-calibration/runtime-validation"
import { pointDistance } from "../../lib/tracking-math"
import type {
  RemoteCalibration,
  WebcamFixation,
} from "./remote-eye-tracking.types"
import {
  RGB_BASE_MODEL_VERSION,
  WEBCAM_DIRECTION_VERSION,
} from "./rgb-model-version"
import { RGB_FEATURE_COUNT } from "./rgb-features"
import { MAX_WEBCAM_PITCH_GAIN } from "./face-perspective"
import { isIrSphereModel } from "./ir-perspective"
import {
  personalizedFeatureCount,
  personalizedFeatureVersion,
  isBinocularInput,
} from "./personalized-features"

function isPoseSupport(value: Record<string, unknown>): boolean {
  if (
    !Array.isArray(value.poseSamples) ||
    value.poseSamples.length < 1 ||
    value.poseSamples.length > 4096 ||
    !value.poseSamples.every((pose) => isVector(pose, 6)) ||
    !isRecord(value.poseBounds) ||
    !hasOnlyKeys(value.poseBounds, ["min", "max"]) ||
    !isVector(value.poseBounds.min, 6) ||
    !isVector(value.poseBounds.max, 6)
  ) {
    return false
  }
  const minimum = value.poseBounds.min
  const maximum = value.poseBounds.max
  return (
    minimum.every((min, axis) => min <= maximum[axis]!) &&
    value.poseSamples.every((pose) =>
      (pose as number[]).every(
        (value, axis) => value >= minimum[axis]! && value <= maximum[axis]!
      )
    )
  )
}

function isHeadCorrection(
  value: unknown,
  mode: unknown,
  poseKind: unknown
): boolean {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "reference",
      "scale",
      "coefficients",
      "observedAxes",
      "poseSamples",
      "poseBounds",
      "regularization",
      "baselineRms",
      "correctedRms",
      "sampleCount",
      "durationMs",
      "maxCorrection",
      "screenGradient",
    ]) ||
    !isVector(value.reference, 6) ||
    !isVector(value.scale, 6) ||
    !value.scale.every((scale) => scale > 0) ||
    !isMatrix(value.coefficients, 2, 6) ||
    (value.screenGradient !== undefined &&
      (mode !== "webcam" ||
        poseKind !== "face" ||
        !isMatrix(value.screenGradient, 4, 6))) ||
    !Array.isArray(value.observedAxes) ||
    value.observedAxes.length < 1 ||
    value.observedAxes.length > 6 ||
    !value.observedAxes.every(
      (axis) => Number.isInteger(axis) && axis >= 0 && axis < 6
    ) ||
    new Set(value.observedAxes).size !== value.observedAxes.length ||
    !isPoseSupport(value)
  ) {
    return false
  }
  const axes = value.observedAxes
  if (
    ![...value.coefficients, ...(value.screenGradient ?? [])].every((row) =>
      row.every((coefficient, axis) => axes.includes(axis) || coefficient === 0)
    )
  ) {
    return false
  }
  if (
    ![
      value.regularization,
      value.baselineRms,
      value.correctedRms,
      value.sampleCount,
      value.durationMs,
      value.maxCorrection,
    ].every((metric) => isFiniteNumber(metric) && metric >= 0)
  ) {
    return false
  }
  return (
    (value.regularization as number) > 0 &&
    (value.baselineRms as number) >= 0.01 &&
    (value.correctedRms as number) <= (value.baselineRms as number) * 0.75 &&
    Number.isInteger(value.sampleCount) &&
    (value.sampleCount as number) >= 48 &&
    value.sampleCount === (value.poseSamples as number[][]).length &&
    (value.durationMs as number) >= 2000 &&
    (value.maxCorrection as number) > 0 &&
    (value.maxCorrection as number) <= 0.25
  )
}

function isWebcamReadout(value: unknown, version: string): boolean {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      "version",
      "axis",
      "featureMean",
      "featureScale",
      "coefficients",
    ]) &&
    value.version === version &&
    (value.axis === undefined ||
      value.axis === "both" ||
      value.axis === "horizontal" ||
      value.axis === "vertical") &&
    isVector(value.featureMean, 2) &&
    isVector(value.featureScale, 2) &&
    value.featureScale.every((scale) => scale > 0) &&
    isMatrix(value.coefficients, 2, 3)
  )
}

function isWebcamFixation(value: unknown): value is WebcamFixation {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ["target", "cue", "baseline", "radius", "spread"]) &&
    isVector(value.target, 2) &&
    value.target.every((v) => v >= 0 && v <= 1) &&
    isVector(value.cue, 2) &&
    isVector(value.baseline, 2) &&
    isFiniteNumber(value.radius) &&
    isFiniteNumber(value.spread) &&
    value.spread > 0 &&
    value.spread <= value.radius
  )
}

function hasValidWebcamFixations(model: Record<string, unknown>): boolean {
  const anchors = model.webcamFixations
  if (anchors === undefined) {
    return true
  }
  if (
    !isRecord(model.webcamGeometry) ||
    model.webcamGeometry.axis === "vertical" ||
    !isRecord(model.webcamDirection) ||
    model.webcamDirection.axis === "horizontal" ||
    !Array.isArray(anchors) ||
    anchors.length !== 5 ||
    !anchors.every(isWebcamFixation)
  ) {
    return false
  }
  // Engines can round Math.hypot differently at the exact half-distance limit.
  const roundingAllowance = 1 + 4 * Number.EPSILON
  return anchors.every((a, i) =>
    anchors.every(
      (b, j) =>
        i === j ||
        2 * a.radius <=
          Math.min(
            pointDistance(a.target, b.target),
            pointDistance(a.cue, b.cue)
          ) *
            roundingAllowance
    )
  )
}

function isMotionFit(value: unknown): boolean {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "version",
      "baselineMotionRms",
      "motionRms",
      "spatialRms",
      "observedAxes",
      "sampleCount",
      "durationMs",
      "movingReadout",
    ]) ||
    value.version !== "joint-motion-v1" ||
    !Array.isArray(value.observedAxes) ||
    value.observedAxes.length < 1 ||
    value.observedAxes.length > 6 ||
    !value.observedAxes.every(
      (axis) => Number.isInteger(axis) && axis >= 0 && axis < 6
    ) ||
    new Set(value.observedAxes).size !== value.observedAxes.length ||
    ![
      value.baselineMotionRms,
      value.motionRms,
      value.spatialRms,
      value.sampleCount,
      value.durationMs,
    ].every((metric) => isFiniteNumber(metric) && metric >= 0)
  ) {
    return false
  }
  const readout = value.movingReadout
  if (
    readout !== undefined &&
    !(
      isRecord(readout) &&
      hasOnlyKeys(readout, [
        "featureMean",
        "featureScale",
        "coefficients",
        "poseSamples",
        "poseBounds",
      ]) &&
      isVector(readout.featureMean, RGB_FEATURE_COUNT) &&
      isVector(readout.featureScale, RGB_FEATURE_COUNT) &&
      readout.featureScale.every((scale) => scale > 0) &&
      isMatrix(readout.coefficients, 2, RGB_FEATURE_COUNT + 1) &&
      isPoseSupport(readout)
    )
  ) {
    return false
  }
  return (
    (value.baselineMotionRms as number) - (value.motionRms as number) >=
      0.003 &&
    (value.motionRms as number) <=
      (value.baselineMotionRms as number) * (readout ? 0.88 : 0.75) &&
    (value.motionRms as number) <= 0.24 &&
    (value.spatialRms as number) <= 0.24 &&
    Number.isInteger(value.sampleCount) &&
    (value.sampleCount as number) >= 48 &&
    (value.sampleCount as number) <= 4096 &&
    (value.durationMs as number) >= 2000
  )
}

export function isRemoteCalibration(
  value: unknown
): value is RemoteCalibration {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "mode",
      "inputKind",
      "representationVersion",
      "spatialBasis",
      "headCorrection",
      "motionFit",
      "webcamGeometry",
      "webcamPitch",
      "webcamDrift",
      "webcamTurnGain",
      "webcamSingleEye",
      "webcamFixations",
      "webcamDirection",
      "sphereModel",
      "baseModelVersion",
      "featureVersion",
      "featureMean",
      "featureScale",
      "coefficients",
      "regularization",
      "crossValidationError",
      "poseKind",
      "poseSamples",
      "poseBounds",
      "targetCount",
      "sampleCount",
    ])
  ) {
    return false
  }
  if (
    !Array.isArray(value.featureMean) ||
    value.featureMean.length < 1 ||
    value.featureMean.length > 64
  ) {
    return false
  }
  const dimension = value.featureMean.length
  const drift = value.webcamDrift
  const gain = value.webcamTurnGain
  if (
    gain !== undefined &&
    (drift !== undefined ||
      value.mode !== "webcam" ||
      value.inputKind !== "base-point" ||
      value.targetCount !== 5 ||
      !isFiniteNumber(gain) ||
      Math.abs(gain) > 1)
  ) {
    return false
  }
  if (
    drift !== undefined &&
    (!isRgbMode(value.mode) ||
      value.inputKind !== "base-point" ||
      value.targetCount !== 5 ||
      !isRecord(drift) ||
      !hasOnlyKeys(drift, ["axis", "reference", "travel", "correction"]) ||
      typeof drift.axis !== "string" ||
      !["yaw", "pitch", "roll", "scale", "x", "y"].includes(drift.axis) ||
      !isFiniteNumber(drift.reference) ||
      !isFiniteNumber(drift.travel) ||
      Math.abs(drift.travel) < 0.02 ||
      !isVector(drift.correction, 2) ||
      Math.hypot(...drift.correction) > 0.15)
  ) {
    return false
  }
  let coefficientCount = dimension + 1
  if (
    value.inputKind === "appearance" ||
    value.inputKind === "appearance-refined" ||
    value.inputKind === "binocular" ||
    value.inputKind === "binocular-camera" ||
    value.inputKind === "binocular-perspective"
  ) {
    if (
      value.poseKind !== "face" ||
      value.representationVersion !==
        personalizedFeatureVersion(value.inputKind) ||
      dimension !== personalizedFeatureCount(value.inputKind) ||
      value.spatialBasis !== undefined
    ) {
      return false
    }
    if (!isBinocularInput(value.inputKind)) {
      if (
        value.mode === "ir" ||
        value.baseModelVersion !== RGB_BASE_MODEL_VERSION
      ) {
        return false
      }
    } else if (value.mode !== "ir" || value.baseModelVersion !== undefined) {
      return false
    }
  } else if (value.inputKind !== undefined) {
    if (
      value.inputKind !== "base-point" ||
      value.baseModelVersion !== RGB_BASE_MODEL_VERSION ||
      value.mode === "ir" ||
      value.poseKind !== "face" ||
      dimension !== 2 ||
      (value.spatialBasis !== undefined &&
        value.spatialBasis !== "affine" &&
        value.spatialBasis !== "quadratic")
    ) {
      return false
    }
    coefficientCount = value.spatialBasis === "quadratic" ? 6 : 3
  } else {
    if (value.spatialBasis !== undefined) {
      return false
    }
    if (
      value.baseModelVersion !== undefined &&
      (value.baseModelVersion !== RGB_BASE_MODEL_VERSION ||
        value.mode === "ir" ||
        value.poseKind !== "face" ||
        dimension !== RGB_FEATURE_COUNT)
    ) {
      return false
    }
  }
  if (
    value.inputKind !== "appearance" &&
    value.inputKind !== "appearance-refined" &&
    value.inputKind !== "binocular" &&
    value.inputKind !== "binocular-camera" &&
    value.inputKind !== "binocular-perspective" &&
    value.representationVersion !== undefined
  ) {
    return false
  }
  if (
    (value.sphereModel !== undefined &&
      (!isIrSphereModel(value.sphereModel) ||
        value.mode !== "ir" ||
        value.poseKind !== "face" ||
        value.inputKind !== "binocular-perspective" ||
        value.motionFit === undefined ||
        value.headCorrection !== undefined ||
        value.baseModelVersion !== undefined)) ||
    !hasValidWebcamFixations(value) ||
    (value.webcamPitch !== undefined &&
      (value.webcamGeometry === undefined ||
        !isVector(value.webcamPitch, 2) ||
        value.webcamPitch[1]! <= 0 ||
        value.webcamPitch[1]! > MAX_WEBCAM_PITCH_GAIN)) ||
    ((value.webcamGeometry !== undefined ||
      value.webcamSingleEye !== undefined ||
      value.webcamDirection !== undefined) &&
      (!isRgbMode(value.mode) ||
        value.inputKind !== "base-point" ||
        value.targetCount !== 5 ||
        value.motionFit !== undefined ||
        value.headCorrection !== undefined ||
        (value.webcamSingleEye !== undefined &&
          (!isRecord(value.webcamSingleEye) ||
            !hasOnlyKeys(value.webcamSingleEye, ["leftEye", "rightEye"]) ||
            Object.keys(value.webcamSingleEye).length === 0 ||
            Object.values(value.webcamSingleEye).some(
              (map) =>
                !isWebcamReadout(map, "webcam-geometry-v1") ||
                (isRecord(map) &&
                  (map.axis === "horizontal" || map.axis === "vertical"))
            ))) ||
        (value.webcamGeometry !== undefined &&
          !isWebcamReadout(value.webcamGeometry, "webcam-geometry-v1")) ||
        (value.webcamDirection !== undefined &&
          !isWebcamReadout(
            value.webcamDirection,
            WEBCAM_DIRECTION_VERSION
          )))) ||
    !isVector(value.featureMean, dimension) ||
    !isVector(value.featureScale, dimension) ||
    !value.featureScale.every((scale) => scale > 0) ||
    !isMatrix(value.coefficients, 2, coefficientCount) ||
    (value.headCorrection !== undefined &&
      !isHeadCorrection(value.headCorrection, value.mode, value.poseKind)) ||
    (value.motionFit !== undefined &&
      (!isMotionFit(value.motionFit) ||
        (value.headCorrection !== undefined &&
          !(
            value.mode === "webcam" &&
            isRecord(value.headCorrection) &&
            value.headCorrection.screenGradient !== undefined
          )) ||
        (isRecord(value.motionFit) &&
        value.motionFit.movingReadout !== undefined
          ? value.mode !== "webcam" ||
            value.poseKind !== "face" ||
            value.baseModelVersion !== RGB_BASE_MODEL_VERSION ||
            value.headCorrection !== undefined
          : value.inputKind === "base-point")))
  ) {
    return false
  }
  if (
    value.featureVersion !== undefined &&
    (typeof value.featureVersion !== "string" ||
      !/^[a-zA-Z0-9-]{1,80}$/.test(value.featureVersion))
  ) {
    return false
  }
  if (
    !["mobile", "webcam", "ir"].includes(String(value.mode)) ||
    !["face", "eye-reference"].includes(String(value.poseKind)) ||
    !isPoseSupport(value)
  ) {
    return false
  }
  return [
    value.regularization,
    value.crossValidationError,
    value.targetCount,
    value.sampleCount,
  ].every((metric) => isFiniteNumber(metric) && metric >= 0)
}
