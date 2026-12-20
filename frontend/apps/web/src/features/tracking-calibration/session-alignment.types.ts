import type {
  ValidationMetrics,
  ValidationPoint,
} from "./validation-metrics.types"
export type AlignmentPoint = ValidationPoint
export type ScreenArea =
  "top-left" | "top-right" | "bottom-left" | "bottom-right"
export type RefinementScope = ScreenArea | "all"
export type AreaCorrections = Partial<Record<ScreenArea, AlignmentPoint[]>>
export type AreaFitDecision = {
  area: ScreenArea
  reason:
    | "applied"
    | "incomplete"
    | "unsteady"
    | "out-of-range"
    | "worse-dot"
    | "worse-other-area"
    | "worse-reference"
    | "compressed-response"
    | "no-gain"
  dot?: number
  beforePx?: number
  afterPx?: number
}
export type AreaRefinementAttempt = {
  scope: RefinementScope
  decisions: AreaFitDecision[]
  center?: "adjusted" | "aligned" | "kept"
  centerIssue?: CenterCheckIssue
  before: { alignment: SessionAlignment | null; offset: AlignmentPoint }
  after: { alignment: SessionAlignment | null; offset: AlignmentPoint }
}
export type AreaFitResult = {
  decision: AreaFitDecision
  shifts?: AlignmentPoint[]
}
export type AreaCheckComparison = {
  beforePx: number
  afterPx: number
  dots: number
}
export type CenterHoldIssue =
  "insufficient-frames" | "variable-estimate" | "mapping"
export type CenterCheckIssue =
  | CenterHoldIssue
  | "too-far"
  | "area-checks"
  | "missing-area-checks"
  | "missing-reference"
export type CenterRecenterResult =
  | {
      status: "adjusted"
      offset: AlignmentPoint
      shiftPixels: number
      fixation: AlignmentPoint
    }
  | { status: "aligned"; fixation: AlignmentPoint }
  | { status: "unstable"; reason: CenterHoldIssue | "area-checks" }
  | { status: "too-far" }
export type AlignmentSample = {
  predicted: AlignmentPoint
  target: AlignmentPoint
  targetId: string | number
  timestamp: number
}
export type AlignmentMethod = "translation" | "affine"
export type SessionAlignment = (
  | { method: "translation"; offset: AlignmentPoint }
  | { method: "affine"; coefficients: [number[], number[]] }
) & { targetCount: number; verified: false; areas?: AreaCorrections }
export type ReturnCheckResult = {
  offset: AlignmentPoint | null
  metrics: ValidationMetrics
  corrected: boolean
  issue: string
}
export type PersonalResidualResult = {
  alignment: SessionAlignment | null
  metrics: ValidationMetrics
  issue: string
}
export type SessionAlignmentState = {
  model: object | null
  alignment: SessionAlignment | null
}
