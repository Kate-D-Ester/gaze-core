import { rotateHeadVector } from "../eye-tracking/head-tracking/head-geometry"
import { MIN_FACE_SCALE } from "./face-perspective"
import type { Point, RemoteObservation } from "./remote-eye-tracking.types"
import {
  cameraIntrinsics,
  dot,
  normalize,
  raySphereIntersection,
} from "../eye-tracking/geometry"
import type { RgbFaceGeometry } from "./rgb-features.types"
import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import { fitNonlinearModel } from "../eye-tracking/head-tracking/nonlinear-fit"
import type { Sphere, Vector3 } from "../eye-tracking/eye-tracking.types"
import {
  hasOnlyKeys,
  isRecord,
  isVector,
} from "../tracking-calibration/runtime-validation"
import type {
  IrPupilMeasurement,
  IrRigidFrame,
  IrSphereModel,
  IrSpherePrediction,
  IrSphereProjection,
  IrSphereSample,
  IrSphereCalibrationDiagnostic,
} from "./ir-face-features.types"

export const IR_PERSPECTIVE_VERSION = "binocular-perspective-v2"

// Reprojection gates use equivalent pixels in MediaPipe's 720p virtual camera.
// Scaling a camera frame must not change whether the same angular error passes.
const REPROJECTION_FOCAL = 720 / (2 * Math.tan((63 * Math.PI) / 360))

function pupilResidual(
  frame: IrRigidFrame,
  error: number,
  axis: number
): number {
  return (
    (error * REPROJECTION_FOCAL) /
    (axis === 0 ? frame.intrinsics.fx : frame.intrinsics.fy)
  )
}

// Ocular and pose terms have different units. A nearly stationary spatial
// capture must not turn subpixel canthus noise into a huge translation gain.
export const IR_PERSPECTIVE_MIN_SCALES: readonly number[] = [
  0.02, 0.02, 1, 1, 1, 1, 1, 0.01, 0.01, 0.01,
]

/**
 * Compact camera-plane approximation, not a reconstructed metric gaze ray.
 * Eye displacement stays in camera axes so head roll cannot rotate the screen
 * grid. Foreshortening-adjusted apparent distance scales both eye and head terms.
 */
export function irPerspectiveFeatures(
  observation: RemoteObservation
): number[] | null {
  const pose = observation.pose
  const ocular = observation.cameraOcularOffsets
  if (
    pose?.kind !== "face" ||
    pose.yaw === null ||
    pose.pitch === null ||
    pose.roll === null ||
    pose.scale < MIN_FACE_SCALE ||
    ocular?.length !== 4 ||
    ![
      ...ocular,
      pose.yaw,
      pose.pitch,
      pose.roll,
      pose.x,
      pose.y,
      pose.scale,
    ].every(Number.isFinite)
  ) {
    return null
  }
  const forward = rotateHeadVector([0, 0, 1], [pose.pitch, pose.yaw, pose.roll])
  if (forward[2] < 0.25) {
    return null
  }
  const foreshortening = Math.cos(pose.yaw)
  const distance = foreshortening / pose.scale
  // Each measured displacement is divided by its projected canthus span.
  // Restore the frontal span before applying distance, including on both axes:
  // otherwise a head turn amplifies ocular gain by 1 / cos(yaw).
  const x = ((ocular[0] + ocular[2]) / 2) * foreshortening
  const y = ((ocular[1] + ocular[3]) / 2) * foreshortening
  const features = [
    x * distance,
    y * distance,
    forward[0] * distance,
    -forward[1] * distance,
    (pose.x - 0.5) * distance,
    (pose.y - 0.5) * distance,
    distance,
    x * x * distance,
    x * y * distance,
    y * y * distance,
  ]
  return features.every(Number.isFinite) ? features : null
}

