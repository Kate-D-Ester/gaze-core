import type {
  CalibrationSample,
  RemoteObservation,
} from "./remote-eye-tracking.types"
export type CaptureAcceptance = boolean | "pause"
export type TargetCollectorOptions = {
  minimumSamples: number
  minimumDurationMs: number
  canComplete?: (samples: CalibrationSample[]) => boolean
  accepts?: (
    observation: RemoteObservation,
    samples: CalibrationSample[]
  ) => CaptureAcceptance
  resetOnInvalid?: boolean
  /** Brief loss of one measured IR pupil can pause, never advance, a fixation. */
  partialEyeGraceMs?: number
  /** Intentional motion holds can retain independent readings across brief outages. */
  maximumGapMs?: number
  /** Delayed server replies still have to belong to the current target. */
  maximumAgeMs?: number
}
