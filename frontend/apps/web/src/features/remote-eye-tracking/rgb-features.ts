import { pointDistance as distance } from "@/lib/tracking-math"
import { createRgbEyePatchPlan, sampleRgbEyePatch } from "./rgb-eye-patch"
import { RGB_EYE_INDICES } from "./rgb-eye-landmarks"
import {
  buildFacePerspectiveFeatures,
  MIN_FACE_SCALE,
} from "./face-perspective"
import type { Point } from "./remote-eye-tracking.types"
import type {
  RgbFaceGeometry,
  RgbEyelidHistory,
  RgbFaceInspection,
  RgbFaceInspectionOptions,
  RgbFaceResult,
  RgbPhysicalModel,
  RgbPhysicalPose,
  RgbPixels,
} from "./rgb-features.types"
export type {
  RgbFaceGeometry,
  RgbFaceInspection,
  RgbFaceResult,
  RgbPixels,
} from "./rgb-features.types"
/** Structural subset shared by MediaPipe results and deterministic geometry fixtures. */
export const RGB_FEATURE_COUNT = 29
const reject = (reason: string): RgbFaceInspection => ({ valid: false, reason })

function lidAtIris(lid: Point[]): number {
  let before: Point = [-Infinity, 0]
  let after: Point = [Infinity, 0]
  for (const point of lid) {
    if (point[0] <= 0 && point[0] > before[0]) {
      before = point
    }
    if (point[0] >= 0 && point[0] < after[0]) {
      after = point
    }
  }
  if (!Number.isFinite(before[0] + after[0])) {
    return NaN
  }
  if (before[0] === after[0]) {
    return before[1]
  }
  return (
    before[1] + (after[1] - before[1]) * (-before[0] / (after[0] - before[0]))
  )
}

/** Measure the opening at the iris in axes aligned to the eye corners. */
function visibleIrisOpening(
  landmarks: Point[],
  indices: (typeof RGB_EYE_INDICES)[number],
  along: Point,
  radius: number
): number {
  const center = landmarks[indices.iris]
  const project = (index: number): Point => {
    const [x, y] = landmarks[index]
    const dx = x - center[0]
    const dy = y - center[1]
    return [dx * along[0] + dy * along[1], dy * along[0] - dx * along[1]]
  }
  const [, u1, u2, , l2, l1] = indices.lids
  const [upper, lower] = indices.lidCenters
  const top = lidAtIris([...indices.corners, u1, upper, u2].map(project))
  const bottom = lidAtIris([...indices.corners, l1, lower, l2].map(project))
  // Iris landmarks can still be predicted behind a closed lid. Require space
  // on both sides of the center and measure the gap relative to the iris size.
  if (!(top <= -0.08 * radius && bottom >= 0.08 * radius)) {
    return 0
  }
  return (bottom - top) / radius
}

function eyelidMotion(
  history: RgbEyelidHistory,
  eye: number,
  aperture: number,
  irisY: number,
  timestamp: number,
  opening?: number
) {
  // Compare with a brief window of the same eye to distinguish closure from a
  // steady narrow opening. Old measurements expire when the gaze settles.
  const retained = (history[eye] ?? []).filter(
    (reading) =>
      reading.timestamp < timestamp &&
      timestamp - reading.timestamp <= (opening === undefined ? 160 : 750)
  )
  const recent = retained.filter(
    (reading) =>
      reading.timestamp < timestamp && timestamp - reading.timestamp <= 160
  )
  const current = { aperture, irisY, timestamp, opening }
  const reference = recent.reduce(
    (peak, reading) => (reading.aperture > peak.aperture ? reading : peak),
    current
  )
  history[eye] = [...retained, current]
  return {
    recentlyVisible: retained.some((reading) => (reading.opening ?? 0) >= 0.46),
    closing: aperture < 0.84 * reference.aperture,
    irisCovered:
      opening !== undefined &&
      opening <
        0.76 *
          recent.reduce(
            (peak, reading) => Math.max(peak, reading.opening ?? 0),
            opening
          ),
    downward: irisY - reference.irisY,
  }
}

