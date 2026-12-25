import type { ValidationViewport } from "./validation-metrics.types"
import { MAX_AREA_SHIFT, SCREEN_AREAS } from "./session-alignment"
import { isScreenCalibration } from "../eye-tracking/calibration-profile-adapter"
import {
  isRgbMode,
  PHONE_CAMERA_POSITIONS,
  WEBCAM_POSITIONS,
  WEBCAM_TILTS,
} from "../remote-eye-tracking/remote-eye-tracking.types"
import { isRemoteCalibration } from "../remote-eye-tracking/calibration-profile-adapter"
import {
  hasOnlyKeys,
  isFiniteNumber,
  isMatrix,
  isRecord,
  isVector,
} from "./runtime-validation"
import type {
  CalibrationContext,
  CalibrationCompatibility,
  CalibrationProfile,
  CalibrationProfileLibrary,
  ProfileReadStorage,
  ProfileWriteStorage,
} from "./calibration-profiles.types"
const STORAGE_KEY = "gazecore.calibration-profiles.v1"
const MAX_BYTES = 2_000_000
const MAX_PROFILES = 20
function emptyLibrary(): CalibrationProfileLibrary {
  return { version: 1, selectedId: null, profiles: [] }
}
function isContext(value: unknown): value is CalibrationContext {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, [
      "version",
      "tracker",
      "featureVersion",
      "cameraIdentity",
      "width",
      "height",
      "inputTransform",
      "outputSpace",
      "screenAspect",
      "setupKey",
      "geometryId",
    ]) &&
    value.version === 1 &&
    ["screen", "mobile", "webcam", "ir"].includes(String(value.tracker)) &&
    typeof value.featureVersion === "string" &&
    /^[a-zA-Z0-9-]{1,80}$/.test(value.featureVersion) &&
    typeof value.cameraIdentity === "string" &&
    /^[a-f0-9]{64}$/.test(value.cameraIdentity) &&
    [value.width, value.height].every(
      (size) =>
        isFiniteNumber(size) &&
        Number.isInteger(size) &&
        size > 0 &&
        size <= 16384
    ) &&
    typeof value.inputTransform === "string" &&
    value.inputTransform.length <= 80 &&
    value.outputSpace === "screen" &&
    isFiniteNumber(value.screenAspect) &&
    value.screenAspect > 0 &&
    typeof value.setupKey === "string" &&
    value.setupKey.length <= 1024 &&
    (value.geometryId === null ||
      (typeof value.geometryId === "string" && value.geometryId.length <= 80))
  )
}
function isSavedValidation(value: unknown) {
  if (
    !isRecord(value) ||
    !isRecord(value.viewport) ||
    !isRecord(value.result)
  ) {
    return false
  }
  const { width, height } = value.viewport
  const result = value.result
  const minimum = value.minimumSamples
  const validMetrics = (row: Record<string, unknown>) =>
    [
      row.meanPixels,
      row.rmsPixels,
      row.p95Pixels,
      row.jitterPixels,
      row.sampleCount,
    ].every((n) => isFiniteNumber(n) && n >= 0) &&
    isFiniteNumber(row.validFraction) &&
    row.validFraction >= 0.9 &&
    row.validFraction <= 1
  return (
    isFiniteNumber(width) &&
    width > 0 &&
    isFiniteNumber(height) &&
    height > 0 &&
    (minimum === 4 || minimum === 18) &&
    validMetrics(result) &&
    (result.displayed == null ||
      (isRecord(result.displayed) &&
        (result.displayed.jitterPixels == null ||
          isFiniteNumber(result.displayed.jitterPixels)))) &&
    Array.isArray(result.targets) &&
    result.targets.length > 0 &&
    result.targets.length <= 100 &&
    result.targets.length === result.targetCount &&
    result.targetCount === result.attemptedTargetCount &&
    result.targets.every(
      (dot: unknown) =>
        isRecord(dot) &&
        validMetrics(dot) &&
        isFiniteNumber(dot.sampleCount) &&
        dot.sampleCount >= minimum &&
        (typeof dot.targetId === "string" || isFiniteNumber(dot.targetId)) &&
        isVector(dot.target, 2) &&
        (dot.biasPixels === null || isVector(dot.biasPixels, 2))
    )
  )
}
function isProfile(value: unknown): value is CalibrationProfile {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "id",
      "name",
      "updatedAt",
      "context",
      "offset",
      "alignment",
      "payload",
    ])
  ) {
    return false
  }
  if (
    typeof value.id !== "string" ||
    value.id.length < 1 ||
    value.id.length > 80 ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 60 ||
    typeof value.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(value.updatedAt)) ||
    !isContext(value.context) ||
    !isVector(value.offset, 2) ||
    !value.offset.every((offset) => Math.abs(offset) <= 1)
  ) {
    return false
  }
  if (value.alignment !== undefined && value.alignment !== null) {
    const alignment = value.alignment
    if (
      !isRecord(alignment) ||
      !hasOnlyKeys(alignment, [
        "method",
        "offset",
        "coefficients",
        "areas",
        "targetCount",
        "verified",
      ]) ||
      alignment.verified !== false ||
      !isFiniteNumber(alignment.targetCount) ||
      alignment.targetCount < 1 ||
      alignment.targetCount > 100
    ) {
      return false
    }
    if (
      alignment.areas !== undefined &&
      (!isRgbMode(value.context.tracker) ||
        !isRecord(alignment.areas) ||
        !hasOnlyKeys(alignment.areas, Object.keys(SCREEN_AREAS)) ||
        !Object.values(alignment.areas).every(
          (shifts) =>
            isMatrix(shifts, 3, 2) &&
            shifts.every((delta) => Math.hypot(...delta) <= MAX_AREA_SHIFT)
        ))
    ) {
      return false
    }
    if (alignment.method === "translation") {
      if (
        !isVector(alignment.offset, 2) ||
        alignment.offset.some((value) => Math.abs(value) > 1)
      ) {
        return false
      }
    } else if (
      alignment.method !== "affine" ||
      !isMatrix(alignment.coefficients, 2, 3)
    ) {
      return false
    }
  }
  const payload = value.payload
  if (!isRecord(payload)) {
    return false
  }
  if (payload.kind === "screen") {
    return (
      hasOnlyKeys(payload, ["kind", "model"]) &&
      value.context.tracker === "screen" &&
      isScreenCalibration(payload.model)
    )
  }
  return (
    payload.kind === "remote" &&
    hasOnlyKeys(payload, ["kind", "model", "validation"]) &&
    (payload.validation === undefined ||
      isSavedValidation(payload.validation)) &&
    isRemoteCalibration(payload.model) &&
    value.context.tracker === payload.model.mode &&
    value.context.featureVersion ===
      (payload.model.featureVersion ??
        `legacy-${payload.model.featureMean.length}`)
  )
}
export function readCalibrationProfiles(
  storage?: ProfileReadStorage
): CalibrationProfileLibrary {
  try {
    const store = storage ?? window.localStorage
    const raw = store.getItem(STORAGE_KEY)
    if (!raw || raw.length > MAX_BYTES) {
      return emptyLibrary()
    }
    const value: unknown = JSON.parse(raw)
    if (
      !isRecord(value) ||
      value.version !== 1 ||
      !Array.isArray(value.profiles) ||
      value.profiles.length > MAX_PROFILES
    ) {
      return emptyLibrary()
    }
    const profiles = value.profiles.filter(isProfile)
    const ids = new Set<string>()
    if (
      profiles.some((profile) => {
        if (ids.has(profile.id)) {
          return true
        }
        ids.add(profile.id)
        return false
      })
    ) {
      return emptyLibrary()
    }
    let selectedId: string | null = null
    if (typeof value.selectedId === "string" && ids.has(value.selectedId)) {
      selectedId = value.selectedId
    }
    return {
      version: 1,
      profiles,
      selectedId,
      ...(isProfile(value.recent) &&
        value.recent.context.tracker === "webcam" && { recent: value.recent }),
    }
  } catch {
    return emptyLibrary()
  }
}
// The unnamed webcam calibration never takes a slot in the named library.
export function rememberCalibration(
  profile: CalibrationProfile,
  storage?: ProfileWriteStorage
) {
  if (
    !isProfile(profile) ||
    profile.payload.kind !== "remote" ||
    !profile.payload.validation ||
    profile.context.tracker !== "webcam"
  ) {
    throw new Error("Cannot remember an incomplete webcam profile.")
  }
  const store = storage ?? window.localStorage
  writeLibrary({ ...readCalibrationProfiles(store), recent: profile }, store)
}

