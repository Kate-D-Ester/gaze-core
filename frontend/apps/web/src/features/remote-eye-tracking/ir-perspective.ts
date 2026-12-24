import type { Point } from "./remote-eye-tracking.types"
import { cameraIntrinsics, dot, normalize } from "../eye-tracking/geometry"
import type { RgbFaceGeometry } from "./rgb-features.types"
import type { Sphere, Vector3 } from "../eye-tracking/eye-tracking.types"
import {
  hasOnlyKeys,
  isRecord,
  isVector,
} from "../tracking-calibration/runtime-validation"
import type {
  IrRigidFrame,
  IrSphereModel,
  IrSphereProjection,
} from "./ir-face-features.types"

export const IR_PERSPECTIVE_VERSION = "binocular-perspective-v2"
export function validRigidFrame(frame: IrRigidFrame): boolean {
  const { rotation, translation, intrinsics: k } = frame
  if (
    rotation.length !== 3 ||
    !rotation.every((row) => row.length === 3 && row.every(Number.isFinite)) ||
    translation.length !== 3 ||
    !translation.every(Number.isFinite) ||
    ![k.fx, k.fy, k.cx, k.cy].every(Number.isFinite) ||
    k.fx <= 0 ||
    k.fy <= 0
  ) {
    return false
  }
  const [a, b, c] = rotation
  const determinant =
    a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) -
    a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) +
    a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)
  return (
    rotation.every((row) => Math.abs(dot(row, row) - 1) < 0.0001) &&
    Math.abs(dot(a, b)) < 0.0001 &&
    Math.abs(dot(a, c)) < 0.0001 &&
    Math.abs(dot(b, c)) < 0.0001 &&
    Math.abs(determinant - 1) < 0.0001
  )
}
export function rotateIrVector(
  rotation: number[][],
  vector: number[]
): Vector3 {
  return rotation.map((row) => dot(row, vector)) as Vector3
}

/** Keep rotation and translation in the same native rigid head reference.
 * The 63-degree camera is MediaPipe Tasks' virtual environment, not a claim
 * that the physical webcam has calibrated intrinsics. Replacing tX/tY with
 * separate canonical-nose backprojections introduces pose-dependent sliding:
 * the user's nose shape need not match the canonical mesh's nose depths.
 * Personal eye centers stay fixed in this head frame after calibration. */
export function buildIrRigidFrame(
  geometry: RgbFaceGeometry,
  width: number,
  height: number
): IrRigidFrame | null {
  const k = cameraIntrinsics(width, height, 63)
  if (!k || !geometry.translation || geometry.translation[2] >= -10) {
    return null
  }
  const frame: IrRigidFrame = {
    rotation: geometry.rotation.map((row) => row.slice()),
    translation: [...geometry.translation],
    intrinsics: k,
  }
  return validRigidFrame(frame) ? frame : null
}

/** A single SO(3) transform preserves the calibrated baseline exactly.
 * Neither pupil motion nor the current eye corners can change these centers. */
export function transformIrEyeSpheres(
  model: IrSphereModel,
  frame: IrRigidFrame
): [Sphere, Sphere] | null {
  if (
    !validRigidFrame(frame) ||
    model.version !== "ir-rigid-spheres-v2" ||
    model.center.length !== 3 ||
    ![...model.center, model.separation, ...model.radii].every(
      Number.isFinite
    ) ||
    model.separation <= 0 ||
    model.radii.some((r) => r <= 0) ||
    model.radii[0] + model.radii[1] >= model.separation
  ) {
    return null
  }
  const midpoint = rotateIrVector(frame.rotation, model.center).map(
    (v, i) => v + frame.translation[i]!
  )
  // Remove native matrix roundoff from the baseline as well: its length must
  // remain the calibrated separation even for an approximate float32 rotation.
  const baseline = normalize(frame.rotation.map((row) => row[0]!) as Vector3)!
  return [0, 1].map((eye) => {
    const offset = (eye === 0 ? -0.5 : 0.5) * model.separation
    return {
      center: midpoint.map((v, i) => v + baseline[i]! * offset) as Vector3,
      radius: model.radii[eye]!,
    }
  }) as [Sphere, Sphere]
}

