import type { Point } from "../eye-tracking/eye-tracking.types"
import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import type { CV } from "../eye-tracking/opencv.types"
import type {
  Candidate,
  Ellipse,
  MarkerImage,
  MarkerObservation,
  ScreenMarkerCV,
  ScreenMarkerDetector,
  ScreenMarkerPlacement,
  ScreenSurfaceGaze,
  ScreenSurfaceLayout,
  ScreenSurfaceMarker,
  ScreenSurfaceObservation,
  ScreenSurfaceTransform,
  ScreenViewport,
  TimedScreenPoint,
} from "./marker-detector.types"
import type { GazeMeasurement, SceneObservation } from "./scene.types"
export type { MarkerImage, MarkerObservation } from "./marker-detector.types"
/** Broad bands survive blur; the red fixation dot stays inside the black disc. */
export function markerSvg(): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="120mm" viewBox="0 0 100 100"><rect width="100" height="100" fill="white"/><circle cx="50" cy="50" r="42" fill="black"/><circle cx="50" cy="50" r="26" fill="white"/><circle cx="50" cy="50" r="11" fill="black"/><circle cx="50" cy="50" r="1.5" fill="#e11d48"/></svg>'
}

// Four 3×3 patterns with distinct rotations and reflections, tested at small
// image sizes in dim and overexposed scene frames.
const SCREEN_MARKER_CODES = [
  ["001", "000", "111"],
  ["000", "011", "111"],
  ["001", "111", "110"],
  ["000", "101", "001"],
] as const
const SCREEN_MARKER_CODE_SIZE = 3
const SCREEN_MARKER_GRID = SCREEN_MARKER_CODE_SIZE + 4
const SCREEN_MARKER_CELLS = SCREEN_MARKER_CODES.map((rows) => [
  "00000",
  ...rows.map((row) => `0${row}0`),
  "00000",
])
export const DEFAULT_SCREEN_MARKER_BRIGHTNESS = 222
const MIN_SCREEN_MARKER_BRIGHTNESS = 126
const MAX_SCREEN_MARKER_BRIGHTNESS = 238
const EXPOSURE_SETTLE_MS = 650
const EXPOSURE_CONFIRM_MS = 220
const MISSING_MARKER_MS = 1600
const EXPOSURE_TRIAL_MS = 1250
export const SCREEN_SURFACE_MAX_AGE_MS = 250
export const SCREEN_SURFACE_HISTORY_MS = SCREEN_SURFACE_MAX_AGE_MS + 500
export const MIN_SCREEN_MARKERS = 3
// Different workers may skip different frames. Limit fallback to nearby capture times.
const SCREEN_GAZE_PAIR_SKEW_MS = 45
const MAX_SCREEN_CORNER_ERROR = 0.025

export function screenMarkerCells(id: number): readonly string[] {
  return SCREEN_MARKER_CELLS[id] ?? []
}

