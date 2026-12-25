import type { SessionAlignment } from "./session-alignment.types"
import type { Calibration } from "../eye-tracking/calibration.types"
import type { Point } from "../eye-tracking/eye-tracking.types"
import type {
  RemoteCalibration,
  ValidationResult,
  RemoteMode,
} from "../remote-eye-tracking/remote-eye-tracking.types"
export type CalibrationContext = {
  version: 1
  tracker: "screen" | RemoteMode
  featureVersion: string
  cameraIdentity: string
  width: number
  height: number
  inputTransform: string
  outputSpace: "screen"
  screenAspect: number
  setupKey: string
  geometryId: string | null
}
export type SavedValidation = {
  result: ValidationResult
  viewport: { width: number; height: number }
  minimumSamples: number
}
export type CalibrationPayload =
  | { kind: "screen"; model: Calibration }
  | { kind: "remote"; model: RemoteCalibration; validation?: SavedValidation }
export type CalibrationProfile = {
  id: string
  name: string
  updatedAt: string
  context: CalibrationContext
  offset: Point
  alignment?: SessionAlignment | null
  payload: CalibrationPayload
}
export type CalibrationProfileLibrary = {
  version: 1
  selectedId: string | null
  recent?: CalibrationProfile
  profiles: CalibrationProfile[]
}
export type CalibrationCompatibility = { compatible: boolean; reason: string }
export type ProfileReadStorage = Pick<Storage, "getItem">
export type ProfileWriteStorage = Pick<Storage, "getItem" | "setItem">