export function saveCalibrationProfile(
  profile: CalibrationProfile,
  storage?: ProfileWriteStorage
): void {
  if (!isProfile(profile)) {
    throw new Error("This calibration profile is invalid or incompatible.")
  }
  const store = storage ?? window.localStorage
  const library = readCalibrationProfiles(store)
  const name = profile.name.trim()
  if (
    library.profiles.some(
      (item) =>
        item.id !== profile.id &&
        item.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    )
  ) {
    throw new Error("That name already exists. Choose another name.")
  }
  const profiles = library.profiles.filter((item) => item.id !== profile.id)
  if (profiles.length >= MAX_PROFILES) {
    throw new Error("Profile storage is full. Replace or delete a profile.")
  }
  profiles.push({ ...profile, name })
  if (profile.context.tracker === "webcam") {
    delete library.recent
  }
  writeLibrary({ ...library, selectedId: profile.id, profiles }, store)
}
function writeLibrary(
  library: CalibrationProfileLibrary,
  storage: ProfileWriteStorage
): void {
  const raw = JSON.stringify(library)
  if (raw.length > MAX_BYTES) {
    throw new Error("Profile storage is full.")
  }
  try {
    storage.setItem(STORAGE_KEY, raw)
  } catch {
    throw new Error(
      "Could not save profiles. Check browser storage space and permissions."
    )
  }
}
export function selectCalibrationProfile(
  id: string,
  storage?: ProfileWriteStorage
): CalibrationProfileLibrary {
  const store = storage ?? window.localStorage
  const library = readCalibrationProfiles(store)
  const chosen = library.profiles.find((profile) => profile.id === id)
  if (!chosen) {
    throw new Error("This profile is no longer available.")
  }
  if (chosen.context.tracker === "webcam") {
    delete library.recent
  }
  const selected = { ...library, selectedId: id }
  writeLibrary(selected, store)
  return selected
}
export function deleteCalibrationProfile(
  id: string,
  storage?: ProfileWriteStorage
): void {
  deleteCalibrationProfiles([id], storage)
}
export function deleteCalibrationProfiles(
  ids: string[],
  storage?: ProfileWriteStorage
) {
  if (!ids.length) {
    return
  }
  const library = readCalibrationProfiles(storage)
  const profiles = library.profiles.filter(
    (profile) => !ids.includes(profile.id)
  )
  if (profiles.length === library.profiles.length) {
    throw new Error("The selected profiles are no longer available.")
  }
  const selectedId =
    library.selectedId && ids.includes(library.selectedId)
      ? null
      : library.selectedId
  writeLibrary(
    { ...library, profiles, selectedId },
    storage ?? window.localStorage
  )
}
// Browser layout rounding can move the viewport edge by one CSS pixel.
export function viewportMatches(
  saved: ValidationViewport,
  current: ValidationViewport,
  tolerance: number
) {
  return (
    Math.abs(saved.width - current.width) <= tolerance &&
    Math.abs(saved.height - current.height) <= tolerance
  )
}