/** No invalid observation carries features or cached landmarks from an earlier frame. */
export function inspectRgbFace(
  result: RgbFaceResult,
  width: number,
  height: number,
  {
    requireIris = true,
    allowPartialEyes = false,
    trackVisibleEyes = false,
    eyelidHistory,
    timestamp,
  }: RgbFaceInspectionOptions = {}
): RgbFaceInspection {
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) {
    return reject("invalid-frame")
  }
  if (result.faceLandmarks.length === 0) {
    return reject("face-not-found")
  }
  if (result.faceLandmarks.length !== 1) {
    return reject("multiple-faces")
  }
  const normalized = result.faceLandmarks[0]
  if (
    normalized.length < 478 ||
    normalized
      .slice(0, requireIris ? 478 : 468)
      .some((p) => !Number.isFinite(p.x + p.y + p.z))
  ) {
    return reject("invalid-landmarks")
  }
  const landmarks: Point[] = normalized.map((p) => [p.x * width, p.y * height])
  const blendshapes = result.faceBlendshapes[0]?.categories ?? []
  const eyes: RgbFaceGeometry["eyes"] = []
  const offsets: number[] = []
  const eyeReferences: Point[] = []
  const separateEyes = trackVisibleEyes && requireIris && !allowPartialEyes
  const visibleEyes: [boolean, boolean] = [true, true]
  const uncertainIris: [boolean, boolean] = [false, false]
  const eyeQuality: number[] = []
  const eyeReasons: string[] = []
  const irisOpenings: number[] = []
  const rapidClosure: boolean[] = []
  const recentlyVisible: boolean[] = []
  let quality = 1
  let closingDuringGlance = false
  let downwardIrises = 0
  for (const [eye, indices] of RGB_EYE_INDICES.entries()) {
    const a = landmarks[indices.corners[0]]
    const b = landmarks[indices.corners[1]]
    const center: Point = requireIris
      ? landmarks[indices.iris]
      : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const iris = requireIris
      ? landmarks.slice(indices.iris + 1, indices.iris + 5)
      : []
    const outside = [center, ...iris, a, b].some(
      ([x, y]) => x < 0 || x >= width || y < 0 || y >= height
    )
    if (outside && !separateEyes) {
      return reject("eyes-out-of-frame")
    }
    const eyeWidth = distance(a, b)
    const radius = requireIris
      ? iris.reduce((sum, p) => sum + distance(p, center), 0) / 4
      : eyeWidth * 0.12
    if (!separateEyes && (eyeWidth < 12 || radius < 2)) {
      return reject("eyes-too-small")
    }
    const [p1, p2, p3, p4, p5, p6] = indices.lids.map((i) => landmarks[i])
    const ear = (distance(p2, p6) + distance(p3, p5)) / (2 * distance(p1, p4))
    const dx = (b[0] - a[0]) / eyeWidth
    const dy = (b[1] - a[1]) / eyeWidth
    const ix = center[0] - (a[0] + b[0]) / 2
    const iy = center[1] - (a[1] + b[1]) / 2
    const irisX = (ix * dx + iy * dy) / eyeWidth
    const irisY = (-ix * dy + iy * dx) / eyeWidth
    if (separateEyes) {
      const blinkScore = blendshapes.find(
        (c) => c.categoryName === (eye === 0 ? "eyeBlinkRight" : "eyeBlinkLeft")
      )?.score
      const opening = visibleIrisOpening(landmarks, indices, [dx, dy], radius)
      irisOpenings.push(opening)
      const motion =
        eyelidHistory && timestamp !== undefined && Number.isFinite(ear + irisY)
          ? eyelidMotion(eyelidHistory, eye, ear, irisY, timestamp, opening)
          : null
      const movesDown = motion && motion.downward * eyeWidth > 0.25 * radius
      rapidClosure.push(
        Boolean(motion?.irisCovered && motion.closing && !movesDown)
      )
      recentlyVisible.push(Boolean(motion?.recentlyVisible))
      let reason = ""
      if (outside) {
        reason = "eyes-out-of-frame"
      } else if (eyeWidth < 12 || radius < 2) {
        reason = "eyes-too-small"
      } else if (
        !Number.isFinite(ear + irisX + irisY) ||
        Math.abs(irisX) >= 0.5
      ) {
        reason = "eye-obscured"
      } else if (
        (ear < 0.075 && opening < 0.46) ||
        ((blinkScore ?? 0) >= 0.5 && motion?.closing && !movesDown)
      ) {
        reason = "blink"
      } else if (opening < 0.46 && (ear < 0.15 || (blinkScore ?? 0) >= 0.5)) {
        reason = (blinkScore ?? 0) >= 0.5 ? "blink" : "iris-uncertain"
      }
      visibleEyes[eye] = !reason
      uncertainIris[eye] = !reason && (blinkScore ?? 0) > 0.85
      eyeReasons.push(reason)
      eyeQuality.push(
        Math.min(
          radius / 4,
          eyeWidth / 30,
          Math.max(ear / 0.3, Math.min(1, opening))
        )
      )
      offsets.push(
        Number.isFinite(irisX) ? irisX : 0,
        Number.isFinite(irisY) ? irisY : 0
      )
      eyes.push({
        center,
        radius,
        reticleRadius: eyeWidth / 2,
        apertureRatio: ear,
      })
      eyeReferences.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
      continue
    }
    if (requireIris && !allowPartialEyes && Math.abs(irisX) > 0.5) {
      return reject("eye-obscured")
    }
    const side = eye === 0 ? "Right" : "Left"
    const blinkScore = blendshapes.find(
      (category) => category.categoryName === `eyeBlink${side}`
    )?.score
    const estimatedOpen =
      blinkScore !== undefined &&
      Number.isFinite(blinkScore) &&
      blinkScore >= 0 &&
      blinkScore <= 0.5
    const modelBlink = !allowPartialEyes && (blinkScore ?? 0) > 0.5
    const minimumAperture = allowPartialEyes || estimatedOpen ? 0.08 : 0.2
    if (!Number.isFinite(ear)) {
      return reject("blink")
    }
    const motion =
      eyelidHistory &&
      timestamp !== undefined &&
      eyelidMotion(eyelidHistory, eye, ear, irisY, timestamp)
    // Downward gaze and foreshortening narrow the projected opening. Resolve
    // ambiguous RGB scores only with evidence local to the visible iris.
    // Facial IR uses its existing pupil-pixel checks and partial-eye policy.
    let lidQuality = ear / (allowPartialEyes ? 0.15 : 0.3)
    let visibleOpen = false
    const irisLowered = motion && motion.downward * eyeWidth > 0.25 * radius
    if (
      requireIris &&
      !allowPartialEyes &&
      blinkScore !== undefined &&
      blinkScore >= 0 &&
      blinkScore <= 0.85 &&
      (modelBlink || ear < 0.15 || irisLowered)
    ) {
      const opening = visibleIrisOpening(landmarks, indices, [dx, dy], radius)
      const lookDownScore = blendshapes.find(
        (category) => category.categoryName === `eyeLookDown${side}`
      )?.score
      const lookingDown = (lookDownScore ?? 0) >= 0.35
      // A downward glance moves the iris relative to the canthi as the lids
      // follow. A closing lid over a stationary iris still interrupts gaze.
      const irisMovedDown = lookingDown && irisLowered && opening >= 0.48
      if (irisMovedDown) {
        downwardIrises++
      }
      visibleOpen =
        opening >= (lookingDown ? 0.48 : 0.75) &&
        (!modelBlink || !motion || !motion.closing || Boolean(irisMovedDown))
      if (visibleOpen && modelBlink && motion && motion.closing) {
        closingDuringGlance = true
      }
      if (visibleOpen && (modelBlink || ear < 0.15)) {
        lidQuality = Math.max(lidQuality, opening)
      }
    }
    if (!visibleOpen && (modelBlink || ear < minimumAperture)) {
      return reject("blink")
    }
    offsets.push(irisX, irisY)
    eyes.push({
      center,
      radius,
      reticleRadius: eyeWidth / 2,
      ...(requireIris && !allowPartialEyes && { apertureRatio: ear }),
    })
    eyeReferences.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
    quality = Math.min(quality, radius / 4, eyeWidth / 30, lidQuality)
  }
  if (separateEyes && rapidClosure.every(Boolean)) {
    return reject("blink")
  }
  if (closingDuringGlance && downwardIrises !== 2) {
    return reject("blink")
  }
  const matrix = result.facialTransformationMatrixes[0]
  if (
    !matrix ||
    matrix.rows !== 4 ||
    matrix.columns !== 4 ||
    matrix.data.length !== 16 ||
    !matrix.data.every(Number.isFinite)
  ) {
    return reject("pose-unavailable")
  }
  // Native MediaPipe MatrixData is column-major (framework/formats/matrix_data.proto).
  // Remove column scale before extracting the reported Rz Ry Rx orientation.
  const scales = [0, 1, 2].map((c) =>
    Math.hypot(
      matrix.data[c * 4],
      matrix.data[c * 4 + 1],
      matrix.data[c * 4 + 2]
    )
  )
  if (scales.some((s) => s < 0.01)) {
    return reject("pose-unavailable")
  }
  const rotation = [0, 1, 2].map((r) =>
    [0, 1, 2].map((c) => matrix.data[c * 4 + r] / scales[c])
  )
  const [r0, r1, r2] = rotation
  const determinant =
    r0[0] * (r1[1] * r2[2] - r1[2] * r2[1]) -
    r0[1] * (r1[0] * r2[2] - r1[2] * r2[0]) +
    r0[2] * (r1[0] * r2[1] - r1[1] * r2[0])
  if (Math.abs(determinant - 1) > 0.15) {
    return reject("pose-unavailable")
  }
  const yaw = Math.asin(Math.max(-1, Math.min(1, -r2[0])))
  const pitch = Math.atan2(r2[1], r2[2])
  const roll = Math.atan2(r1[0], r0[0])
  // Reject severe foreshortening, for which iris position and appearance patches become unreliable.
  if (Math.abs(yaw) > 1 || Math.abs(pitch) > 0.8) {
    return reject("head-pose-too-extreme")
  }
  if (
    separateEyes &&
    visibleEyes[0] !== visibleEyes[1] &&
    eyeReasons.some(
      (reason) => reason === "blink" || reason === "iris-uncertain"
    )
  ) {
    const visible = visibleEyes[0] ? 0 : 1
    if (
      Math.max(Math.abs(yaw), Math.abs(pitch)) < 0.2 ||
      rapidClosure[visible] ||
      recentlyVisible[1 - visible] ||
      irisOpenings[1 - visible]! > 0 ||
      irisOpenings[visible]! < 0.48
    ) {
      return reject("blink")
    }
  }
  if (separateEyes && !visibleEyes.some(Boolean)) {
    const reason = eyeReasons.find((reason) => reason !== "blink")
    return reject(
      reason === "iris-uncertain" ? "eye-obscured" : (reason ?? "blink")
    )
  }
  if (
    !separateEyes &&
    requireIris &&
    !allowPartialEyes &&
    Math.abs(yaw) > 0.25
  ) {
    // A far-side iris may still be predicted behind the nose or lids. Only
    // reject a foreshortened eye when the lid contour also lacks visible iris.
    const far = eyes[0]!.reticleRadius! < eyes[1]!.reticleRadius! ? 0 : 1
    const eye = eyes[far]!
    const span = 2 * eye.reticleRadius!
    if (eye.reticleRadius! < 0.65 * eyes[1 - far]!.reticleRadius!) {
      const indices = RGB_EYE_INDICES[far]
      const [a, b] = indices.corners.map((i) => landmarks[i]!)
      if (
        visibleIrisOpening(
          landmarks,
          indices,
          [(b[0] - a[0]) / span, (b[1] - a[1]) / span],
          eye.radius
        ) < 0.48
      ) {
        return reject("eye-obscured")
      }
    }
  }
  const eyeCenter: Point = [
    (eyeReferences[0][0] + eyeReferences[1][0]) / 2,
    (eyeReferences[0][1] + eyeReferences[1][1]) / 2,
  ]
  const scale = distance(eyeReferences[0], eyeReferences[1]) / width
  if (scale < MIN_FACE_SCALE || !Number.isFinite(scale)) {
    return reject("eyes-too-small")
  }
  const facePoints = requireIris ? landmarks : landmarks.slice(0, 468)
  const xs = facePoints.map((p) => p[0])
  const ys = facePoints.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  const faceBox = {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  }
  if (faceBox.width <= 0 || faceBox.height <= 0) {
    return reject("invalid-landmarks")
  }
  return {
    valid: true,
    landmarks,
    normalizedLandmarks: normalized.map((p) => [p.x, p.y]),
    eyes,
    ...(separateEyes && {
      visibleEyes,
      uncertainIris,
      possibleBlink: eyeReasons.some(
        (reason) => reason === "blink" || reason === "iris-uncertain"
      ),
    }),
    irisOffsets: offsets as RgbFaceGeometry["irisOffsets"],
    faceBox,
    pose: {
      kind: "face",
      yaw,
      pitch,
      roll,
      x: eyeCenter[0] / width,
      y: eyeCenter[1] / height,
      scale,
    },
    rotation,
    // Native geometry is sR+t. Normalize translation by the same uniform scale
    // as rotation, so rigid models use a consistent canonical-face unit gauge.
    translation: matrix.data
      .slice(12, 15)
      .map((value) => value / (scales.reduce((sum, s) => sum + s, 0) / 3)) as [
      number,
      number,
      number,
    ],
    // BlazeGaze was trained with the upstream WebEyeTrack row-major interpretation.
    // Preserve that legacy input independently; never report it as native head pose.
    legacyModelRotation: [0, 1, 2].map((r) =>
      [0, 1, 2].map((c) => matrix.data[r * 4 + c])
    ),
    legacyModelScale: [0, 1, 2].reduce(
      (sum, c) =>
        sum +
        Math.hypot(matrix.data[c], matrix.data[4 + c], matrix.data[8 + c]) / 3,
      0
    ),
    quality: Math.max(
      0,
      Math.min(
        1,
        separateEyes
          ? Math.min(...eyeQuality.filter((_, eye) => visibleEyes[eye]))
          : quality
      )
    ),
  }
}
/** BlazeGaze predicts centered screen coordinates; preserve out-of-screen predictions for validation. */
export function modelPredictionToScreen(
  prediction: ArrayLike<number>
): Point | null {
  if (
    prediction.length !== 2 ||
    !Number.isFinite(prediction[0] + prediction[1])
  ) {
    return null
  }
  return [prediction[0] + 0.5, prediction[1] + 0.5]
}
/**
 * Shared pretrained appearance/iris/pose backbone with different camera geometry interactions.
 * Phone: varying handheld distance and roll; laptop: fixed camera with gaze/head-angle coupling.
 * Per-frame translation and scale remain explicit so calibration can mix poses at each target.
 */
