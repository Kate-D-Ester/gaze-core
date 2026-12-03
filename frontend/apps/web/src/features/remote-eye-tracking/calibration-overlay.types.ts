import type { HeadCheckAxis } from "./head-motion-calibration.types"
import type { RefObject } from "react"
import type { TargetCollectorOptions } from "./sample-collector.types"
import type { RemoteFixationGuide } from "./fixation-guide"
import type {
  CalibrationSample,
  RemoteCalibration,
  RemoteObservation,
} from "./remote-eye-tracking.types"

export type CaptureViewport = {
  width: number
  height: number
}

export type RemoteTargetEvent = {
  /** Browser monotonic time at the committed overlay layout. */
  atMs: number
  phase:
    | "calibration"
    | "head"
    | "validation"
    | "check"
    | "repair"
    | "recenter"
    | "movement-check"
  stageId: string
  targetId: number | null
  /** Rendered dot center normalized to the viewport, with x right and y down. */
  target: [number, number] | null
  viewport: CaptureViewport
  /** Only visible dots give instructions to fixate. */
  status: "visible" | "transition" | "paused" | "hidden"
}

export type RemoteCalibrationOverlayProps = {
  latest: RefObject<RemoteObservation | null>
  repairTargets?: [number, number][]
  targets?: [number, number][]
  movementAxis?: HeadCheckAxis
  comfortableHold?: boolean
  trainingTargets?: [number, number][]
  captureViewport?: CaptureViewport
  onRestartCapture?: () => void
  collectionOptions?: TargetCollectorOptions
  fixationGuide?: RemoteFixationGuide
  autoStart?: boolean
  stageLabel?: string
  stageInstruction?: string
  welcomeInstruction?: string
  welcomeTitle?: string
  startButtonLabel?: string
  onStart?: () => void
  onTargetEvent?: (event: RemoteTargetEvent) => void
  capturePhase?: RemoteTargetEvent["phase"]
  captureStageId?: string
  onTargetTimeout?: RemoteCalibrationOverlayProps["onComplete"]
  calibration: RemoteCalibration | null
  onComplete: (
    samples: CalibrationSample[],
    viewport: CaptureViewport,
    attempts?: CalibrationSample[]
  ) => void
  onCancel: () => void
}

export type CaptureProgress = {
  index: number
  count: number
  fraction?: number
  reason: string
  timedOut: boolean
  bursting: boolean
  viewportChanged: boolean
}

export type RemoteCaptureSession = {
  index: number
  samples: CalibrationSample[]
  attempts: CalibrationSample[]
  lastAttempt: number
  viewport: CaptureViewport | null
}