/** Camera projection of the actual calibrated spheres, including off-axis
 * perspective silhouettes. Display geometry never updates the eye model. */
export function projectIrEyeSpheres(
  model: IrSphereModel,
  frame: IrRigidFrame
): [IrSphereProjection, IrSphereProjection] | null {
  if (!isIrSphereModel(model)) {
    return null
  }
  const spheres = transformIrEyeSpheres(model, frame)
  if (!spheres || spheres.some((s) => s.center[2] >= -s.radius)) {
    return null
  }
  const k = frame.intrinsics
  const project = (p: number[]): Point => [
    k.cx + (k.fx * p[0]!) / -p[2]!,
    k.cy - (k.fy * p[1]!) / -p[2]!,
  ]
  const projections = spheres.map((s) => {
    const distance = Math.hypot(...s.center)
    const normal = s.center.map((v) => v / distance)
    const horizontal = normalize([normal[2]!, 0, -normal[0]!])!
    const vertical = [
      normal[1]! * horizontal[2],
      normal[2]! * horizontal[0] - normal[0]! * horizontal[2],
      -normal[1]! * horizontal[0],
    ]
    const fraction = s.radius ** 2 / distance ** 2
    const circleCenter = s.center.map((v) => v * (1 - fraction))
    const circleRadius = s.radius * Math.sqrt(1 - fraction)
    const outline = Array.from({ length: 32 }, (_, i) => {
      const angle = (i * Math.PI) / 16
      return project(
        circleCenter.map(
          (v, axis) =>
            v +
            circleRadius *
              (Math.cos(angle) * horizontal[axis]! +
                Math.sin(angle) * vertical[axis]!)
        )
      )
    })
    return { center: project(s.center), outline }
  })
  return projections.every((p) =>
    [...p.center, ...p.outline.flat()].every(Number.isFinite)
  )
    ? (projections as [IrSphereProjection, IrSphereProjection])
    : null
}
export const SPHERE_BOUNDS = {
  minimum: [
    -1,
    1.5,
    1,
    4.5,
    0.8,
    0.8,
    -0.18,
    -0.18,
    -0.18,
    -0.18,
    -40,
    -40,
    -15,
    -0.5,
    -0.5,
    -0.5,
    Math.log(10),
  ],
  maximum: [
    1,
    3.8,
    4,
    8,
    1.6,
    1.6,
    0.18,
    0.18,
    0.18,
    0.18,
    40,
    40,
    15,
    0.5,
    0.5,
    0.5,
    Math.log(100),
  ],
}

export function isIrSphereModel(value: unknown): value is IrSphereModel {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "version",
      "center",
      "separation",
      "radii",
      "visualOffsets",
      "screenCenter",
      "screenRotation",
      "screenWidth",
      "screenAspect",
    ]) ||
    value.version !== "ir-rigid-spheres-v2" ||
    !isVector(value.center, 3) ||
    !isVector(value.radii, 2) ||
    !Array.isArray(value.visualOffsets) ||
    value.visualOffsets.length !== 2 ||
    !value.visualOffsets.every((p) => isVector(p, 2)) ||
    !isVector(value.screenCenter, 3) ||
    !isVector(value.screenRotation, 3) ||
    typeof value.screenWidth !== "number" ||
    typeof value.screenAspect !== "number" ||
    typeof value.separation !== "number"
  ) {
    return false
  }
  const model = value as IrSphereModel
  return (
    model.screenAspect >= 0.3 &&
    model.screenAspect <= 5 &&
    model.radii[0] + model.radii[1] < model.separation &&
    sphereParameters(model).every(
      (v, i) =>
        Number.isFinite(v) &&
        v >= SPHERE_BOUNDS.minimum[i]! &&
        v <= SPHERE_BOUNDS.maximum[i]!
    )
  )
}
export function sphereParameters(model: IrSphereModel): number[] {
  return [
    ...model.center,
    model.separation,
    ...model.radii,
    ...model.visualOffsets.flat(),
    ...model.screenCenter,
    ...model.screenRotation,
    Math.log(model.screenWidth),
  ]
}