export function viewportMismatchReason(
  saved: ValidationViewport,
  current: ValidationViewport
) {
  return `The browser tracking area was ${saved.width} × ${saved.height} when calibrated and is now ${current.width} × ${current.height} CSS pixels. Restore the previous window size or calibrate at this size.`
}

export const RGB_VIEWPORT_TOLERANCE_PX = 1

function readRgbSetup(key: string) {
  try {
    const setup: unknown = JSON.parse(key)
    // Older RGB profiles included two options used only by the IR processor.
    if (
      !isRecord(setup) ||
      !hasOnlyKeys(setup, [
        "roi",
        "irRollCompensation",
        "viewport",
        "phoneRotation",
        "webcamPlacement",
      ]) ||
      !isVector(setup.viewport, 2) ||
      !setup.viewport.every((n) => Number.isInteger(n) && n > 0)
    ) {
      return null
    }
    const rotation = setup.phoneRotation
    if (
      rotation !== undefined &&
      !(typeof rotation === "number" && [0, 90, 180, 270].includes(rotation))
    ) {
      return null
    }
    const placement = setup.webcamPlacement
    if (
      placement !== undefined &&
      (!isRecord(placement) ||
        !hasOnlyKeys(placement, ["position", "tilt"]) ||
        typeof placement.position !== "string" ||
        !Object.hasOwn(PHONE_CAMERA_POSITIONS, placement.position) ||
        typeof placement.tilt !== "string" ||
        !Object.hasOwn(WEBCAM_TILTS, placement.tilt))
    ) {
      return null
    }
    return {
      width: setup.viewport[0]!,
      height: setup.viewport[1]!,
      rotation,
      position: (placement?.position ??
        "unspecified") as keyof typeof PHONE_CAMERA_POSITIONS,
      tilt: (placement?.tilt ?? "unspecified") as keyof typeof WEBCAM_TILTS,
    }
  } catch {
    return null
  }
}

