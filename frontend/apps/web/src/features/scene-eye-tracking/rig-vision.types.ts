import type { Mat, MatVector } from "@techstark/opencv-js"
import type { CV } from "../eye-tracking/opencv.types"
import type {
  FrameDimensions,
  Point,
  Vector3,
} from "../eye-tracking/eye-tracking.types"
import type { RigidTransform3D } from "../eye-tracking/geometry.types"

export type RigBoard = {
  columns: number
  rows: number
  squareMm: number
  role?: RigRole | "wearer-first" | "wearer-second" | "wearer-screen"
}
export type RigView = {
  width: number
  height: number
  ids: number[]
  points: Point[]
}
export type RigLens = {
  width: number
  height: number
  fx: number
  fy: number
  cx: number
  cy: number
  /** OpenCV Brown-Conrady coefficients in k1, k2, p1, p2, k3 order. */
  distortion: number[]
}
export type RigRole = "left" | "right" | "scene"
export type RigFace = { origin: Vector3; xCorner: Vector3; yCorner: Vector3 }
export type RigPose = RigidTransform3D
export type Rotation = RigPose["rotation"]

export type ByRole<T> = Record<RigRole, T>
export type EyePoses = Pick<ByRole<RigPose>, "left" | "right">
export type ObservedRig = {
  view: ByRole<RigView>
  cameraFromFixture: ByRole<RigPose>
  sceneFromEye: EyePoses
}

export type Resource = { delete(): void }
type Board = Resource & {
  generateImage(
    size: FrameDimensions,
    image: Mat,
    margin: number,
    border: number
  ): void
}
// The distributed WASM exposes these contrib/calibration APIs without TS declarations.
export type RigCV = CV & {
  DICT_5X5_1000: number
  getPredefinedDictionary(id: number): Resource
  aruco_CharucoBoard: new (
    size: FrameDimensions,
    square: number,
    marker: number,
    dictionary: Resource,
    ids: Mat
  ) => Board
  aruco_CharucoParameters: new () => Resource
  aruco_DetectorParameters: new () => Resource
  aruco_RefineParameters: new (
    distance: number,
    rate: number,
    order: boolean
  ) => Resource
  aruco_CharucoDetector: new (
    board: Board,
    params: Resource,
    detector: Resource,
    refine: Resource
  ) => Resource & {
    detectBoard(
      gray: Mat,
      corners: Mat,
      ids: Mat,
      markerCorners: MatVector,
      markerIds: Mat
    ): void
  }
  calibrateCameraExtended(
    objects: MatVector,
    pixels: MatVector,
    size: FrameDimensions,
    matrix: Mat,
    dist: Mat,
    rvecs: MatVector,
    tvecs: MatVector,
    intrinsicDev: Mat,
    extrinsicDev: Mat,
    perView: Mat,
    flags: number
  ): number
}

export type Own = <T extends Resource>(value: T) => T

export type Active<T> = { scene: T } & Partial<ByRole<T>>
export type Observed = {
  view: Active<RigView>
  cameraFromFixture: Active<RigPose>
  sceneFromEye: Partial<EyePoses>
}

export type StereoAlignment = EyePoses & { rms: number }
export type RigAlignment = Partial<EyePoses> & { rms: number }
