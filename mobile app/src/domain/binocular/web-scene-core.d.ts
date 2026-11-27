export type Vector3 = [number, number, number]
export type Point = [number, number]
export const FIVE_POINT_CALIBRATION_TARGETS: readonly Point[]
export type EyeRay = { origin: Vector3; direction: Vector3 }
export type TrackingFrame = {
  id: number; timestamp: number
  gaze: EyeRay | null
  detection: { ellipse: { confidence: number } | null; tracking: string }
}
export type BinocularReading = {
  id: number; timestamp: number; feature: Point; secondEye: Point
  rays?: { first: EyeRay; second: EyeRay }; confidence: number
}
export class BinocularFrameSynchronizer {
  read(first: TrackingFrame | null, second: TrackingFrame | null, now: number): BinocularReading | null
}
export type SceneFrame = { id: number; timestamp: number; width: number; height: number; generation: number }
export type SceneCollection = { complete: boolean; progress: number; hint: string; armed: boolean; canLock: boolean; status: string; samples: number; target: Point | null; holds: { region: number }[] }
export type SceneMeasurement = { timestamp: number; eyeId: number | null; sceneId: number | null; eyeTimestamp?: number | null; sceneTimestamp?: number | null; confidence: number; position: Point | null; pixels: Point | null; valid: boolean; estimated?: boolean; preview?: boolean; reason: string; extrapolated: boolean; geometry3D?: { distanceMm: number; vergenceDegrees: number; separationMm: number; relativeDistance?: number } }
export type SceneSnapshot = {
  binocular?: boolean; method: "hand" | "marker" | "one-point"; calibration: unknown | null
  validation: { passed: boolean; pixelRms: number; maxPixelError: number; retryIndex?: number | null } | null
  capture: "calibration" | "validation" | null; collection: SceneCollection | null
  distancePass?: "near" | "move-farther" | "far" | null
  depthSweep?: "ready" | "recording" | null; depthSweepSamples?: number
  fixedDistance?: boolean
  notice: string; delayMs: number; offset: Point; measurement: SceneMeasurement | null
  fitFailure?: { retryIndex: number | null; reason: string } | null
}
export class SceneSession {
  constructor(method?: "hand" | "marker" | "one-point", eyeLossRecoveryMs?: number)
  getSnapshot(): SceneSnapshot
  restoreCalibration(profile: SceneProfile): void
  retryCalibrationPoint(): void
  retryValidationPoint(): void
  subscribe(listener: () => void): () => void
  setBinocular(enabled: boolean): void
  setMethod(method: "hand" | "marker" | "one-point"): void
  setHorizontalFov(value?: number): void
  setDelay(value: number): void
  setOffset(value: Point): void
  invalidate(reason?: string): void
  addEye(eye: { id: number; timestamp: number; feature: Point | null; secondEye?: Point; rays?: { first: EyeRay; second: EyeRay }; confidence: number; valid: boolean; reason?: string }, now?: number): void
  observeHand(hand: { scene: SceneFrame; landmarks: { x: number; y: number; z: number }[][]; worldLandmarks: { x: number; y: number; z: number }[][]; handedness: string[]; reason?: string }, now: number): void
  observeReference(reference: { scene: SceneFrame; position: Point | null; kind: "hand" | "marker"; reason?: string }, now: number): void
  measure(scene: SceneFrame | null, now: number): void
  checkCaptureFreshness(now: number): void
  startCapture(mode: "calibration" | "validation", options?: { fixedDistance?: boolean }): void
  cancelCapture(): void
  lockPoint(): void
  continueAtFartherDistance(): void
  continueAtWorkingDistance(): void
  startDepthSweep(): void
  finishDepthSweep(): void
}
export type SceneProfile = {
  id: string; name: string; updatedAt: string; method: "hand" | "marker" | "one-point"
  calibration: unknown; offset: Point; delayMs: number; unverified?: boolean; modelFingerprint?: string
  setup: { trackerFormat: "spatial"; binocular: boolean; fingerprint: string; orientation: { eye: { rotation: number; mirrorX: boolean; mirrorY: boolean }; scene: { rotation: number; mirrorX: boolean; mirrorY: boolean } } }
}
export function isSceneCalibrationProfile(value: unknown): value is SceneProfile
export function compactSceneCalibration(calibration: NonNullable<SceneSnapshot["calibration"]>): SceneProfile["calibration"]
export function canUseSceneCalibration(snapshot: SceneSnapshot): boolean
