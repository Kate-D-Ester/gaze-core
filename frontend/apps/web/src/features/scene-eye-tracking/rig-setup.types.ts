import type { RigBoard, RigFace, RigRole, RigView, RigLens } from "./rig-vision"
import type { MeasuredRigProfile, RigCameraModes } from "./rig-profile"

export type RigSetupProps = {
  cameraKey: string | null
  cameraModes?: RigCameraModes | null
  getImages: (
    roles: readonly RigRole[]
  ) => Partial<Record<RigRole, ImageData>> | null
  onSelect: (profile: MeasuredRigProfile | null) => void
  disabled?: boolean
}
export type BoardUnit = "mm" | "cm" | "in"
export type BoardSpan = "square" | "pattern" | "card"
export type BoardToolProps = {
  board: RigBoard
  label: string
  nominalSquareMm?: number
  onChange: (board: RigBoard) => void
  disabled?: boolean
}
export type WireEyeCard = {
  distanceMm: number
  heightMm: number
  angleDeg: number
  cameraSide: "left" | "right" | "swivel"
  edgeDeg?: number
  tiltDeg?: number
}
export type WireFixtureGeometry = {
  scene: {
    hubToHousingMm: number
    housingToTMm: number
    heightMm: number
    offsetMm?: number
  }
  left: WireEyeCard
  right: WireEyeCard
}
export type FaceEntry = Record<keyof RigFace, string>
export type LensResult = { lens: RigLens; rms: number; checkRms: number }
export type RigCapture = Record<RigRole, RigView>
export type RigSetupCaptureProps = Pick<
  RigSetupProps,
  "getImages" | "disabled"
> & {
  roles: readonly RigRole[]
  boards: Record<RigRole, RigBoard>
} & (
    | {
        minimum: number
        onFit: (
          captures: Partial<RigCapture>[],
          signal: AbortSignal
        ) => Promise<void>
      }
    | { minimum?: undefined; onFit?: undefined }
  )

export type RigWizardProps = RigSetupProps & { onExit: () => void }
export type PlacementDrawingProps = { entry: FaceEntry }
export type RigFixtureProps = {
  boards: Record<RigRole, RigBoard>
  initialFaces: Record<RigRole, RigFace> | null
  initialWire?: WireFixtureGeometry | null
  onDone: (faces: Record<RigRole, RigFace>, wire?: WireFixtureGeometry) => void
}

export type RigBackupProps = {
  selected?: MeasuredRigProfile
  cameraKey: string | null
  cameraModes?: RigCameraModes | null
  disabled?: boolean
  onImport: (profile: MeasuredRigProfile) => void
}

export type RigTransferProps = {
  profile: MeasuredRigProfile
  onConfirm: (name: string) => void
  onCancel: () => void
}
