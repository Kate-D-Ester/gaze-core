import type { PointerEventHandler, RefObject } from "react"
import type {
  RemoteMode,
  RemoteObservation,
  Rect,
  RemoteCalibration,
} from "../remote-eye-tracking.types"
import type { SessionState } from "../session.types"
import type { IrSphereCalibrationDiagnostic } from "../ir-face-features.types"
export type RemoteCameraPreviewProps = {
  observation: RemoteObservation | null
  calibration?: RemoteCalibration | null
  sphereDiagnostic?: IrSphereCalibrationDiagnostic | null
  showVectors?: boolean
  mode: RemoteMode | null
  roi: Rect
  replaying: boolean
  selecting: boolean
  startup?: SessionState["startup"]
  resumePreview?: () => Promise<void>
  status: SessionState["status"]
  videoRef: RefObject<HTMLVideoElement | null>
  onPointerDown: PointerEventHandler<HTMLDivElement>
  onPointerUp: PointerEventHandler<HTMLDivElement>
}
