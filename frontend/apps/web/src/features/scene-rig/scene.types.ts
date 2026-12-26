import type { Point } from "../eye-tracking/eye-tracking.types"
import type { Ray3D } from "../eye-tracking/geometry.types"
import type {
  Active,
  RigLens,
  RigRole,
  RigView,
} from "../scene-eye-tracking/rig-vision.types"
import type { WireFixtureGeometry } from "../scene-eye-tracking/rig-setup.types"

export type EyeSide = "left" | "right"
export type SceneMode = EyeSide | "both"
export type Cameras<T> = Active<T>
export type SceneSetup = {
  name: string
  mode: SceneMode
  squareMm: Cameras<number>
  wire: Pick<WireFixtureGeometry, "scene"> &
    Partial<Pick<WireFixtureGeometry, EyeSide>>
  views: Cameras<RigView[]>
  holds: Cameras<RigView & { time: number }>[]
}
export type SceneRig = {
  id: string
  name: string
  active: boolean
  revision: number
  mode: SceneMode
  lenses: Cameras<RigLens>
  ready: boolean
  rmsPx: number
  worstDegrees: number | null
  depthRelativeWorst?: number | null
  /** Transient results of this session's independent checks. */
  checkId?: string
  depthChecks?: SceneDepthCheck[]
  checkVergenceDegrees?: number
  depth: boolean
  /** A user-specified surface for one eye, never a measured depth. */
  planeMm?: number
}
export type SceneDepthCheck = {
  targetMm: number
  medianMm: number | null
  worstDegrees: number
  frames: number
  reported: number
}
export type SceneEye = {
  time: number
  confidence: number
  resolutionDegrees?: number
  origin: Ray3D["origin"]
  direction: Ray3D["direction"]
}
export type SceneFrame = {
  seq: number
  now: number
  scene: { time: number; width: number; height: number }
  left?: SceneEye
  right?: SceneEye
}
export type SceneHold = {
  pixel: Point
  depthMm?: number
  planeMm?: number
  frames: SceneFrame[]
}
export type SceneWearer = {
  revision: number
  holds: SceneHold[]
  checkOnly?: true
}
export type ScenePrediction = {
  seq: number
  pixel: Point | null
  depthMm: number | null
  reason?: string
}
export type SceneStudioProps = {
  endpoint: string
  bearer?: string
  guideUrl?: string
  onBack?: () => void
  onUnauthorized?: () => void
}
export type SceneStream = {
  send: (frame: SceneFrame) => void
  close: () => void
}
export type SceneCardRole = RigRole

import type { TrackerController } from "../eye-tracking/use-tracker.types"
import type { SceneCamera } from "../scene-eye-tracking/scene-camera"
import type { SceneClient } from "./scene-client"

export type Inputs = {
  scene: SceneCamera
  left: TrackerController
  right: TrackerController
}
export type StudioWorkspaceProps = {
  mode: SceneMode
  client: SceneClient
  rig?: SceneRig
  onSaved: (rig: SceneRig) => void
  onCancel: () => void
}
export type FeedProps = {
  inputs: Inputs
  role: RigRole
  rig?: SceneRig
  target?: Point
  result?: ScenePrediction
  onTarget?: (point: Point) => void
  onChange: () => void
}
export type SceneCapture = Partial<
  Record<RigRole, { time: number; jpeg: string }>
>
export type SessionProps = StudioWorkspaceProps & { inputs: Inputs }
export type SceneTicket = { ticket: string }
