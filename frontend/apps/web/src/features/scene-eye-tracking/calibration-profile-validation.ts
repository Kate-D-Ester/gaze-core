import type { Point } from "../eye-tracking/eye-tracking.types"
import { isBinocularMapping } from "../eye-tracking/calibration-profile-adapter"
import { transformRay } from "../eye-tracking/geometry"
import { parseSavedPreferences } from "../eye-tracking/tracker-preferences"
import type { RigidTransform3D } from "../eye-tracking/geometry.types"
import type {
  SceneCalibrationProfile,
  SceneProfileRig,
  SceneProfileSetup,
} from "./calibration-profiles.types"
import type { SceneCalibration } from "./scene.types"
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
function isNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= 1e12
  )
}
function isPoint(value: unknown): value is Point {
  return Array.isArray(value) && value.length === 2 && value.every(isNumber)
}
function isErrorMetric(value: unknown) {
  return value === null || (isNumber(value) && value >= 0)
}
function isTransform(value: unknown) {
  return (
    isRecord(value) &&
    isNumber(value.rotation) &&
    value.rotation >= 0 &&
    value.rotation < 360 &&
    typeof value.mirrorX === "boolean" &&
    typeof value.mirrorY === "boolean"
  )
}
function isOrientation(value: unknown) {
  return (
    isRecord(value) &&
    isTransform(value.eye) &&
    isTransform(value.scene) &&
    (value.secondEye === undefined || isTransform(value.secondEye))
  )
}
function isSavedCamera(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    typeof value.sourceKey === "string" &&
    /^[a-f0-9]{64}$/.test(value.sourceKey) &&
    isTransform(value.transform) &&
    isRecord(value.captureSize) &&
    [value.captureSize.width, value.captureSize.height].every(
      (n) => isNumber(n) && Number.isInteger(n) && n > 0 && n <= 16384
    )
  )
}
function isSavedEye(
  value: unknown,
  format: SceneProfileSetup["trackerFormat"]
) {
  if (!isSavedCamera(value)) {
    return false
  }
  const prefs = parseSavedPreferences(format, value)
  const model = value.model
  return (
    !!prefs &&
    isRecord(model) &&
    model.ready === true &&
    isPoint(model.center) &&
    model.center[0] >= 0 &&
    model.center[1] >= 0 &&
    model.center[0] <= prefs.frameDimensions.width &&
    model.center[1] <= prefs.frameDimensions.height &&
    isNumber(model.radius) &&
    model.radius > 0 &&
    model.radius <=
      Math.max(prefs.frameDimensions.width, prefs.frameDimensions.height) &&
    isNumber(model.residual) &&
    model.residual >= 0 &&
    isNumber(model.samples) &&
    Number.isInteger(model.samples) &&
    model.samples >= 0 &&
    isNumber(model.coverage) &&
    model.coverage >= 0 &&
    model.coverage <= 1
  )
}
export function isWearerCameraSetup(value: unknown): value is SceneProfileRig {
  if (
    !isRecord(value) ||
    !isSavedCamera(value.scene) ||
    !isSavedCamera(value.eye) ||
    !isSavedCamera(value.secondEye)
  ) {
    return false
  }
  const cameras = new Set([
    value.scene.sourceKey,
    value.eye.sourceKey,
    value.secondEye.sourceKey,
  ])
  return (
    cameras.size === 3 &&
    isSavedEye(value.eye, "spatial") &&
    isSavedEye(value.secondEye, "spatial")
  )
}
function isSetup(value: unknown): value is SceneProfileSetup {
  return (
    isRecord(value) &&
    (value.trackerFormat === "classic" || value.trackerFormat === "spatial") &&
    (value.binocular === undefined || typeof value.binocular === "boolean") &&
    (!value.binocular || typeof value.fingerprint === "string") &&
    isOrientation(value.orientation) &&
    (value.rig === undefined ||
      (isRecord(value.rig) &&
        typeof value.fingerprint === "string" &&
        (value.rig.horizontalFov === undefined ||
          (isNumber(value.rig.horizontalFov) &&
            value.rig.horizontalFov > 5 &&
            value.rig.horizontalFov < 150)) &&
        isSavedCamera(value.rig.scene) &&
        isSavedEye(value.rig.eye, value.trackerFormat) &&
        (value.binocular
          ? isSavedEye(value.rig.secondEye, value.trackerFormat)
          : value.rig.secondEye === undefined))) &&
    (value.fingerprint === undefined ||
      (typeof value.fingerprint === "string" &&
        value.fingerprint.length > 0 &&
        value.fingerprint.length <= 20000))
  )
}
function isHold(value: unknown, binocular: boolean) {
  if (
    !isRecord(value) ||
    !Number.isInteger(value.region) ||
    !isPoint(value.feature) ||
    (binocular && !isPoint(value.secondEye)) ||
    !isPoint(value.target)
  ) {
    return false
  }
  if (!Array.isArray(value.pairs) || value.pairs.length !== 1) {
    return false
  }
  const pair: unknown = value.pairs[0]
  if (
    !isRecord(pair) ||
    !isPoint(pair.feature) ||
    !isPoint(pair.target) ||
    (binocular && !isPoint(pair.secondEye))
  ) {
    return false
  }
  return (
    [pair.eyeId, pair.sceneId, pair.eyeTimestamp, pair.sceneTimestamp].every(
      isNumber
    ) &&
    isNumber(pair.width) &&
    pair.width > 0 &&
    pair.width <= 16384 &&
    isNumber(pair.height) &&
    pair.height > 0 &&
    pair.height <= 16384 &&
    typeof pair.handedness === "string"
  )
}
function isCalibration(value: unknown): value is SceneCalibration {
  if (
    !isRecord(value) ||
    !["affine", "quadratic", "projective"].includes(String(value.model))
  ) {
    return false
  }
  const coefficientCount = value.model === "quadratic" ? 6 : 3
  const binocular = value.binocular !== undefined
  const reanchored =
    isRecord(value.onePoint) && value.onePoint.basis === "previous"
  const onePointProjection =
    isRecord(value.onePoint) && value.onePoint.basis === "projection"
  if (value.geometry !== undefined) {
    if (
      !binocular ||
      !isRecord(value.geometry) ||
      !isNumber(value.geometry.horizontalFov) ||
      value.geometry.horizontalFov <= 5 ||
      value.geometry.horizontalFov >= 150 ||
      onePointProjection
    ) {
      return false
    }
    if (
      value.geometry.assumedEyeSpacingMm !== undefined &&
      (!isNumber(value.geometry.assumedEyeSpacingMm) ||
        value.geometry.assumedEyeSpacingMm < 20 ||
        value.geometry.assumedEyeSpacingMm > 100)
    ) {
      return false
    }
    if (
      value.geometry.referenceDistance !== undefined &&
      (!isNumber(value.geometry.referenceDistance) ||
        value.geometry.referenceDistance <= 1e-6)
    ) {
      return false
    }
    const validPose = (pose: unknown) => {
      if (
        !isRecord(pose) ||
        !Array.isArray(pose.rotation) ||
        pose.rotation.length !== 9 ||
        !pose.rotation.every(isNumber) ||
        !Array.isArray(pose.translation) ||
        pose.translation.length !== 3 ||
        !pose.translation.every(isNumber)
      ) {
        return false
      }
      return !!transformRay(
        { origin: [0, 0, 0], direction: [0, 0, 1] },
        pose as RigidTransform3D
      )
    }
    const reflections = value.geometry.reflections
    if (
      reflections !== undefined &&
      (!isRecord(reflections) ||
        ![reflections.first, reflections.second, reflections.scene].every(
          (flag) => typeof flag === "boolean"
        ))
    ) {
      return false
    }
    if (!validPose(value.geometry.first) || !validPose(value.geometry.second)) {
      return false
    }
  }
  if (binocular && !isBinocularMapping(value.binocular)) {
    return false
  }
  if (
    !Array.isArray(value.coefficients) ||
    value.coefficients.length !== 2 ||
    !value.coefficients.every(
      (row) =>
        Array.isArray(row) &&
        row.length === coefficientCount &&
        row.every(isNumber)
    )
  ) {
    return false
  }
  if (
    !isPoint(value.mean) ||
    !isPoint(value.scale) ||
    value.scale.some((scale) => scale <= 0)
  ) {
    return false
  }
  if (value.model === "projective" && !isPoint(value.denominator)) {
    return false
  }
  if (
    !isRecord(value.bounds) ||
    !isPoint(value.bounds.min) ||
    !isPoint(value.bounds.max)
  ) {
    return false
  }
  if (
    !isErrorMetric(value.crossValidationRms) ||
    !isErrorMetric(value.maxValidationError)
  ) {
    return false
  }
  if (value.trainingRms !== undefined && !isErrorMetric(value.trainingRms)) {
    return false
  }
  if (
    value.maxTrainingError !== undefined &&
    !isErrorMetric(value.maxTrainingError)
  ) {
    return false
  }
  if (
    !Array.isArray(value.holds) ||
    value.holds.length < 1 ||
    (binocular
      ? (reanchored || onePointProjection
          ? value.holds.length !== 1
          : ![5, 9, 18].includes(value.holds.length)) ||
        (value.holds.length === 5 && value.geometry !== undefined)
      : value.holds.length > 9) ||
    !value.holds.every((hold) => isHold(hold, binocular))
  ) {
    return false
  }
  if (value.onePoint !== undefined) {
    if (
      !isRecord(value.onePoint) ||
      !["previous", "projection"].includes(String(value.onePoint.basis)) ||
      !isPoint(value.onePoint.gain)
    ) {
      return false
    }
    if (
      value.onePoint.gain.some(
        (gain) => Math.abs(gain) < 0.01 || Math.abs(gain) > 4
      )
    ) {
      return false
    }
    if (
      value.onePoint.orientation !== undefined &&
      !isOrientation(value.onePoint.orientation)
    ) {
      return false
    }
  }
  return true
}
export function isSceneCalibrationProfile(
  value: unknown
): value is SceneCalibrationProfile {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    value.id.length <= 80 &&
    typeof value.name === "string" &&
    value.name.trim().length > 0 &&
    value.name.length <= 60 &&
    typeof value.updatedAt === "string" &&
    Number.isFinite(Date.parse(value.updatedAt)) &&
    ["hand", "marker", "one-point"].includes(String(value.method)) &&
    (value.unverified === undefined || typeof value.unverified === "boolean") &&
    isCalibration(value.calibration) &&
    isSetup(value.setup) &&
    !!value.calibration.binocular === !!value.setup.binocular &&
    isPoint(value.offset) &&
    value.offset.every((coordinate) => Math.abs(coordinate) <= 1) &&
    isNumber(value.delayMs) &&
    Math.abs(value.delayMs) <= 500
  )
}