export function buildRgbFeatures(
  mode: "mobile" | "webcam",
  geometry: RgbFaceGeometry,
  basePoint: Point | null
): number[] | null {
  if (!basePoint || !basePoint.every(Number.isFinite)) {
    return null
  }
  const perspective = buildFacePerspectiveFeatures({
    pose: geometry.pose,
    offsets: geometry.irisOffsets,
  })
  if (!perspective) {
    return null
  }
  const { yaw, pitch, roll, scale } = geometry.pose
  const gx = basePoint[0] - 0.5
  const gy = basePoint[1] - 0.5
  const x = geometry.pose.x - 0.5
  const y = geometry.pose.y - 0.5
  const [rx, ry, lx, ly] = geometry.irisOffsets
  const common = [
    gx,
    gy,
    rx,
    ry,
    lx,
    ly,
    yaw,
    pitch,
    roll,
    x,
    y,
    Math.log(scale),
  ]
  const interactions =
    mode === "mobile"
      ? [
          gx / scale,
          gy / scale,
          x / scale,
          y / scale,
          yaw / scale,
          pitch / scale,
          gx * roll,
          gy * roll,
        ]
      : [
          gx * yaw,
          gy * pitch,
          ((rx + lx) * yaw) / 2,
          ((ry + ly) * pitch) / 2,
          yaw * pitch,
          x * yaw,
          y * pitch,
          (roll * (rx + lx)) / 2,
        ]
  const features = [...common, ...interactions, ...perspective]
  return features.every(Number.isFinite) ? features : null
}
function dot(
  row: number[],
  horizontal: number,
  vertical: number,
  depth: number
) {
  return row[0] * horizontal + row[1] * vertical + row[2] * depth
}
const transpose = (m: number[][]) => m[0].map((_, i) => m.map((row) => row[i]))
function eulerMatrix(pitch: number, yaw: number, roll: number): number[][] {
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cr = Math.cos(roll)
  const sr = Math.sin(roll)
  return [
    [cr * cy, cr * sy * sp - sr * cp, cr * sy * cp + sr * sp],
    [sr * cy, sr * sy * sp + cr * cp, sr * sy * cp - cr * sp],
    [-sy, cy * sp, cy * cp],
  ]
}
/**
 * Model-compatible face reconstruction adapted from WebEyeTrack mathUtils.ts (MIT).
 * Assumed 60° projection, fx=fy=image width and 1.2cm iris diameter match upstream.
 * These approximate centimeters are model inputs, not measured camera-to-screen geometry.
 */
