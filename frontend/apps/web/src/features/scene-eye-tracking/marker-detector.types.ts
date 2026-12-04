import type { Point } from "../eye-tracking/eye-tracking.types"
import type { CV } from "../eye-tracking/opencv.types"
import type { Mat, MatVector } from "@techstark/opencv-js"

import type { SceneObservation } from "./scene.types"

export type MarkerObservation = {
  scene: SceneObservation
  position: Point | null
  corners: Point[]
  reason?: string
}

export type MarkerImage = {
  width: number
  height: number
  data: Uint8ClampedArray
}

export type Ellipse = {
  x: number
  y: number
  rx: number
  ry: number
  angle: number
  error: number
}

export type Candidate = { outer: Ellipse; center: Point; quality: number }

export type ScreenViewport = { width: number; height: number }
export type ScreenSurfaceLayout = ScreenViewport & { since: number }
export type ScreenSurfaceMarker = { id: number; corners: Point[] }
export type ScreenMarkerPlacement = ScreenSurfaceMarker & {
  left: number
  top: number
  size: number
}
export type ScreenSurfaceObservation = {
  scene: SceneObservation
  markers: ScreenSurfaceMarker[]
  brightness?: readonly number[]
}
export type ScreenSurfaceGaze = {
  point: Point
  timestamp: number
  expiresAt: number
}
export type TimedScreenPoint = { point: Point; time: number }
export type ScreenSurfaceTransform = {
  coefficients: number[]
  radial: number
  imageScale: Point
  rms: number
  maxError: number
}
type ArucoResource = { delete(): void }
export type ScreenMarkerDetector = ArucoResource & {
  detectMarkers(
    gray: Mat,
    corners: MatVector,
    ids: Mat,
    rejected: MatVector
  ): void
}
// The bundled OpenCV runtime exposes ArUco, but the package omits these typings.
export type ScreenMarkerCV = CV & {
  CORNER_REFINE_SUBPIX: number
  CORNER_REFINE_CONTOUR: number
  aruco_Dictionary: {
    new (
      bytes: Mat,
      markerSize: number,
      maxCorrectionBits: number
    ): ArucoResource
    getByteListFromBits(dictionary: ArucoResource, bits: Mat): Mat
  }
  aruco_DetectorParameters: new () => ArucoResource & {
    cornerRefinementMethod: number
    adaptiveThreshWinSizeMax: number
    adaptiveThreshWinSizeStep: number
    adaptiveThreshConstant: number
    perspectiveRemovePixelPerCell: number
    perspectiveRemoveIgnoredMarginPerCell: number
    polygonalApproxAccuracyRate: number
    errorCorrectionRate: number
    validBitIdThreshold: number
  }
  aruco_RefineParameters: new (
    distance: number,
    correction: number,
    checkOrder: boolean
  ) => ArucoResource
  aruco_ArucoDetector: new (
    dictionary: ArucoResource,
    parameters: ArucoResource,
    refine: ArucoResource
  ) => ScreenMarkerDetector
}