function validRigidFrame(frame: IrRigidFrame): boolean {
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

function rotateIrVector(rotation: number[][], vector: number[]): Vector3 {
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

/** Forward model for one common fixation. Pupil diameter is not eyeball radius. */
export function predictIrSpherePupils(
  model: IrSphereModel,
  frame: IrRigidFrame,
  target: Point
): [Point, Point] | null {
  const spheres = transformIrEyeSpheres(model, frame)
  if (
    !spheres ||
    ![
      ...target,
      ...model.screenCenter,
      ...model.screenRotation,
      model.screenWidth,
      model.screenAspect,
      ...model.visualOffsets.flat(),
    ].every(Number.isFinite) ||
    model.screenWidth <= 0 ||
    model.screenAspect <= 0
  ) {
    return null
  }
  const surface = rotateHeadVector(
    [
      -(target[0] - 0.5) * model.screenWidth,
      (-(target[1] - 0.5) * model.screenWidth) / model.screenAspect,
      0,
    ],
    model.screenRotation
  ).map((v, i) => v + model.screenCenter[i]!)
  const pixels: Point[] = []
  for (let eye = 0; eye < 2; eye++) {
    const sphere = spheres[eye]!
    const visual = normalize(
      surface.map((v, i) => v - sphere.center[i]!) as Vector3
    )
    if (!visual || sphere.center[2] >= -sphere.radius) {
      return null
    }
    const local = frame.rotation[0]!.map((_, j) =>
      frame.rotation.reduce((sum, row, i) => sum + row[j]! * visual[i]!, 0)
    ) as Vector3
    const [yaw, pitch] = model.visualOffsets[eye]!
    const optical = rotateIrVector(
      frame.rotation,
      rotateHeadVector(local, [pitch, yaw, 0])
    )
    // The optical surface must face the camera; a back-facing globe is not a pupil.
    if (dot(optical, sphere.center) >= 0) {
      return null
    }
    const pupil = sphere.center.map((v, i) => v + sphere.radius * optical[i]!)
    if (pupil[2]! >= 0) {
      return null
    }
    const k = frame.intrinsics
    pixels.push([
      k.cx + (k.fx * pupil[0]!) / -pupil[2]!,
      k.cy - (k.fy * pupil[1]!) / -pupil[2]!,
    ])
  }
  return pixels.every((p) => p.every(Number.isFinite))
    ? (pixels as [Point, Point])
    : null
}

/** Infer a shared screen target from fresh pixels, with each eye weighted by its
 * own evidence. A prediction for an absent eye remains explicitly a prediction. */
export function inferIrSphereTarget(
  model: IrSphereModel,
  frame: IrRigidFrame,
  pupils: [IrPupilMeasurement | null, IrPupilMeasurement | null]
): IrSpherePrediction | null {
  const observed = pupils
    .map((pupil, eye) => ({ pupil, eye }))
    .filter(
      ({ pupil }) =>
        pupil &&
        pupil.center.every(Number.isFinite) &&
        Number.isFinite(pupil.confidence) &&
        pupil.confidence >= 0.2 &&
        pupil.confidence <= 1
    )
  if (!observed.length) {
    return null
  }
  const fitted = fitNonlinearModel(
    [0.5, 0.5],
    { minimum: [-1, -1], maximum: [2, 2] },
    (target) => {
      const projected = predictIrSpherePupils(model, frame, target as Point)
      if (!projected) {
        return null
      }
      return observed.flatMap(({ pupil, eye }) =>
        pupil!.center.map(
          (value, axis) =>
            pupil!.confidence ** 2 *
            pupilResidual(frame, projected[eye]![axis]! - value, axis)
        )
      )
    }
  )
  if (
    !fitted ||
    fitted.rank !== 2 ||
    fitted.parameters.some((v) => v <= -0.999 || v >= 1.999)
  ) {
    return null
  }
  const point = fitted.parameters as Point
  const predictedPupils = predictIrSpherePupils(model, frame, point)
  if (!predictedPupils) {
    return null
  }
  const weight = observed.reduce(
    (sum, { pupil }) => sum + pupil!.confidence ** 4,
    0
  )
  const reprojectionError =
    fitted.error * Math.sqrt((observed.length * 2) / weight)
  // Incompatible high-quality observations cannot be made valid by drawing convergence.
  if (reprojectionError > 2.5) {
    return null
  }
  return {
    point,
    predictedPupils,
    eyesUsed: observed.length,
    reprojectionError,
  }
}

/** Runtime evidence is independent of legacy two-pupil regression features.
 * Calibration capture still requires both measured pupils. */
export function inferIrSphereObservation(
  model: IrSphereModel,
  observation: RemoteObservation
): IrSpherePrediction | null {
  const geometry = observation.binocularGeometry
  if (
    !isIrSphereModel(model) ||
    observation.source === "video" ||
    !Number.isFinite(observation.timestamp) ||
    ![observation.width, observation.height].every(
      (v) => Number.isFinite(v) && v > 0
    ) ||
    observation.pose?.kind !== "face" ||
    geometry?.version !== "ir-rigid-head-v2" ||
    !Number.isFinite(geometry.headConfidence) ||
    geometry.headConfidence < 0.45 ||
    geometry.headConfidence > 1 ||
    geometry.pupils.length !== 2 ||
    !geometry.pupils.some(
      (p) =>
        p &&
        Number.isFinite(p.confidence) &&
        p.confidence >= 0.45 &&
        p.confidence <= 1
    ) ||
    geometry.pupils.some(
      (p) =>
        p &&
        (!isVector(p.center, 2) ||
          p.center[0] < 0 ||
          p.center[0] >= observation.width ||
          p.center[1] < 0 ||
          p.center[1] >= observation.height)
    )
  ) {
    return null
  }
  return inferIrSphereTarget(model, geometry.frame, geometry.pupils)
}

const SPHERE_BOUNDS = {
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

const SPHERE_PARAMETER_NAMES = [
  "center.x",
  "center.y",
  "center.z",
  "separation",
  "radius.right",
  "radius.left",
  "visual.right.yaw",
  "visual.right.pitch",
  "visual.left.yaw",
  "visual.left.pitch",
  "screen.x",
  "screen.y",
  "screen.z",
  "screen.pitch",
  "screen.yaw",
  "screen.roll",
  "screen.width",
  "hold.x",
  "hold.y",
]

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

function sphereParameters(model: IrSphereModel): number[] {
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

function sphereFromParameters(
  values: number[],
  screenAspect: number
): IrSphereModel {
  return {
    version: "ir-rigid-spheres-v2",
    center: values.slice(0, 3) as Vector3,
    separation: values[3]!,
    radii: values.slice(4, 6) as [number, number],
    visualOffsets: [
      values.slice(6, 8) as [number, number],
      values.slice(8, 10) as [number, number],
    ],
    screenCenter: values.slice(10, 13) as Vector3,
    screenRotation: values.slice(13, 16) as Vector3,
    screenWidth: Math.exp(values[16]!),
    screenAspect,
  }
}

/** Sphere/face dimensions are initialization bounds in canonical face units,
 * not measured personal anatomy. The observed calibration determines the fit. */
function initialSphereModel(
  samples: IrSphereSample[],
  screenAspect: number
): IrSphereModel {
  const seed: IrSphereModel = {
    version: "ir-rigid-spheres-v2",
    center: [0, 2.62, 2.6],
    separation: 6.3,
    radii: [1.2, 1.2],
    visualOffsets: [
      [0, 0],
      [0, 0],
    ],
    screenCenter: [0, 0, 0],
    screenRotation: [0, 0, 0],
    screenWidth: 40,
    screenAspect,
  }
  const rows: number[][] = []
  const targets: [number, number][] = []
  for (const sample of samples) {
    const spheres = transformIrEyeSpheres(seed, sample.frame)
    if (!spheres) {
      continue
    }
    const intersections: [number, number][] = []
    for (let eye = 0; eye < 2; eye++) {
      const { intrinsics: k } = sample.frame
      const p = sample.pupils[eye]!.center
      const sphere = spheres[eye]!
      const ray: Vector3 = [(p[0] - k.cx) / k.fx, -(p[1] - k.cy) / k.fy, -1]
      const hit = raySphereIntersection(
        [0, 0, 0],
        ray,
        sphere.center,
        sphere.radius
      )
      if (!hit) {
        continue
      }
      const optical = normalize(
        hit.map((v, i) => v - sphere.center[i]!) as Vector3
      )
      if (!optical || optical[2] <= 0.1) {
        continue
      }
      const distance = -sphere.center[2] / optical[2]
      intersections.push([
        sphere.center[0] + distance * optical[0],
        sphere.center[1] + distance * optical[1],
      ])
    }
    if (intersections.length !== 2) {
      continue
    }
    rows.push([1, sample.target[0] - 0.5, sample.target[1] - 0.5])
    targets.push([
      (intersections[0]![0] + intersections[1]![0]) / 2,
      (intersections[0]![1] + intersections[1]![1]) / 2,
    ])
  }
  const map = fitScreenCoordinates(rows, targets)
  if (map) {
    seed.screenCenter = [
      Math.max(-30, Math.min(30, map[0][0]!)),
      Math.max(-30, Math.min(30, map[1][0]!)),
      0,
    ]
    seed.screenWidth = Math.max(12, Math.min(90, Math.abs(map[0][1]!)))
  }
  return seed
}

function pupilReprojectionError(
  model: IrSphereModel,
  samples: IrSphereSample[]
): number {
  let error = 0
  let weight = 0
  for (const sample of samples) {
    const predicted = predictIrSpherePupils(model, sample.frame, sample.target)
    if (!predicted) {
      return Infinity
    }
    for (let eye = 0; eye < 2; eye++) {
      const measured = sample.pupils[eye]!
      const w = measured.confidence ** 4
      error +=
        w *
        measured.center.reduce(
          (sum, value, axis) =>
            sum +
            pupilResidual(sample.frame, predicted[eye]![axis]! - value, axis) **
              2,
          0
        )
      weight += w
    }
  }
  return Math.sqrt(error / weight)
}

/** Fit constant head-local anatomy and screen registration together. No manual
 * screen dimensions, live-center drift, or prior residuals can establish rank. */
export function fitIrSphereModel(
  input: IrSphereSample[],
  screenAspect: number,
  fixedHold: Omit<IrSphereSample, "target">[] = [],
  report?: (diagnostic: IrSphereCalibrationDiagnostic) => void
): IrSphereModel | null {
  if (
    !Number.isFinite(screenAspect) ||
    screenAspect < 0.3 ||
    screenAspect > 5 ||
    input.some(
      (s) => !s.target.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
    ) ||
    [...input, ...fixedHold].some(
      (s) =>
        !validRigidFrame(s.frame) ||
        s.pupils.length !== 2 ||
        s.pupils.some(
          (p) =>
            !p ||
            !isVector(p.center, 2) ||
            !Number.isFinite(p.confidence) ||
            p.confidence < 0.2 ||
            p.confidence > 1
        )
    )
  ) {
    report?.({ status: "invalid-input" })
    return null
  }
  const rotations = [...input, ...fixedHold].map((s) => [
    Math.atan2(s.frame.rotation[2]![1]!, s.frame.rotation[2]![2]!),
    Math.asin(Math.max(-1, Math.min(1, -s.frame.rotation[2]![0]!))),
  ])
  // Rank under floating-point noise is not practical observability. Require
  // meaningful pitch AND yaw coverage before attempting personal depth fitting.
  const [pitchSpan, yawSpan] = [0, 1].map((axis) =>
    rotations.length
      ? Math.max(...rotations.map((r) => r[axis]!)) -
        Math.min(...rotations.map((r) => r[axis]!))
      : 0
  )
  if (pitchSpan! < 0.2 || yawSpan! < 0.2) {
    report?.({ status: "insufficient-motion", pitchSpan, yawSpan })
    return null
  }
  const groups = new Map<string, IrSphereSample[]>()
  for (const sample of input) {
    const key = sample.target.join(",")
    const group = groups.get(key) ?? []
    group.push(sample)
    groups.set(key, group)
  }
  if (groups.size < 8 || input.length < 36) {
    report?.({ status: "insufficient-targets", pitchSpan, yawSpan })
    return null
  }
  // Balance target groups and bound the synchronous work. Extra camera FPS
  // must not give a long center hold more authority than a perimeter target.
  const samples = [...groups.values()].flatMap((group) =>
    Array.from(
      { length: Math.min(6, group.length) },
      (_, i) =>
        group[Math.floor((i * group.length) / Math.min(6, group.length))]!
    )
  )
  const hold = Array.from(
    { length: Math.min(12, fixedHold.length) },
    (_, i) =>
      fixedHold[
        Math.floor((i * fixedHold.length) / Math.min(12, fixedHold.length))
      ]!
  )
  const counts = new Map(
    [...groups.keys()].map((key) => [
      key,
      samples.filter((s) => s.target.join(",") === key).length,
    ])
  )
  const initial = initialSphereModel(samples, screenAspect)
  let diagnostic: IrSphereCalibrationDiagnostic = {
    status: "unobservable-geometry",
    pitchSpan,
    yawSpan,
  }
  let bestError = Infinity
  for (const widthFactor of [1, 0.8, 1.2]) {
    const values = sphereParameters({
      ...initial,
      screenWidth: initial.screenWidth * widthFactor,
    })
    const bounds = {
      minimum: [...SPHERE_BOUNDS.minimum],
      maximum: [...SPHERE_BOUNDS.maximum],
    }
    if (hold.length) {
      values.push(0.5, 0.5)
      bounds.minimum.push(-1, -1)
      bounds.maximum.push(2, 2)
    }
    const fitted = fitNonlinearModel(values, bounds, (parameters) => {
      const model = sphereFromParameters(parameters, screenAspect)
      const residuals: number[] = []
      const readings = [
        ...samples.map((sample) => ({
          ...sample,
          count: counts.get(sample.target.join(","))!,
        })),
        ...hold.map((sample) => ({
          ...sample,
          target: parameters.slice(17, 19) as [number, number],
          count: hold.length,
        })),
      ]
      for (const sample of readings) {
        const predicted = predictIrSpherePupils(
          model,
          sample.frame,
          sample.target
        )
        if (!predicted) {
          return null
        }
        for (let eye = 0; eye < 2; eye++) {
          const measured = sample.pupils[eye]!
          const weight = measured.confidence ** 2 / Math.sqrt(sample.count)
          residuals.push(
            ...measured.center.map(
              (v, axis) =>
                (weight * (predicted[eye]![axis]! - v)) /
                (axis === 0
                  ? sample.frame.intrinsics.fx
                  : sample.frame.intrinsics.fy)
            )
          )
        }
      }
      return residuals
    })
    if (!fitted || fitted.rank !== values.length) {
      continue
    }
    const model = sphereFromParameters(fitted.parameters, screenAspect)
    // Score every supplied frame, including those skipped for optimization.
    // The long motion hold has its own gate so spatial frames cannot dilute it.
    const spatialPupilRms = pupilReprojectionError(model, input)
    const motionPupilRms = fixedHold.length
      ? pupilReprojectionError(
          model,
          fixedHold.map((s) => ({
            ...s,
            target: fitted.parameters.slice(17, 19) as Point,
          }))
        )
      : 0
    const boundParameters = fitted.parameters.flatMap((v, i) =>
      Math.min(v - bounds.minimum[i]!, bounds.maximum[i]! - v) <
      0.001 * (bounds.maximum[i]! - bounds.minimum[i]!)
        ? [SPHERE_PARAMETER_NAMES[i]!]
        : []
    )
    let status: IrSphereCalibrationDiagnostic["status"] = "accepted"
    if (spatialPupilRms > 1.5 || motionPupilRms > 1.5) {
      status = "pupil-mismatch"
    }
    if (boundParameters.length) {
      status = "parameter-limit"
    }
    const error = Math.hypot(spatialPupilRms, motionPupilRms)
    const candidate: IrSphereCalibrationDiagnostic = {
      status,
      pitchSpan,
      yawSpan,
      rank: fitted.rank,
      parameterCount: values.length,
      boundParameters,
      spatialPupilRms: Number.isFinite(spatialPupilRms)
        ? spatialPupilRms
        : undefined,
      motionPupilRms: Number.isFinite(motionPupilRms)
        ? motionPupilRms
        : undefined,
    }
    if (error < bestError || diagnostic.status === "unobservable-geometry") {
      diagnostic = candidate
      bestError = error
    }
    if (status === "accepted") {
      report?.(candidate)
      return model
    }
  }
  report?.(diagnostic)
  return null
}