export function prepareBlazeGazeGeometry(
  geometry: RgbFaceGeometry,
  width: number,
  height: number,
  previous?: RgbPhysicalModel
): RgbPhysicalPose {
  const pixel = (index: number): Point => {
    const [horizontal, vertical] = geometry.landmarks[index]
    return [Math.floor(horizontal), Math.floor(vertical)]
  }
  const faceWidthCm =
    previous?.faceWidthCm ??
    (2.4 * distance(pixel(356), pixel(127))) /
      (distance(pixel(471), pixel(469)) + distance(pixel(476), pixel(474)))
  if (!(faceWidthCm > 0 && Number.isFinite(faceWidthCm))) {
    throw new Error("Invalid reconstructed face width")
  }
  const initialDepth =
    previous?.depth && previous.depth > 5 ? previous.depth : 60
  const f = 1 / Math.tan(Math.PI / 6)
  // Analytic inverse of upstream createPerspectiveMatrix at NDC z=-1, w=1.
  const a = (1 + 10000) / (1 - 10000)
  // Analytic inverse of upstream createPerspectiveMatrix at NDC z=-1, w=1.
  const b = 20000 / (1 - 10000)
  // Analytic inverse of upstream createPerspectiveMatrix at NDC z=-1, w=1.
  const homogeneousW = a / b + 1
  const relative = geometry.normalizedLandmarks.map(([u, v]) => [
    (-(2 * u - 1) * (width / height)) / f / homogeneousW,
    (1 - 2 * v) / f / homogeneousW,
  ])
  const [noseX, noseY] = relative[4]
  const span = Math.hypot(
    noseX - relative[356][0] - (noseX - relative[127][0]),
    noseY - relative[356][1] - (noseY - relative[127][1])
  )
  if (!(span > 0)) {
    throw new Error("Degenerate reconstructed face")
  }
  const legacy = geometry.legacyModelRotation
  const yaw = Math.asin(Math.max(-1, Math.min(1, -legacy[2][0])))
  const pitch = Math.atan2(legacy[2][1], legacy[2][2])
  const roll = Math.atan2(legacy[1][0], legacy[0][0])
  const rotation = eulerMatrix(-pitch, yaw, roll)
  const inverseRotation = transpose(rotation)
  const rotated = relative.map(([horizontal, vertical]) => {
    const localX = ((noseX - horizontal) / span) * faceWidthCm
    const localY = ((noseY - vertical) / span) * faceWidthCm
    const canonicalX = dot(inverseRotation[0], localX, localY, 0)
    const canonicalY = dot(inverseRotation[1], localX, localY, 0)
    const canonicalZ = dot(inverseRotation[2], localX, localY, 0)
    return [
      dot(rotation[0], canonicalX, canonicalY, canonicalZ) /
        geometry.legacyModelScale,
      dot(rotation[1], canonicalX, canonicalY, canonicalZ) /
        geometry.legacyModelScale,
      dot(rotation[2], canonicalX, canonicalY, canonicalZ) /
        geometry.legacyModelScale,
    ]
  })
  const detected = geometry.landmarks
  const initialTranslation = [
    ((detected[4][0] - Math.round(width / 2)) * initialDepth) / width,
    ((detected[4][1] - Math.round(height / 2)) * initialDepth) / width,
    initialDepth,
  ]
  const translation = [...initialTranslation]
  const center: Point = [0, 0]
  for (const point of detected) {
    center[0] += point[0] / detected.length
    center[1] += point[1] / detected.length
  }
  for (let iteration = 0; iteration < 10; iteration++) {
    let total = 0
    for (let index = 0; index < rotated.length; index++) {
      const point = rotated[index]
      const depth = point[2] + translation[2]
      if (!(depth > 0)) {
        throw new Error("Reconstructed face is behind the camera")
      }
      const projectedX = Math.round(
        (width * (point[0] + translation[0])) / depth + width / 2
      )
      const projectedY = Math.round(
        (width * (point[1] + translation[1])) / depth + height / 2
      )
      const dx = detected[index][0] - projectedX
      const dy = detected[index][1] - projectedY
      const radialDot =
        dx * (center[0] - projectedX) + dy * (center[1] - projectedY)
      total += (radialDot < 0 ? -1 : 1) * Math.hypot(dx, dy)
    }
    const radial = total / rotated.length
    const delta = Math.max(-5, Math.min(5, 0.1 * radial))
    if (Math.abs(delta) < 0.25) {
      break
    }
    const nextDepth = translation[2] + delta
    if (!(nextDepth > 5)) {
      break
    }
    translation[0] = (initialTranslation[0] * nextDepth) / initialDepth
    translation[1] = (initialTranslation[1] * nextDepth) / initialDepth
    translation[2] = nextDepth
  }
  const faceOrigin: [number, number, number] = [0, 0, 0]
  for (const index of [33, 133, 362, 263]) {
    for (const axis of [0, 1, 2]) {
      faceOrigin[axis] += (rotated[index][axis] + translation[axis]) / 4
    }
  }
  // This is a head orientation input to BlazeGaze, not an ocular or optical-axis gaze ray.
  const x = Math.cos(-pitch) * Math.sin(yaw)
  // This is a head orientation input to BlazeGaze, not an ocular or optical-axis gaze ray.
  const y = Math.sin(-pitch)
  const headVector: [number, number, number] = [
    Math.cos(roll) * x - Math.sin(roll) * y,
    Math.sin(roll) * x + Math.cos(roll) * y,
    -Math.cos(-pitch) * Math.cos(yaw),
  ]
  if (![...faceOrigin, ...headVector].every(Number.isFinite)) {
    throw new Error("Invalid model geometry")
  }
  return { headVector, faceOrigin, faceWidthCm }
}
/**
 * Adapted from WebEyeTrack obtainEyePatch (MIT; see research/WebEyeTrack-NOTICE.md).
 * Keeps the existing full-frame API while sharing the bounded readback sampler.
 */
export function extractRgbEyePatch(
  frame: RgbPixels,
  landmarks: Point[]
): RgbPixels {
  const patch = sampleRgbEyePatch(
    frame,
    createRgbEyePatchPlan(frame.width, frame.height, landmarks)
  )
  if (!patch) {
    throw new Error("Eye patch is outside the camera frame")
  }
  return patch
}
