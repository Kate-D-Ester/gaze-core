import type { CalibrationSample, Point } from "./remote-eye-tracking.types"

export type HeadCheckAxis = "x" | "y" | "scale" | "yaw" | "pitch" | "roll"
export type DriftPair = {
  reference: number
  travel: number
  start: Point
  end: Point
  target: Point
  moving: { value: number; point: Point }[]
}
export type WebcamDrift = {
  axis: HeadCheckAxis
  reference: number
  travel: number
  correction: Point
}
export type HeadCheckMovement = { label: string; cue: string; span: number }
export type HeadCheckTarget = {
  target: Point
  status:
    | "measured"
    | "movement-too-small"
    | "insufficient-data"
    | "unsteady"
    | "motion-missed"
  validFraction: number
  driftPx: number | null
  moveP95Px: number | null
  heldErrorPx: number | null
}

export type MotionTargetSample = { target: Point }

export type RemoteMotionHold = {
  samples: CalibrationSample[]
  observedAxes: number[]
  durationMs: number
}

/** Empirical fixed-fixation residual. This is fitted evidence, not independent accuracy validation. */
export type RemoteHeadCorrection = {
  /** yaw, pitch, roll, image x, image y, log apparent scale at the spatial calibration pose. */
  reference: number[]
  scale: number[]
  coefficients: [number[], number[]]
  /** Four pose-dependent entries of the 2 × 2 forward residual gradient, in row-major order. */
  screenGradient?: number[][]
  observedAxes: number[]
  poseSamples: number[][]
  poseBounds: { min: number[]; max: number[] }
  regularization: number
  baselineRms: number
  correctedRms: number
  sampleCount: number
  durationMs: number
  /** Bound learned residual magnitude when the wearer moves beyond captured motion. */
  maxCorrection: number
}

export type HeadResidualSample = {
  target: Point
  pose: number[]
  residual: Point
  point: Point
  timestamp: number
}

export type HeadCorrectionFitScore = {
  spatial: boolean
  regularization: number
  correctedRms: number
}