export function screenMarkerSvg(id: number): string {
  const pixels = screenMarkerCells(id)
    .flatMap((row, y) =>
      Array.from(row, (cell, x) =>
        cell === "0" ? `M${x + 1} ${y + 1}h1v1h-1z` : ""
      )
    )
    .join("")
  const grid = SCREEN_MARKER_GRID
  const gray = DEFAULT_SCREEN_MARKER_BRIGHTNESS.toString(16).repeat(3)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="70" height="70" viewBox="0 0 ${grid} ${grid}" shape-rendering="crispEdges"><rect width="${grid}" height="${grid}" fill="#${gray}"/><path d="${pixels}" fill="black"/></svg>`
}

export function screenMarkerLayout({
  width,
  height,
}: ScreenViewport): ScreenMarkerPlacement[] {
  if (
    ![width, height].every(
      (value) => Number.isFinite(value) && value >= 64 && value <= 16384
    )
  ) {
    return []
  }
  const maxSize = Math.min(140, Math.min(width, height) * 0.2)
  const size = Math.floor(maxSize / SCREEN_MARKER_GRID) * SCREEN_MARKER_GRID
  const quiet = size / SCREEN_MARKER_GRID
  const inset = Math.max(4, quiet)
  const bottomInset = Math.max(inset, Math.ceil(size / 2))
  return SCREEN_MARKER_CODES.map((_, id) => {
    const left = id === 1 || id === 2 ? width - size - inset : inset
    const top = id >= 2 ? height - size - bottomInset : inset
    const x0 = (left + quiet) / width
    const x1 = (left + size - quiet) / width
    const y0 = (top + quiet) / height
    const y1 = (top + size - quiet) / height
    return {
      id,
      size,
      left,
      top,
      corners: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
    }
  })
}

function createScreenMarkerDictionary(
  cv: ScreenMarkerCV,
  correctionBits: number
) {
  const codeSize = SCREEN_MARKER_CODE_SIZE
  const bytesPerCode = Math.ceil((codeSize * codeSize) / 8)
  // OpenCV stores each code as four packed rotations in one row.
  const bytes = new cv.Mat(SCREEN_MARKER_CODES.length, bytesPerCode, cv.CV_8UC4)
  try {
    const dictionary = new cv.aruco_Dictionary(bytes, codeSize, correctionBits)
    try {
      for (const [id, code] of SCREEN_MARKER_CODES.entries()) {
        const bits = cv.matFromArray(
          codeSize,
          codeSize,
          cv.CV_8UC1,
          Array.from(code.join(""), Number)
        )
        try {
          const row = cv.aruco_Dictionary.getByteListFromBits(dictionary, bits)
          try {
            bytes.data.set(row.data, id * bytesPerCode * 4)
          } finally {
            row.delete()
          }
        } finally {
          bits.delete()
        }
      }
      return dictionary
    } catch (error) {
      dictionary.delete()
      throw error
    }
  } finally {
    bytes.delete()
  }
}

function createScreenMarkerDetector(aruco: ScreenMarkerCV, recover = false) {
  const dictionary = createScreenMarkerDictionary(aruco, recover ? 1 : 0)
  const parameters = new aruco.aruco_DetectorParameters()
  const refine = new aruco.aruco_RefineParameters(10, 3, true)
  try {
    parameters.cornerRefinementMethod = recover
      ? aruco.CORNER_REFINE_CONTOUR
      : aruco.CORNER_REFINE_SUBPIX
    // Screen glare can wash out the black border and bleed across cell edges.
    parameters.adaptiveThreshWinSizeMax = 43
    parameters.adaptiveThreshWinSizeStep = 4
    parameters.adaptiveThreshConstant = 3
    parameters.perspectiveRemovePixelPerCell = 8
    parameters.perspectiveRemoveIgnoredMarginPerCell = 0.3
    parameters.polygonalApproxAccuracyRate = 0.05
    if (recover) {
      parameters.errorCorrectionRate = 1
      parameters.validBitIdThreshold = 0.55
    }
    return new aruco.aruco_ArucoDetector(dictionary, parameters, refine)
  } finally {
    dictionary.delete()
    parameters.delete()
    refine.delete()
  }
}

function hasDistinctScreenMarkers(markers: ScreenSurfaceMarker[]) {
  return (
    markers.length >= MIN_SCREEN_MARKERS &&
    new Set(markers.map(({ id }) => id)).size === markers.length
  )
}

function screenMarkerExposureDirection(
  image: MarkerImage,
  { id, corners }: ScreenSurfaceMarker
): number {
  const [tl, tr, br, bl] = corners
  const cells = screenMarkerCells(id)
  const dark: number[] = []
  const light: number[] = []
  for (const [row, bits] of cells.entries()) {
    for (const [column, bit] of Array.from(bits).entries()) {
      const u = (column + 0.5) / cells.length
      const v = (row + 0.5) / cells.length
      // Sample the center of each known cell, away from the blurred edges.
      const x = Math.round(
        image.width *
          ((tl[0] * (1 - u) + tr[0] * u) * (1 - v) +
            (bl[0] * (1 - u) + br[0] * u) * v)
      )
      const y = Math.round(
        image.height *
          ((tl[1] * (1 - u) + tr[1] * u) * (1 - v) +
            (bl[1] * (1 - u) + br[1] * u) * v)
      )
      if (x < 0 || x >= image.width || y < 0 || y >= image.height) {
        continue
      }
      const offset = (y * image.width + x) * 4
      const value =
        image.data[offset] * 0.299 +
        image.data[offset + 1] * 0.587 +
        image.data[offset + 2] * 0.114
      const samples = bit === "0" ? dark : light
      samples.push(value)
    }
  }
  if (dark.length < 5 || light.length < 2) {
    return 0
  }
  const median = (values: number[]) =>
    values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
  const white = median(light)
  const contrast = white - median(dark)
  if (white >= 246 || (white >= 225 && contrast < 75)) {
    return -1
  }
  if (white < 152 && contrast < 95) {
    return 1
  }
  return 0
}

class ScreenMarkerExposure {
  level = DEFAULT_SCREEN_MARKER_BRIGHTNESS
  private changedAt = -Infinity
  private request = { direction: 0, since: 0 }
  private seenSince: number | null = null
  private missingSince: number | null = null
  private canTryDimmer = true
  private trialLevel: number | null = null

  update(timestamp: number, direction: number | null) {
    if (direction === null) {
      this.seenSince = null
      this.request.direction = 0
      this.missingSince ??= timestamp
      if (this.trialLevel !== null) {
        if (timestamp - this.changedAt >= EXPOSURE_TRIAL_MS) {
          this.setLevel(this.trialLevel, timestamp)
          this.trialLevel = null
        }
      } else if (
        this.canTryDimmer &&
        this.level > MIN_SCREEN_MARKER_BRIGHTNESS &&
        timestamp - this.missingSince >= MISSING_MARKER_MS
      ) {
        // Try once while the card is unreadable. This never supplies geometry.
        this.canTryDimmer = false
        this.trialLevel = this.level
        this.setLevel(this.level - 48, timestamp)
      }
      return
    }

    if (timestamp - this.changedAt < EXPOSURE_SETTLE_MS) {
      return
    }
    this.trialLevel = null
    this.missingSince = null
    this.seenSince ??= timestamp
    if (timestamp - this.seenSince >= MISSING_MARKER_MS) {
      this.canTryDimmer = true
    }
    if (direction !== this.request.direction) {
      this.request = { direction, since: timestamp }
    } else if (
      direction &&
      timestamp - this.request.since >= EXPOSURE_CONFIRM_MS
    ) {
      this.setLevel(this.level + direction * 16, timestamp)
      this.request.direction = 0
    }
  }

  private setLevel(level: number, timestamp: number) {
    this.level = Math.max(
      MIN_SCREEN_MARKER_BRIGHTNESS,
      Math.min(MAX_SCREEN_MARKER_BRIGHTNESS, level)
    )
    this.changedAt = timestamp
  }
}

export class ScreenSurfaceDetector {
  private detector: ScreenMarkerDetector
  private recoveryDetector: ScreenMarkerDetector | null = null
  private mirrored = false
  private observation: SceneObservation | null = null
  private exposure = SCREEN_MARKER_CODES.map(() => new ScreenMarkerExposure())
  constructor(private cv: CV) {
    this.detector = createScreenMarkerDetector(cv as ScreenMarkerCV)
  }

  detect(
    image: MarkerImage,
    scene: SceneObservation
  ): ScreenSurfaceObservation {
    const { cv } = this
    const rgba = cv.matFromImageData(image)
    const gray = new cv.Mat()
    const reflection = new cv.Mat()
    const alternate = new cv.Mat()
    const detect = (
      pixels: typeof gray,
      mirrored: boolean,
      detector: ScreenMarkerDetector
    ) => {
      const ids = new cv.Mat()
      const corners = new cv.MatVector()
      const rejected = new cv.MatVector()
      const markers: ScreenSurfaceMarker[] = []
      try {
        detector.detectMarkers(pixels, corners, ids, rejected)
        for (const [index, id] of ids.data32S.entries()) {
          const tag = corners.get(index)
          try {
            if (tag.data32F.length === 8) {
              const points = [0, 2, 4, 6].map((i): Point => {
                const x = mirrored
                  ? image.width - 1 - tag.data32F[i]
                  : tag.data32F[i]
                return [x / image.width, tag.data32F[i + 1] / image.height]
              })
              markers.push({ id, corners: points })
            }
          } finally {
            tag.delete()
          }
        }
      } finally {
        ids.delete()
        corners.delete()
        rejected.delete()
      }
      return markers
    }
    const detectOrientation = (
      pixels: typeof gray,
      detector = this.detector
    ) => {
      if (this.mirrored) {
        cv.flip(pixels, reflection, 1)
      }
      const preferred = this.mirrored ? reflection : pixels
      const first = detect(preferred, this.mirrored, detector)
      if (hasDistinctScreenMarkers(first)) {
        return first
      }
      if (!this.mirrored) {
        cv.flip(pixels, reflection, 1)
      }
      const second = detect(
        this.mirrored ? pixels : reflection,
        !this.mirrored,
        detector
      )
      if (hasDistinctScreenMarkers(second)) {
        if (detector === this.detector) {
          this.mirrored = !this.mirrored
        }
        return second
      }
      return second.length > first.length ? second : first
    }
    try {
      cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)
      const luminance = detectOrientation(gray)
      if (hasDistinctScreenMarkers(luminance)) {
        return this.screenObservation(image, scene, luminance)
      }
      // Blue glare in a headset image can leave more contrast in the red channel.
      alternate.create(image.height, image.width, cv.CV_8UC1)
      const red = alternate.data
      for (let i = 0; i < red.length; i++) {
        red[i] = image.data[i * 4]
      }
      const redMarkers = detectOrientation(alternate)
      if (hasDistinctScreenMarkers(redMarkers)) {
        return this.screenObservation(image, scene, redMarkers)
      }
      // Recover edges softened by bloom. The small dictionary's fallback
      // accepts one uncertain bit; the screen fit still requires three IDs
      // to agree on the same plane.
      this.recoveryDetector ??= createScreenMarkerDetector(
        cv as ScreenMarkerCV,
        true
      )
      cv.GaussianBlur(gray, alternate, new cv.Size(7, 7), 1.7)
      cv.addWeighted(gray, 4, alternate, -3, 0, alternate)
      const recovered = detectOrientation(alternate, this.recoveryDetector)
      if (hasDistinctScreenMarkers(recovered)) {
        return this.screenObservation(image, scene, recovered)
      }
      return this.screenObservation(
        image,
        scene,
        redMarkers.length > luminance.length ? redMarkers : luminance
      )
    } finally {
      rgba.delete()
      gray.delete()
      reflection.delete()
      alternate.delete()
    }
  }

  private screenObservation(
    image: MarkerImage,
    scene: SceneObservation,
    markers: ScreenSurfaceMarker[]
  ): ScreenSurfaceObservation {
    if (this.observation && this.observation.generation !== scene.generation) {
      this.exposure = SCREEN_MARKER_CODES.map(() => new ScreenMarkerExposure())
      this.observation = null
    }
    if (!this.observation || scene.timestamp > this.observation.timestamp) {
      this.observation = scene
      for (const [id, exposure] of this.exposure.entries()) {
        const marker = markers.find((marker) => marker.id === id)
        exposure.update(
          scene.timestamp,
          marker ? screenMarkerExposureDirection(image, marker) : null
        )
      }
    }
    return { scene, markers, brightness: this.exposure.map(({ level }) => level) }
  }

  dispose() {
    this.detector.delete()
    this.recoveryDetector?.delete()
  }
}

function correctScreenPoint(
  [x, y]: Point,
  radial: number,
  [sx, sy]: Point
): Point {
  const dx = x - 0.5
  const dy = y - 0.5
  const divisor = 1 + radial * ((dx * sx) ** 2 + (dy * sy) ** 2)
  return [0.5 + dx / divisor, 0.5 + dy / divisor]
}

function projectSurfacePoint(mapping: number[], [x, y]: Point): Point | null {
  const [a, b, c, d, e, f, g, h] = mapping
  const denominator = 1 + g * x + h * y
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-6) {
    return null
  }
  const point: Point = [
    (a * x + b * y + c) / denominator,
    (d * x + e * y + f) / denominator,
  ]
  return point.every(Number.isFinite) ? point : null
}

export function fitScreenSurface(
  markers: ScreenSurfaceMarker[],
  viewport: ScreenViewport,
  sceneSize?: ScreenViewport
): ScreenSurfaceTransform | null {
  const layout = screenMarkerLayout(viewport)
  const ids = new Set(markers.map((marker) => marker.id))
  if (
    markers.length < MIN_SCREEN_MARKERS ||
    markers.length > SCREEN_MARKER_CODES.length ||
    ids.size !== markers.length ||
    !layout.length
  ) {
    return null
  }
  const longest = sceneSize ? Math.max(sceneSize.width, sceneSize.height) : 0
  const imageScale: Point =
    sceneSize && longest > 0
      ? [sceneSize.width / longest, sceneSize.height / longest]
      : [1, 1]
  const planar = fitScreenMarkerCorners(markers, layout, imageScale)
  if (
    sceneSize &&
    markers.length === SCREEN_MARKER_CODES.length &&
    planar &&
    planar.rms > 0.005
  ) {
    // Require all four cards and a substantial reduction in corner error
    // before using a bounded radial correction between them.
    let best = planar
    for (const radial of [-1.2, -0.9, -0.6, -0.3, 0.3, 0.6, 0.9, 1.2]) {
      const candidate = fitScreenMarkerCorners(
        markers,
        layout,
        imageScale,
        radial
      )
      if (candidate && candidate.rms < best.rms) {
        best = candidate
      }
    }
    if (
      best.rms < planar.rms * 0.5 &&
      best.maxError < MAX_SCREEN_CORNER_ERROR / 2
    ) {
      return best
    }
  }
  if (planar && planar.maxError < MAX_SCREEN_CORNER_ERROR) {
    return planar
  }
  if (markers.length === MIN_SCREEN_MARKERS) {
    return null
  }
  // A fourth, inconsistent detection should only be discarded when exactly
  // one three-card fit meets a tighter corner error limit.
  const alternatives = markers
    .map((_, omitted) =>
      fitScreenMarkerCorners(
        markers.filter((_, index) => index !== omitted),
        layout,
        imageScale
      )
    )
    .filter(
      (candidate) =>
        candidate !== null && candidate.maxError < MAX_SCREEN_CORNER_ERROR / 2
    )
  return alternatives.length === 1 ? alternatives[0] : null
}

function fitScreenMarkerCorners(
  markers: ScreenSurfaceMarker[],
  layout: ScreenMarkerPlacement[],
  imageScale: Point,
  radial = 0
): ScreenSurfaceTransform | null {
  const imagePoints: Point[] = []
  const screenPoints: Point[] = []
  for (const { id, corners } of markers) {
    const tag = layout.find((placement) => placement.id === id)
    if (
      !tag ||
      corners.length !== 4 ||
      !corners.every((point) => point.every(Number.isFinite))
    ) {
      return null
    }
    imagePoints.push(
      ...corners.map((corner) => correctScreenPoint(corner, radial, imageScale))
    )
    screenPoints.push(...tag.corners)
  }
  const rows: number[][] = []
  const targets: Point[] = []
  for (const [index, [x, y]] of imagePoints.entries()) {
    const [u, v] = screenPoints[index]
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y])
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y])
    targets.push([u, 0], [v, 0])
  }
  const mapping = fitScreenCoordinates(rows, targets)?.[0]
  if (!mapping) {
    return null
  }
  const errors = imagePoints.map((point, index) => {
    const projected = projectSurfacePoint(mapping, point)
    const [u, v] = screenPoints[index]
    return projected ? Math.hypot(projected[0] - u, projected[1] - v) : Infinity
  })
  return {
    coefficients: mapping,
    radial,
    imageScale,
    rms: Math.sqrt(
      errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length
    ),
    maxError: Math.max(...errors),
  }
}

export function matchScreenGaze(
  history: ScreenSurfaceObservation[],
  layout: ScreenSurfaceLayout,
  trace: GazeMeasurement[],
  delayMs = 0
): ScreenSurfaceGaze | null {
  const latest = trace.at(-1)
  const lastSurface = history.at(-1)
  if (!latest || !lastSurface) {
    return null
  }
  const now = Math.max(latest.timestamp, lastSurface.scene.timestamp)
  const fresh = history.filter(
    ({ scene }) =>
      scene.generation === lastSurface.scene.generation &&
      scene.timestamp >= layout.since &&
      now <= scene.timestamp + SCREEN_SURFACE_MAX_AGE_MS + Math.max(0, -delayMs)
  )
  const fits = new Map<
    ScreenSurfaceObservation,
    ScreenSurfaceTransform | null
  >()
  for (let index = trace.length - 1; index >= 0; index--) {
    const gaze = trace[index]
    if (now - gaze.timestamp > SCREEN_SURFACE_MAX_AGE_MS) {
      break
    }
    if (!gaze.valid && !gaze.preview) {
      if (gaze.position) {
        break
      }
      continue
    }
    if (
      !gaze.position ||
      gaze.sceneTimestamp === null ||
      gaze.sceneTimestamp < layout.since
    ) {
      continue
    }
    const time =
      gaze.eyeTimestamp === null
        ? gaze.sceneTimestamp
        : gaze.eyeTimestamp + delayMs
    if (time < layout.since) {
      continue
    }
    const nearby = fresh
      .filter(({ scene }) =>
        gaze.eyeTimestamp === null
          ? scene.id === gaze.sceneId && scene.timestamp === gaze.sceneTimestamp
          : Math.abs(scene.timestamp - time) <= SCREEN_GAZE_PAIR_SKEW_MS
      )
      .sort(
        (a, b) =>
          Math.abs(a.scene.timestamp - time) -
          Math.abs(b.scene.timestamp - time)
      )
    let before: TimedScreenPoint | undefined
    let after: TimedScreenPoint | undefined
    for (const surface of nearby) {
      const t = surface.scene.timestamp
      if ((before && t <= time) || (after && t >= time)) {
        continue
      }
      if (!fits.has(surface)) {
        fits.set(
          surface,
          fitScreenSurface(surface.markers, layout, surface.scene)
        )
      }
      const fit = fits.get(surface)
      const point =
        fit &&
        projectSurfacePoint(
          fit.coefficients,
          correctScreenPoint(gaze.position, fit.radial, fit.imageScale)
        )
      if (!point) {
        continue
      }
      if (t <= time) {
        before = { time: t, point }
      }
      if (t >= time) {
        after = { time: t, point }
      }
      if (before && after) {
        break
      }
    }
    const nearest = before ?? after
    if (!nearest) {
      continue
    }
    let point = nearest.point
    // Interpolate the two projections of the same eye sample to its capture time.
    if (before && after && after.time > before.time) {
      const weight = (time - before.time) / (after.time - before.time)
      point = [
        before.point[0] + weight * (after.point[0] - before.point[0]),
        before.point[1] + weight * (after.point[1] - before.point[1]),
      ]
    }
    if (!point.every((value) => value >= 0 && value <= 1)) {
      return null
    }
    return {
      point,
      timestamp: gaze.timestamp,
      expiresAt: Math.min(
        gaze.timestamp + SCREEN_SURFACE_MAX_AGE_MS,
        nearest.time + SCREEN_SURFACE_MAX_AGE_MS + Math.max(0, -delayMs)
      ),
    }
  }
  return null
}
const area = (e: Ellipse) => Math.PI * e.rx * e.ry
function pixel(e: Ellipse, radius: number, angle: number): Point {
  const x = e.rx * radius * Math.cos(angle)
  const y = e.ry * radius * Math.sin(angle)
  return [
    e.x + x * Math.cos(e.angle) - y * Math.sin(e.angle),
    e.y + x * Math.sin(e.angle) + y * Math.cos(e.angle),
  ]
}
/** Nested ellipse geometry plus local contrast, following the circle-marker
 * approach used by Pupil Core. Every result is measured from this frame only.
 * https://github.com/pupil-labs/pupil/blob/master/pupil_src/shared_modules/circle_detector.py
 */
export class MarkerDetector {
  private cv: CV
  private source = ""
  private referenceArea: number | null = null
  constructor(cv: CV) {
    this.cv = cv
  }
  detect(image: MarkerImage, scene: SceneObservation): MarkerObservation {
    const { cv } = this
    const { width, height, data } = image
    const source = `${scene.generation}:${width}:${height}`
    if (source !== this.source) {
      this.source = source
      this.referenceArea = null
    }
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      data.length !== width * height * 4
    ) {
      throw new Error("The scene camera returned unreadable marker pixels.")
    }
    const missing = (reason: string): MarkerObservation => ({
      scene,
      position: null,
      corners: [],
      reason,
    })
    const rgba = cv.matFromImageData(image)
    const gray = new cv.Mat()
    const smooth = new cv.Mat()
    const binary = new cv.Mat()
    const candidates: Candidate[] = []
    try {
      cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY)
      cv.GaussianBlur(gray, smooth, new cv.Size(3, 3), 0.7)
      // Global histogram handles exposure changes; local thresholds also handle
      // brightness gradients and a bright display in a dark camera image.
      for (const threshold of [null, 8, 3]) {
        if (threshold === null) {
          cv.threshold(
            smooth,
            binary,
            0,
            255,
            cv.THRESH_BINARY_INV | cv.THRESH_OTSU
          )
        } else {
          cv.adaptiveThreshold(
            smooth,
            binary,
            255,
            cv.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv.THRESH_BINARY_INV,
            61,
            threshold
          )
        }
        for (const candidate of this.findCandidates(
          binary,
          smooth,
          width,
          height
        )) {
          const duplicate = candidates.findIndex(
            ({ center, outer }) =>
              Math.hypot(
                center[0] - candidate.center[0],
                center[1] - candidate.center[1]
              ) <
              Math.min(outer.rx, outer.ry) * 0.25
          )
          if (duplicate < 0) {
            candidates.push(candidate)
          } else if (candidate.quality > candidates[duplicate].quality) {
            candidates[duplicate] = candidate
          }
        }
      }
    } finally {
      rgba.delete()
      gray.delete()
      smooth.delete()
      binary.delete()
    }
    candidates.sort((a, b) => area(b.outer) - area(a.outer))
    if (!candidates.length) {
      return missing("Marker not clear. Increase its size or reduce glare.")
    }
    // The same screen's camera preview can contain a miniature copy. Accept a
    // clearly dominant reference, but never silently choose between peers.
    if (
      candidates[1] &&
      area(candidates[0].outer) < 4 * area(candidates[1].outer)
    ) {
      return missing("Keep one large marker in view.")
    }
    const { outer, center } = candidates[0]
    const currentArea = area(outer)
    // A miniature monitor copy must not take over when the physical reference
    // is lost. Gradual distance/angle changes remain measurable; an abrupt
    // large shrink requires bringing the primary reference back into view.
    if (this.referenceArea !== null && currentArea < this.referenceArea * 0.4) {
      return missing(
        "Primary marker lost. Bring the large marker back into view."
      )
    }
    this.referenceArea = currentArea
    const corners = Array.from({ length: 32 }, (_, index): Point => {
      const [x, y] = pixel(outer, 1, (index * Math.PI) / 16)
      return [x / width, y / height]
    })
    return { scene, position: [center[0] / width, center[1] / height], corners }
  }
  private findCandidates(
    binary: InstanceType<CV["Mat"]>,
    gray: InstanceType<CV["Mat"]>,
    width: number,
    height: number
  ): Candidate[] {
    const { cv } = this
    const contours = new cv.MatVector()
    const hierarchy = new cv.Mat()
    const candidates: Candidate[] = []
    const fitted = new Map<number, Ellipse | null>()
    try {
      cv.findContours(
        binary,
        contours,
        hierarchy,
        cv.RETR_TREE,
        cv.CHAIN_APPROX_NONE
      )
      const fit = (index: number): Ellipse | null => {
        if (fitted.has(index)) {
          return fitted.get(index)!
        }
        const contour = contours.get(index)
        let result: Ellipse | null = null
        try {
          if (contour.rows < 5 || Math.abs(cv.contourArea(contour)) < 18) {
            return null
          }
          const ellipse = cv.fitEllipse(contour)
          const e: Ellipse = {
            x: ellipse.center.x,
            y: ellipse.center.y,
            rx: ellipse.size.width / 2,
            ry: ellipse.size.height / 2,
            angle: (ellipse.angle * Math.PI) / 180,
            error: 0,
          }
          if (
            ![e.x, e.y, e.rx, e.ry, e.angle].every(Number.isFinite) ||
            Math.min(e.rx, e.ry) < 2 ||
            Math.min(e.rx, e.ry) / Math.max(e.rx, e.ry) < 0.25
          ) {
            return null
          }
          const fill = Math.abs(cv.contourArea(contour)) / area(e)
          if (fill < 0.8 || fill > 1.2) {
            return null
          }
          const cos = Math.cos(e.angle)
          const sin = Math.sin(e.angle)
          for (let i = 0; i < contour.data32S.length; i += 2) {
            const dx = contour.data32S[i] - e.x
            const dy = contour.data32S[i + 1] - e.y
            e.error += Math.abs(
              Math.hypot(
                (dx * cos + dy * sin) / e.rx,
                (-dx * sin + dy * cos) / e.ry
              ) - 1
            )
          }
          e.error /= contour.rows
          if (e.error <= 0.08) {
            result = e
          }
          return result
        } finally {
          contour.delete()
          fitted.set(index, result)
        }
      }
      // Only immediate contour children are eligible: a ring, its white hole,
      // then a black disc. This rejects ordinary circles and disconnected blobs.
      for (let index = 0; index < contours.size(); index++) {
        const holeIndex = hierarchy.data32S[index * 4 + 2]
        if (holeIndex < 0) {
          continue
        }
        const dotIndex = hierarchy.data32S[holeIndex * 4 + 2]
        if (dotIndex < 0) {
          continue
        }
        const outer = fit(index)
        const hole = fit(holeIndex)
        const dot = fit(dotIndex)
        if (!outer || !hole || !dot || Math.min(outer.rx, outer.ry) < 14) {
          continue
        }
        const holeRatio = Math.sqrt(area(hole) / area(outer))
        const dotRatio = Math.sqrt(area(dot) / area(outer))
        if (
          holeRatio < 0.5 ||
          holeRatio > 0.77 ||
          dotRatio < 0.18 ||
          dotRatio > 0.37
        ) {
          continue
        }
        const distance = (e: Ellipse) =>
          Math.hypot(e.x - outer.x, e.y - outer.y)
        // Perspective shifts the fitted centers of concentric physical circles.
        // The small central disc shifts least; do not force identical centers.
        if (
          distance(hole) > Math.min(outer.rx, outer.ry) * 0.3 ||
          distance(dot) > Math.min(outer.rx, outer.ry) * 0.35
        ) {
          continue
        }
        let valid = 0
        let contrast = 0
        for (let sample = 0; sample < 24; sample++) {
          const angle = (sample * Math.PI) / 12
          const read = (ellipse: Ellipse, radius: number) => {
            const [x, y] = pixel(ellipse, radius, angle)
            const ix = Math.round(x)
            const iy = Math.round(y)
            return ix < 0 || iy < 0 || ix >= width || iy >= height
              ? null
              : gray.data[iy * width + ix]
          }
          const ring = read(outer, 0.84)
          const middle = read(hole, 0.74)
          const outside = read(outer, 1.1)
          const center = read(dot, 0.4)
          if (
            ring === null ||
            middle === null ||
            outside === null ||
            center === null
          ) {
            valid = 0
            break
          }
          const difference = Math.min(
            middle - ring,
            outside - ring,
            middle - center
          )
          if (difference >= 18) {
            valid++
          }
          contrast += difference
        }
        if (valid >= 21) {
          candidates.push({
            outer,
            center: [dot.x, dot.y],
            quality: contrast / 24 - 50 * (outer.error + dot.error),
          })
        }
      }
      return candidates
    } finally {
      contours.delete()
      hierarchy.delete()
    }
  }
}