export function profileSetupDescription(context: CalibrationContext) {
  if (context.tracker !== "webcam" && context.tracker !== "mobile") {
    return
  }
  const setup = readRgbSetup(context.setupKey)
  if (!setup) {
    return
  }
  const position =
    context.tracker === "webcam" &&
    Object.hasOwn(WEBCAM_POSITIONS, setup.position)
      ? WEBCAM_POSITIONS[setup.position as keyof typeof WEBCAM_POSITIONS]
      : PHONE_CAMERA_POSITIONS[setup.position]
  return [
    context.width + " × " + context.height,
    position,
    WEBCAM_TILTS[setup.tilt],
  ].join(" · ")
}

function setupMismatchReason(
  saved: CalibrationContext,
  current: CalibrationContext
) {
  if (saved.setupKey === current.setupKey) {
    return null
  }
  if (isRgbMode(saved.tracker)) {
    const savedSetup = readRgbSetup(saved.setupKey)
    const currentSetup = readRgbSetup(current.setupKey)
    if (savedSetup && currentSetup) {
      if (savedSetup.rotation !== currentSetup.rotation) {
        if (savedSetup.rotation === undefined) {
          return "This profile has no saved phone rotation. Calibrate once in this orientation."
        }
        if (currentSetup.rotation === undefined) {
          return "The browser is not reporting the phone rotation needed by this profile."
        }
        return `Phone rotation was ${savedSetup.rotation}° when calibrated and is now ${currentSetup.rotation}°. Return to the saved orientation or use its matching profile.`
      }
      if (savedSetup.position !== currentSetup.position) {
        const positions =
          saved.tracker === "mobile"
            ? PHONE_CAMERA_POSITIONS
            : { ...PHONE_CAMERA_POSITIONS, ...WEBCAM_POSITIONS }
        return `The saved camera position is “${positions[savedSetup.position]}”. The current selection is “${positions[currentSetup.position]}”. Check the position setting.`
      }
      if (savedSetup.tilt !== currentSetup.tilt) {
        return `The saved camera tilt is “${WEBCAM_TILTS[savedSetup.tilt]}”. The current selection is “${WEBCAM_TILTS[currentSetup.tilt]}”. Check the tilt setting.`
      }
      return viewportMatches(
        savedSetup,
        currentSetup,
        RGB_VIEWPORT_TOLERANCE_PX
      )
        ? null
        : viewportMismatchReason(savedSetup, currentSetup)
    }
  }
  return "The saved eye setup differs from the current settings. Restore the saved setup or recalibrate."
}

export function checkCalibrationCompatibility(
  saved: CalibrationContext,
  current: CalibrationContext
): CalibrationCompatibility {
  if (!isContext(saved) || !isContext(current)) {
    return {
      compatible: false,
      reason: "Connect the matching camera and complete eye setup first.",
    }
  }
  if (saved.tracker !== current.tracker) {
    return {
      compatible: false,
      reason: "Choose the tracking mode used for this profile.",
    }
  }
  if (saved.cameraIdentity !== current.cameraIdentity) {
    return {
      compatible: false,
      reason:
        "The browser’s camera ID changed since this profile was saved. Check the selected camera.",
    }
  }
  if (saved.width !== current.width || saved.height !== current.height) {
    return {
      compatible: false,
      reason: `This camera was calibrated at ${saved.width} × ${saved.height} and is now streaming at ${current.width} × ${current.height}. Select the saved camera resolution or recalibrate.`,
    }
  }
  if (saved.featureVersion !== current.featureVersion) {
    return {
      compatible: false,
      reason:
        "This profile uses a different tracking model. Calibrate with the current model.",
    }
  }
  if (saved.inputTransform !== current.inputTransform) {
    return {
      compatible: false,
      reason:
        "The camera image rotation or flip settings differ from the saved profile.",
    }
  }
  if (saved.geometryId !== current.geometryId) {
    return {
      compatible: false,
      reason: "The saved camera geometry differs from the current geometry.",
    }
  }
  const setupIssue = setupMismatchReason(saved, current)
  if (setupIssue) {
    return { compatible: false, reason: setupIssue }
  }
  if (Math.abs(saved.screenAspect / current.screenAspect - 1) > 0.01) {
    return {
      compatible: false,
      reason: "Screen geometry changed. Recalibrate for this screen.",
    }
  }
  return {
    compatible: true,
    reason: "Loaded · saved calibration",
  }
}
