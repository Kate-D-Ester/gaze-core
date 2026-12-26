import type { PupilArcEvidence, RefinedPupilContour } from "./detection.types"
// Adapted from JEOresearch/EyeTracker (MIT). See research/EyeTracker-LICENSE.
import type {
  CvOwnedObject,
  DarkestPatch,
  LocalPupilRecoveryOptions,
  PupilBoundaryEvidence,
  PupilCandidate,
  PupilContourRegion,
  PupilDetectionOptions,
  PupilProposal,
  PupilRimIdentity,
  PupilRimSample,
  PupilRecoverySeed,
} from "./detection.types"
import type { Detection, Ellipse, Point } from "./eye-tracking.types"
import { finite, pointInPolygon } from "./geometry"
import { prepareIrLocalEye } from "./ir-local-contrast"
import type { CV } from "./opencv.types"
const maxContourCandidates = 24
const maxContourPoints = 256
const recoveryTrials = 24
const maxPartialConfidence = 0.8
const dimPupilIntensityLimit = 80
const glareRecoveryIntensityFloor = 70
const darkChannelRecoveryLimit = 28
const softRimIntensityLimit = 115
const inwardDepths = [0.4, 0.6, 0.8]
const rimDirections: Point[] = Array.from({ length: 64 }, (_, i) => [
  Math.cos((i * Math.PI) / 32),
  Math.sin((i * Math.PI) / 32),
])
/** A dimensionless cosine, unlike the reference's unnormalized dot product. */
export function refineContour(points: Point[]): Point[] {
  if (points.length < 6) {
    return []
  }
  const center: Point = [
    points.reduce((s, p) => s + p[0], 0) / points.length,
    points.reduce((s, p) => s + p[1], 0) / points.length,
  ]
  const spacing = Math.max(1, Math.floor(points.length / 25))
  return points.filter((p, i) => {
    const before = points[(i - spacing + points.length) % points.length]
    const after = points[(i + spacing) % points.length]
    const a: Point = [before[0] - p[0], before[1] - p[1]]
    const b: Point = [after[0] - p[0], after[1] - p[1]]
    const la = Math.hypot(...a)
    const lb = Math.hypot(...b)
    if (la < 1e-9 || lb < 1e-9) {
      return false
    }
    const inward: Point = [a[0] / la + b[0] / lb, a[1] / la + b[1] / lb]
    const toward: Point = [center[0] - p[0], center[1] - p[1]]
    const norm = Math.hypot(...inward) * Math.hypot(...toward)
    return (
      norm > 1e-9 &&
      (inward[0] * toward[0] + inward[1] * toward[1]) / norm >= 0.5
    )
  })
}
/** Open edge chains have no meaningful centroid. Keep bends, excluding straight runs and reversals. */
function curvedEdgePoints(points: Point[]): Point[] {
  const spacing = Math.max(2, Math.floor(points.length / 64))
  return points.filter((point, i) => {
    if (i < spacing || i + spacing >= points.length) {
      return false
    }
    const before = points[i - spacing]
    const after = points[i + spacing]
    const ax = before[0] - point[0]
    const ay = before[1] - point[1]
    const bx = after[0] - point[0]
    const by = after[1] - point[1]
    const a = Math.hypot(ax, ay)
    const b = Math.hypot(bx, by)
    if (a < 1 || b < 1 || Math.max(a, b) > Math.min(a, b) * 4) {
      return false
    }
    const bend = Math.hypot(ax / a + bx / b, ay / a + by / b)
    return bend > 0.08 && bend < 1.6
  })
}
function darkestPatch(
  gray: Uint8Array,
  width: number,
  height: number,
  minimumIntensity = 0,
  centerRegion?: Point[]
): DarkestPatch | null {
  const size = Math.max(3, Math.round(Math.min(width, height) / 24))
  const half = Math.floor(size / 2)
  const stride = Math.max(2, half)
  let best = Infinity
  let result: DarkestPatch | null = null
  for (let y = half + 2; y < height - half - 2; y += stride) {
    for (let x = half + 2; x < width - half - 2; x += stride) {
      if (centerRegion && !pointInPolygon([x, y], centerRegion)) {
        continue
      }
      let sum = 0
      let sum2 = 0
      let n = 0
      let lowest = 255
      for (let dy = -half; dy <= half; dy += 2) {
        for (let dx = -half; dx <= half; dx += 2) {
          const v = gray[(y + dy) * width + x + dx]
          lowest = Math.min(lowest, v)
          sum += v
          sum2 += v * v
          n++
        }
      }
      if (lowest < minimumIntensity) {
        continue
      }
      const mean = sum / n
      const variance = Math.max(0, sum2 / n - mean * mean)
      const score = mean + 0.25 * Math.sqrt(variance)
      if (score < best) {
        best = score
        result = { point: [x, y], value: mean }
      }
    }
  }
  return result
}
/** Recognize blank frame padding without excluding a dark pupil inside the image. */
function hasBlackPadding(
  gray: Uint8Array,
  width: number,
  height: number
): boolean {
  const blankRow = (y: number) => {
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x] > 1) {
        return false
      }
    }
    return true
  }
  const blankColumn = (x: number) => {
    for (let y = 0; y < height; y++) {
      if (gray[y * width + x] > 1) {
        return false
      }
    }
    return true
  }
  return (
    blankRow(0) ||
    blankRow(height - 1) ||
    blankColumn(0) ||
    blankColumn(width - 1)
  )
}
function convertEllipse(rect: ReturnType<CV["fitEllipse"]>): Ellipse {
  const width = rect.size.width
  const height = rect.size.height
  let angle = (rect.angle * Math.PI) / 180 + (height > width ? Math.PI / 2 : 0)
  angle = ((angle % Math.PI) + Math.PI) % Math.PI
  return {
    center: [rect.center.x, rect.center.y],
    major: Math.max(width, height) / 2,
    minor: Math.min(width, height) / 2,
    angle,
    confidence: 0,
  }
}
function edgeError(p: Point, e: Ellipse): number {
  const dx = p[0] - e.center[0]
  const dy = p[1] - e.center[1]
  const c = Math.cos(e.angle)
  const s = Math.sin(e.angle)
  const u = c * dx + s * dy
  const v = -s * dx + c * dy
  const gradient = 2 * Math.hypot(u / e.major ** 2, v / e.minor ** 2)
  // First-order distance to the implicit ellipse, in pixels. Scaling radial
  // error by the minor axis understates errors at the ends of an oblique pupil.
  return gradient > 1e-9
    ? Math.abs((u / e.major) ** 2 + (v / e.minor) ** 2 - 1) / gradient
    : Infinity
}
function validEllipse(
  e: Ellipse,
  width: number,
  height: number,
  lockedRig = false
): boolean {
  const c = Math.cos(e.angle)
  const s = Math.sin(e.angle)
  const radiusX = Math.hypot(e.major * c, e.minor * s)
  const radiusY = Math.hypot(e.major * s, e.minor * c)
  return (
    finite([...e.center, e.major, e.minor, e.angle]) &&
    e.minor >= (lockedRig ? 2.25 : 3) &&
    e.minor / e.major >= (lockedRig ? 0.13 : 0.2) &&
    radiusX < width * 0.6 &&
    radiusY < height * 0.6 &&
    e.center[0] >= 0 &&
    e.center[1] >= 0 &&
    e.center[0] < width &&
    e.center[1] < height
  )
}
/** Preserve pupil identity without restricting off-axis changes to the minor axis. */
function compatiblePupilScale(
  ellipse: Ellipse,
  anchor: Ellipse | null | undefined,
  confirmed = false
): boolean {
  if (!anchor) {
    return true
  }
  const majorRatio = ellipse.major / anchor.major
  const areaRatio =
    (ellipse.major * ellipse.minor) / (anchor.major * anchor.minor)
  return confirmed
    ? majorRatio >= 0.55 &&
        majorRatio <= 1.6 &&
        (majorRatio >= 0.8 || areaRatio >= 0.4)
    : majorRatio >= 0.35
}
function normalizedRadius(point: Point, ellipse: Ellipse): number {
  const dx = point[0] - ellipse.center[0]
  const dy = point[1] - ellipse.center[1]
  const c = Math.cos(ellipse.angle)
  const s = Math.sin(ellipse.angle)
  return Math.hypot(
    (c * dx + s * dy) / ellipse.major,
    (-s * dx + c * dy) / ellipse.minor
  )
}
function nestedPupil(inner: Ellipse, outer: Ellipse) {
  const c = Math.cos(inner.angle)
  const s = Math.sin(inner.angle)
  for (let i = 0; i < 12; i++) {
    const t = (i * Math.PI) / 6
    const a = inner.major * Math.cos(t)
    const b = inner.minor * Math.sin(t)
    if (
      normalizedRadius(
        [inner.center[0] + a * c - b * s, inner.center[1] + a * s + b * c],
        outer
      ) >= 0.98
    ) {
      return false
    }
  }
  return true
}

function sampleGray(
  gray: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number
): number | null {
  if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) {
    return null
  }
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const dx = x - ix
  const dy = y - iy
  const index = iy * width + ix
  return (
    (1 - dy) * ((1 - dx) * gray[index] + dx * gray[index + 1]) +
    dy * ((1 - dx) * gray[index + width] + dx * gray[index + width + 1])
  )
}
/** A lash can be dark and elliptical locally; require outward contrast around the rim. */
function boundaryEvidence(
  gray: Uint8Array,
  width: number,
  height: number,
  e: Ellipse,
  reflectionLimit = Infinity,
  probeScale = 1,
  minimumContrast = 6,
  points?: Point[]
): PupilBoundaryEvidence {
  const c = Math.cos(e.angle)
  const s = Math.sin(e.angle)
  const step = Math.max(1.5, Math.min(5, e.minor * 0.12)) * probeScale
  const differences: number[] = []
  for (const [ca, sa] of rimDirections) {
    const x = e.center[0] + c * e.major * ca - s * e.minor * sa
    const y = e.center[1] + s * e.major * ca + c * e.minor * sa
    const nx = (c * ca) / e.major - (s * sa) / e.minor
    const ny = (s * ca) / e.major + (c * sa) / e.minor
    const length = Math.hypot(nx, ny)
    const dx = (nx * step) / length
    const dy = (ny * step) / length
    const inside = sampleGray(gray, width, height, x - dx, y - dy)
    const outside = sampleGray(gray, width, height, x + dx, y + dy)
    if (
      inside !== null &&
      outside !== null &&
      inside < reflectionLimit &&
      outside < reflectionLimit &&
      outside - inside >= minimumContrast
    ) {
      differences.push(outside - inside)
      points?.push([x, y])
    }
  }
  differences.sort((a, b) => a - b)
  return {
    support: differences.length / 64,
    contrast: differences[Math.floor(differences.length / 2)] ?? 0,
  }
}
/** During partial occlusion, solve only translation from fresh edge measurements.
 * Holding the last measured axes avoids an unconstrained ellipse fit collapsing
 * onto the lid. A poorly conditioned or unsupported translation is rejected.
 */
function trackPartialRim(
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  samples: PupilRimSample[],
  band: number,
  probeScale: number
): PupilCandidate | null {
  const solve = (inliers: PupilRimSample[]): Point | null => {
    let xx = 0
    let xy = 0
    let yy = 0
    let bx = 0
    let by = 0
    for (const {
      normal: [nx, ny],
      offset,
    } of inliers) {
      xx += nx * nx
      xy += nx * ny
      yy += ny * ny
      bx += nx * offset
      by += ny * offset
    }
    const determinant = xx * yy - xy * xy
    if (determinant < xx * yy * 0.2 || determinant < 1e-6) {
      return null
    }
    const dx = (yy * bx - xy * by) / determinant
    const dy = (xx * by - xy * bx) / determinant
    if (Math.hypot(dx, dy) > band) {
      return null
    }
    return [dx, dy]
  }
  const supporting = ([dx, dy]: Point) =>
    samples.filter(
      ({ normal: [nx, ny], offset }) =>
        Math.abs(nx * dx + ny * dy - offset) <= 2
    )
  // Lash edges are outliers. Seed translation with bounded pairs before least-squares refinement.
  if (samples.length < 20) {
    return null
  }
  let inliers: PupilRimSample[] = []
  for (let trial = 0; trial < 24; trial++) {
    const first = Math.floor(((trial + 0.5) * samples.length) / 24)
    const second =
      (first +
        Math.max(
          1,
          Math.floor(samples.length * (0.25 + (trial % 3) * 0.125))
        )) %
      samples.length
    const translation = solve([samples[first], samples[second]])
    if (!translation) {
      continue
    }
    const candidate = supporting(translation)
    if (candidate.length > inliers.length) {
      inliers = candidate
    }
  }
  if (inliers.length < Math.max(20, samples.length * 0.45)) {
    return null
  }
  let translation = solve(inliers)
  if (!translation) {
    return null
  }
  inliers = supporting(translation)
  if (inliers.length < 20) {
    return null
  }
  translation = solve(inliers)
  if (!translation) {
    return null
  }
  const [dx, dy] = translation
  const ellipse: Ellipse = {
    ...previous,
    center: [previous.center[0] + dx, previous.center[1] + dy],
  }
  if (!validEllipse(ellipse, width, height)) {
    return null
  }
  const boundary = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    Infinity,
    probeScale
  )
  if (boundary.support < 0.4 || boundary.contrast < 10) {
    return null
  }
  ellipse.confidence = Math.min(
    maxPartialConfidence,
    0.6 + 0.35 * boundary.support
  )
  const points = samples.map((sample) => sample.point)
  const refined = inliers.map((sample) => sample.point)
  return {
    ellipse,
    points,
    refined,
    index: 0,
    score: ellipse.confidence,
    shapeObserved: false,
  }
}
/** Classify pixels before interpolation: a lash/iris blend can mimic pupil gray. */
function pupilIntensityMembership(
  gray: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  minimum: number,
  maximum: number
): number | null {
  if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) {
    return null
  }
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const dx = x - ix
  const dy = y - iy
  const index = iy * width + ix
  const topLeft = gray[index]
  const topRight = gray[index + 1]
  const bottomLeft = gray[index + width]
  const bottomRight = gray[index + width + 1]
  return (
    (1 - dy) *
      ((1 - dx) * Number(topLeft >= minimum && topLeft <= maximum) +
        dx * Number(topRight >= minimum && topRight <= maximum)) +
    dy *
      ((1 - dx) * Number(bottomLeft >= minimum && bottomLeft <= maximum) +
        dx * Number(bottomRight >= minimum && bottomRight <= maximum))
  )
}
/** Check the observed arc's dark interior, rather than the occluded ellipse area. */
function pupilEdgeContrast(
  gray: Uint8Array,
  width: number,
  height: number,
  ellipse: Ellipse,
  x: number,
  y: number,
  nx: number,
  ny: number,
  identity: PupilRimIdentity,
  requirePersistentExterior = false
): number {
  const probe = Math.max(1.5, Math.min(5, ellipse.minor * 0.12))
  const inside = sampleGray(gray, width, height, x - probe * nx, y - probe * ny)
  const outside = sampleGray(
    gray,
    width,
    height,
    x + probe * nx,
    y + probe * ny
  )
  if (
    inside === null ||
    outside === null ||
    inside > identity.maximumIntensity + 16 ||
    inside >= identity.reflectionLimit ||
    outside >= identity.reflectionLimit ||
    outside - inside < 10
  ) {
    return 0
  }
  if (requirePersistentExterior) {
    const start = probe * 2
    const end = Math.max(start, Math.min(32, ellipse.minor * 0.6))
    const minimumDrop = (outside - inside) * 0.5
    let observed = false
    // A single distant sample can skip the dark return after an internal
    // reflection. Inspect the bounded path, ignoring glints and other dark objects.
    for (let depth = start; depth <= end; depth++) {
      const px = x + depth * nx
      const py = y + depth * ny
      const exterior = sampleGray(gray, width, height, px, py)
      if (exterior === null || exterior >= identity.reflectionLimit) {
        continue
      }
      if (
        outside - exterior >= minimumDrop &&
        (pupilIntensityMembership(
          gray,
          width,
          height,
          px,
          py,
          identity.minimumIntensity,
          identity.maximumIntensity
        ) ?? 0) >= 0.5
      ) {
        return 0
      }
      if (exterior - inside >= 6) {
        observed = true
      }
    }
    if (!observed) {
      return 0
    }
  }
  // The shallow check excludes an iris edge surrounding a darker pupil.
  // Multiple deeper samples allow a glint to cross one inward path.
  for (const fraction of inwardDepths) {
    const depth = Math.max(probe * 2, ellipse.minor * fraction)
    const core = sampleGray(gray, width, height, x - depth * nx, y - depth * ny)
    if (core !== null && core <= identity.maximumIntensity) {
      return outside - inside
    }
  }
  return 0
}
function pupilArcCondition(samples: PupilRimSample[]): number {
  let xx = 0
  let xy = 0
  let yy = 0
  for (const {
    normal: [nx, ny],
  } of samples) {
    xx += nx * nx
    xy += nx * ny
    yy += ny * ny
  }
  const trace = xx + yy
  const spread = Math.hypot(xx - yy, 2 * xy)
  return trace + spread > 0 ? (trace - spread) / (trace + spread) : 0
}
/** Measure center and common scale; preserve the unobserved aspect ratio/angle. */
function trackConstrainedPupilRim(
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  allSamples: PupilRimSample[],
  band: number,
  identity: PupilRimIdentity
): PupilCandidate | null {
  const samples = allSamples.filter(
    ({ point: [x, y], normal: [nx, ny] }) =>
      pupilEdgeContrast(gray, width, height, previous, x, y, nx, ny, identity) >
      0
  )
  if (samples.length < 20) {
    return null
  }
  const coefficients = ({
    point: [x, y],
    normal: [nx, ny],
    offset,
  }: PupilRimSample) => [
    nx,
    ny,
    (nx * (x - previous.center[0]) + ny * (y - previous.center[1]) - offset) /
      previous.major,
  ]
  const solve = (inliers: PupilRimSample[]): number[] | null => {
    const matrix = Array.from({ length: 3 }, () => [0, 0, 0, 0])
    for (const sample of inliers) {
      const row = coefficients(sample)
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          matrix[i][j] += row[i] * row[j]
        }
        matrix[i][3] += row[i] * sample.offset
      }
    }
    for (let column = 0; column < 3; column++) {
      let pivot = column
      for (let row = column + 1; row < 3; row++) {
        if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) {
          pivot = row
        }
      }
      ;[matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]]
      const divisor = matrix[column][column]
      if (Math.abs(divisor) < 1e-7) {
        return null
      }
      for (let j = column; j < 4; j++) {
        matrix[column][j] /= divisor
      }
      for (let row = 0; row < 3; row++) {
        if (row === column) {
          continue
        }
        const multiplier = matrix[row][column]
        for (let j = column; j < 4; j++) {
          matrix[row][j] -= multiplier * matrix[column][j]
        }
      }
    }
    const fit = matrix.map((row) => row[3])
    const scale = 1 + fit[2] / previous.major
    return finite(fit) &&
      Math.hypot(fit[0], fit[1]) <= band &&
      scale >= 0.85 &&
      scale <= 1.15
      ? fit
      : null
  }
  const supporting = (fit: number[]) =>
    samples.filter((sample) => {
      const row = coefficients(sample)
      return (
        Math.abs(
          row[0] * fit[0] + row[1] * fit[1] + row[2] * fit[2] - sample.offset
        ) <= 2
      )
    })
  let inliers: PupilRimSample[] = []
  for (let trial = 0; trial < recoveryTrials; trial++) {
    const first = Math.floor(((trial + 0.5) * samples.length) / recoveryTrials)
    const second =
      (first + Math.floor(samples.length * (0.25 + (trial % 3) * 0.0625))) %
      samples.length
    const third =
      (first + Math.floor(samples.length * (0.6 + (trial % 2) * 0.0625))) %
      samples.length
    const fit = solve([samples[first], samples[second], samples[third]])
    if (!fit) {
      continue
    }
    const candidate = supporting(fit)
    if (candidate.length > inliers.length) {
      inliers = candidate
    }
  }
  if (inliers.length < Math.max(20, samples.length * 0.45)) {
    return null
  }
  let fit = solve(inliers)
  if (!fit) {
    return null
  }
  inliers = supporting(fit)
  if (inliers.length < 20 || pupilArcCondition(inliers) < 0.2) {
    return null
  }
  fit = solve(inliers)
  if (!fit) {
    return null
  }
  const scale = 1 + fit[2] / previous.major
  const ellipse: Ellipse = {
    ...previous,
    center: [previous.center[0] + fit[0], previous.center[1] + fit[1]],
    major: previous.major * scale,
    minor: previous.minor * scale,
  }
  if (!validEllipse(ellipse, width, height)) {
    return null
  }
  const boundary = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    identity.reflectionLimit
  )
  if (boundary.support < 0.4 || boundary.contrast < 10) {
    return null
  }
  ellipse.confidence = Math.min(
    maxPartialConfidence,
    0.6 + 0.35 * boundary.support
  )
  return {
    ellipse,
    points: samples.map((sample) => sample.point),
    refined: inliers.map((sample) => sample.point),
    index: 0,
    score: ellipse.confidence,
    shapeObserved: false,
  }
}
function darkPupilBoundary(
  gray: Uint8Array,
  width: number,
  height: number,
  ellipse: Ellipse,
  identity: PupilRimIdentity,
  checkPersistence = false
): PupilBoundaryEvidence & PupilArcEvidence {
  const c = Math.cos(ellipse.angle)
  const s = Math.sin(ellipse.angle)
  const differences: number[] = []
  let persistent = 0
  let xx = 0
  let xy = 0
  let yy = 0
  for (const [ca, sa] of rimDirections) {
    const x =
      ellipse.center[0] + c * ellipse.major * ca - s * ellipse.minor * sa
    const y =
      ellipse.center[1] + s * ellipse.major * ca + c * ellipse.minor * sa
    const nx = (c * ca) / ellipse.major - (s * sa) / ellipse.minor
    const ny = (s * ca) / ellipse.major + (c * sa) / ellipse.minor
    const length = Math.hypot(nx, ny)
    const contrast = pupilEdgeContrast(
      gray,
      width,
      height,
      ellipse,
      x,
      y,
      nx / length,
      ny / length,
      identity
    )
    if (contrast > 0) {
      differences.push(contrast)
      const normalX = nx / length
      const normalY = ny / length
      xx += normalX * normalX
      xy += normalX * normalY
      yy += normalY * normalY
      if (
        checkPersistence &&
        pupilEdgeContrast(
          gray,
          width,
          height,
          ellipse,
          x,
          y,
          normalX,
          normalY,
          identity,
          true
        ) > 0
      ) {
        persistent++
      }
    }
  }
  differences.sort((a, b) => a - b)
  const trace = xx + yy
  const spread = Math.hypot(xx - yy, 2 * xy)
  return {
    support: differences.length / 64,
    contrast: differences[Math.floor(differences.length / 2)] ?? 0,
    persistentFraction: differences.length
      ? persistent / differences.length
      : 0,
    arcCondition: trace + spread > 0 ? (trace - spread) / (trace + spread) : 0,
  }
}
function supportedFullPupilRim(
  gray: Uint8Array,
  width: number,
  height: number,
  ellipse: Ellipse,
  identity: PupilRimIdentity
): boolean {
  const boundary = darkPupilBoundary(
    gray,
    width,
    height,
    ellipse,
    identity,
    true
  )
  return (
    ellipse.confidence >= 0.8 &&
    boundary.support >= 0.25 &&
    boundary.arcCondition >= 0.2 &&
    boundary.persistentFraction >= 0.9
  )
}
/** Track observed edges near the last rim before attempting another segmentation.
 * The outline-first strategy follows PuReST's separation of tracking and detection;
 * this implementation samples grayscale normal profiles, not their Canny pipeline.
 */
function trackPupilRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  anchor: Ellipse,
  reacquiring = false,
  shapeReference: Ellipse | null = null,
  identity: PupilRimIdentity | null = null,
  probeScale = 1
): PupilCandidate | null {
  if (!validEllipse(previous, width, height)) {
    return null
  }
  const band = Math.max(
    3,
    Math.min(
      reacquiring || identity ? 18 : 12,
      Math.round(previous.minor * (reacquiring || identity ? 0.4 : 0.22))
    )
  )
  const probe = Math.max(1, Math.min(2.5, previous.minor * 0.07)) * probeScale
  const c = Math.cos(previous.angle)
  const s = Math.sin(previous.angle)
  const samples: PupilRimSample[] = []
  const profile = new Float64Array(band * 2 + 1)
  const reflectionLimit =
    identity?.reflectionLimit ??
    pupilContrast(gray, width, height, previous).reflectionLimit
  const rejectInteriorPeaks =
    reacquiring &&
    shapeReference &&
    previous.minor < shapeReference.minor * 0.8 &&
    previous.major >= shapeReference.major * 0.8 &&
    Math.hypot(
      previous.center[0] - shapeReference.center[0],
      previous.center[1] - shapeReference.center[1]
    ) <
      shapeReference.major * 0.75
  for (const [ca, sa] of rimDirections) {
    const x =
      previous.center[0] + c * previous.major * ca - s * previous.minor * sa
    const y =
      previous.center[1] + s * previous.major * ca + c * previous.minor * sa
    const normalX = (c * ca) / previous.major - (s * sa) / previous.minor
    const normalY = (s * ca) / previous.major + (c * sa) / previous.minor
    const length = Math.hypot(normalX, normalY)
    const nx = normalX / length
    const ny = normalY / length
    let peak = -1
    let best = reacquiring ? 4 : 6
    for (let offset = -band; offset <= band; offset++) {
      const inside = sampleGray(
        gray,
        width,
        height,
        x + (offset - probe) * nx,
        y + (offset - probe) * ny
      )
      const outside = sampleGray(
        gray,
        width,
        height,
        x + (offset + probe) * nx,
        y + (offset + probe) * ny
      )
      const gradient =
        inside === null ||
        outside === null ||
        inside >= reflectionLimit ||
        outside >= reflectionLimit
          ? 0
          : outside - inside
      profile[offset + band] = gradient
      const score = gradient / (1 + 0.02 * Math.abs(offset))
      if (
        score > best &&
        (!identity ||
          pupilEdgeContrast(
            gray,
            width,
            height,
            previous,
            x + offset * nx,
            y + offset * ny,
            nx,
            ny,
            identity,
            true
          ) > 0)
      ) {
        best = score
        peak = offset + band
      }
    }
    if (peak <= 0 || peak >= profile.length - 1) {
      continue
    }
    // Center a derivative peak instead of retaining the old pixel on a flat peak.
    let weight = 0
    // Center a derivative peak instead of retaining the old pixel on a flat peak.
    let position = 0
    for (
      let i = Math.max(0, peak - 2);
      i <= Math.min(profile.length - 1, peak + 2);
      i++
    ) {
      const w = Math.max(0, profile[i] - profile[peak] * 0.5)
      weight += w
      position += (i - band) * w
    }
    if (!weight) {
      continue
    }
    const offset = position / weight
    const px = x + offset * nx
    const py = y + offset * ny
    const inside = sampleGray(
      gray,
      width,
      height,
      px - 2 * probe * nx,
      py - 2 * probe * ny
    )
    const outside = sampleGray(
      gray,
      width,
      height,
      px + 2 * probe * nx,
      py + 2 * probe * ny
    )
    const farOutside = rejectInteriorPeaks
      ? sampleGray(
          gray,
          width,
          height,
          px + Math.max(2 * probe, previous.minor * 0.6) * nx,
          py + Math.max(2 * probe, previous.minor * 0.6) * ny
        )
      : outside
    // Thin lashes have bright pixels on both sides; a pupil edge has a dark interior.
    if (
      inside !== null &&
      outside !== null &&
      farOutside !== null &&
      inside < reflectionLimit &&
      outside < reflectionLimit &&
      outside - inside >= (reacquiring ? 6 : 10) &&
      // A diffuse reflection inside the pupil can make a strong local edge.
      // A new outline must brighten beyond that peak rather than return to dark core.
      (!rejectInteriorPeaks ||
        (farOutside < reflectionLimit && farOutside - inside >= 6))
    ) {
      samples.push({ point: [px, py], normal: [nx, ny], offset })
    }
  }
  const points = samples.map((sample) => sample.point)
  const partial = () =>
    identity
      ? trackConstrainedPupilRim(
          gray,
          width,
          height,
          previous,
          samples,
          band,
          identity
        )
      : trackPartialRim(
          gray,
          width,
          height,
          previous,
          samples,
          band,
          reacquiring ? 1 : probeScale
        )
  if (points.length < 36) {
    return partial()
  }
  const fit = (sample: Point[]) => {
    const mat = cv.matFromArray(sample.length, 1, cv.CV_32FC2, sample.flat())
    try {
      return convertEllipse(cv.fitEllipse(mat))
    } finally {
      mat.delete()
    }
  }
  let refined = points
  let ellipse = fit(refined)
  for (let iteration = 0; iteration < 2; iteration++) {
    if (!validEllipse(ellipse, width, height)) {
      return partial()
    }
    const tolerance = Math.max(1.25, Math.min(3, ellipse.minor * 0.07))
    refined = refined.filter((point) => edgeError(point, ellipse) <= tolerance)
    if (refined.length < 32) {
      return partial()
    }
    ellipse = fit(refined)
  }
  if (
    !validEllipse(ellipse, width, height) ||
    Math.hypot(
      ellipse.center[0] - previous.center[0],
      ellipse.center[1] - previous.center[1]
    ) >
      band * 1.5 ||
    ellipse.major / previous.major < (reacquiring ? 0.65 : 0.8) ||
    ellipse.major / previous.major > (reacquiring ? 1.4 : 1.25) ||
    ellipse.minor / previous.minor < (reacquiring ? 0.5 : 0.8) ||
    ellipse.minor / previous.minor > (reacquiring ? 1.75 : 1.25) ||
    ellipse.major / anchor.major > 1.2
  ) {
    return partial()
  }
  const sectors = new Set<number>()
  const ec = Math.cos(ellipse.angle)
  const es = Math.sin(ellipse.angle)
  for (const [x, y] of refined) {
    const dx = x - ellipse.center[0]
    const dy = y - ellipse.center[1]
    const angle = Math.atan2(
      (-es * dx + ec * dy) / ellipse.minor,
      (ec * dx + es * dy) / ellipse.major
    )
    sectors.add(Math.min(31, Math.floor(((angle + Math.PI) * 16) / Math.PI)))
  }
  // Support must be spread around the pupil; a single eyelid arc is insufficient.
  let gap = 0
  for (let i = 0; i < 64; i++) {
    gap = sectors.has(i % 32) ? 0 : gap + 1
    if (gap > 12) {
      return partial()
    }
  }
  const boundary = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    reflectionLimit,
    probeScale
  )
  if (!reacquiring && boundary.support < 0.8) {
    const translated = partial()
    if (translated) {
      return translated
    }
  }
  if (
    sectors.size < 18 ||
    boundary.support < 0.55 ||
    boundary.contrast < (reacquiring ? 6 : 10)
  ) {
    return partial()
  }
  ellipse.confidence = Math.min(
    0.99,
    0.55 + 0.45 * boundary.support,
    reacquiring
      ? 0.6 + (0.4 * refined.length) / points.length
      : refined.length / points.length
  )
  if (ellipse.confidence < 0.72) {
    return partial()
  }
  if (
    identity &&
    (!supportedFullPupilRim(gray, width, height, ellipse, identity) ||
      !strongPupilEvidence(
        ellipse,
        pupilContrast(gray, width, height, ellipse),
        boundary
      ))
  ) {
    return partial()
  }
  return { ellipse, points, refined, index: 0, score: ellipse.confidence }
}
/** Recenter a recently tracked shape after a saccade, including partial lash occlusion. */
function relocatePupilRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  anchor: Ellipse,
  patch: DarkestPatch,
  identity: PupilRimIdentity | null = null,
  requireFullEvidence = false
): PupilCandidate | null {
  const radius = Math.max(12, Math.min(96, previous.major * 1.6))
  const step = Math.max(4, Math.ceil(radius / 8))
  const seeds: Pick<PupilCandidate, "ellipse" | "score">[] = []
  // At most 17 × 17 center hypotheses; there is no image pyramid or full-frame search here.
  for (const scale of identity ? [1.2, 1, 0.75] : [1]) {
    for (let dy = -8; dy <= 8; dy++) {
      for (let dx = -8; dx <= 8; dx++) {
        const distance = Math.hypot(dx * step, dy * step)
        if (distance > radius || (distance < step && scale === 1)) {
          continue
        }
        const ellipse: Ellipse = {
          ...previous,
          major: previous.major * scale,
          minor: previous.minor * scale,
          center: [
            previous.center[0] + dx * step,
            previous.center[1] + dy * step,
          ],
        }
        if (
          !validEllipse(ellipse, width, height) ||
          (identity && !compatiblePupilScale(ellipse, anchor, true))
        ) {
          continue
        }
        const boundary = identity
          ? darkPupilBoundary(gray, width, height, ellipse, identity)
          : boundaryEvidence(gray, width, height, ellipse)
        if (
          boundary.support < (identity ? 0.25 : 0.4) ||
          boundary.contrast < 10
        ) {
          continue
        }
        const score =
          boundary.support * (0.6 + 0.4 * Math.min(1, boundary.contrast / 40)) -
          (0.05 * distance) / radius
        if (identity) {
          const duplicate = seeds.findIndex(
            (seed) =>
              Math.hypot(
                seed.ellipse.center[0] - ellipse.center[0],
                seed.ellipse.center[1] - ellipse.center[1]
              ) <
              step * 0.5
          )
          if (duplicate >= 0) {
            if (seeds[duplicate].score >= score) {
              continue
            }
            seeds.splice(duplicate, 1)
          }
        }
        seeds.push({ ellipse, score })
        seeds.sort((a, b) => b.score - a.score)
        if (seeds.length > 3) {
          seeds.pop()
        }
      }
    }
  }
  let profileAttempts = 0
  for (const seed of seeds) {
    if (profileAttempts >= 3) {
      break
    }
    profileAttempts++
    let tracked = trackPupilRim(
      cv,
      gray,
      width,
      height,
      seed.ellipse,
      anchor,
      !!identity,
      null,
      identity
    )
    if (!tracked) {
      continue
    }
    if (
      requireFullEvidence &&
      tracked.shapeObserved === false &&
      profileAttempts < 3
    ) {
      // The grid only approximates pose. Reprofile from the observed center and
      // scale before testing a free shape, sharing the same three-attempt budget.
      profileAttempts++
      const refined = trackPupilRim(
        cv,
        gray,
        width,
        height,
        tracked.ellipse,
        anchor,
        !!identity,
        null,
        identity
      )
      if (refined) {
        tracked = refined
      }
    }
    if (
      identity &&
      (!compatiblePupilScale(tracked.ellipse, anchor, true) ||
        tracked.ellipse.major < identity.reference.major * 0.7 ||
        tracked.ellipse.major > identity.reference.major * 1.4)
    ) {
      continue
    }
    const appearance = pupilContrast(gray, width, height, tracked.ellipse)
    if (
      requireFullEvidence &&
      (tracked.shapeObserved === false ||
        !strongPupilEvidence(
          tracked.ellipse,
          appearance,
          boundaryEvidence(
            gray,
            width,
            height,
            tracked.ellipse,
            appearance.reflectionLimit
          )
        ))
    ) {
      continue
    }
    // A translated historical shape can match an iris arc after a saccade.
    // Its core must still resemble the independently observed dark pupil.
    if (
      (identity && tracked.shapeObserved === false) ||
      (appearance.contrast >= 8 &&
        (tracked.shapeObserved !== false ||
          appearance.interior - patch.value <=
            Math.max(20, appearance.contrast * 0.5)))
    ) {
      return tracked
    }
  }
  return null
}
export function isContinuousPupil(
  candidate: Ellipse,
  previous: Ellipse,
  width: number,
  height: number
): boolean {
  const distance = Math.hypot(
    candidate.center[0] - previous.center[0],
    candidate.center[1] - previous.center[1]
  )
  return (
    distance <= Math.max(previous.major * 2, Math.min(width, height) * 0.18) &&
    candidate.major / previous.major >= 0.6 &&
    candidate.major / previous.major <= 1.6 &&
    candidate.minor / previous.minor >= 0.45 &&
    candidate.minor / previous.minor <= 2.2
  )
}
/** Fit remaining rim arcs without treating a reflection's inward notch as pupil boundary. */
function recoverPupilRim(
  cv: CV,
  points: Point[],
  refined: Point[],
  initial: Ellipse,
  area: number,
  width: number,
  height: number,
  gray: Uint8Array,
  allowOcclusion: boolean
): Ellipse | null {
  const fit = (sample: Point[]): Ellipse | null => {
    if (sample.length < 6) {
      return null
    }
    const mat = cv.matFromArray(sample.length, 1, cv.CV_32FC2, sample.flat())
    try {
      const ellipse = convertEllipse(cv.fitEllipse(mat))
      return validEllipse(ellipse, width, height) ? ellipse : null
    } finally {
      mat.delete()
    }
  }
  const support = (ellipse: Ellipse) => {
    const tolerance = Math.max(1.5, ellipse.minor * 0.045)
    const inliers = points.filter((p) => edgeError(p, ellipse) <= tolerance)
    // Counting angular sectors prevents a long reflection edge from dominating the fit.
    const sectors = new Set<number>()
    const c = Math.cos(ellipse.angle)
    const s = Math.sin(ellipse.angle)
    for (const [x, y] of inliers) {
      const dx = x - ellipse.center[0]
      const dy = y - ellipse.center[1]
      const angle = Math.atan2(
        (-s * dx + c * dy) / ellipse.minor,
        (c * dx + s * dy) / ellipse.major
      )
      sectors.add(Math.min(31, Math.floor(((angle + Math.PI) * 16) / Math.PI)))
    }
    const fill = area / (Math.PI * ellipse.major * ellipse.minor)
    const boundary = boundaryEvidence(gray, width, height, ellipse)
    // Separated visible arcs and real dark-to-light edges must support reconstruction.
    // A merged eyelid invalidates filled-area ratios, but cannot create missing rim evidence.
    if (sectors.size < 20 || boundary.support < 0.625 || inliers.length < 12) {
      return null
    }
    if (
      !allowOcclusion &&
      (fill < 0.75 || fill > 1.15 || inliers.length < points.length * 0.55)
    ) {
      return null
    }
    const coverage = Math.min(sectors.size / 32, boundary.support)
    const confidence = allowOcclusion
      ? Math.min(0.99, 0.5 + 0.5 * coverage)
      : Math.min(1, fill, sectors.size / 32, 0.5 + 0.5 * boundary.support)
    return {
      ellipse: { ...ellipse, confidence },
      inliers,
      score: confidence + (0.05 * inliers.length) / points.length,
    }
  }
  let best = validEllipse(initial, width, height) ? support(initial) : null
  let seed = 1729
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Deterministic, stratified trials cover the contour without relying on one unbroken arc.
  for (let trial = 0; trial < recoveryTrials; trial++) {
    const sample = Array.from(
      { length: 8 },
      (_, i) =>
        refined[
          Math.min(
            refined.length - 1,
            Math.floor(((i + random()) * refined.length) / 8)
          )
        ]
    )
    const ellipse = fit(sample)
    if (!ellipse) {
      continue
    }
    const candidate = support(ellipse)
    if (candidate && (!best || candidate.score > best.score)) {
      best = candidate
    }
  }
  if (!best) {
    return null
  }
  const refitted = fit(best.inliers)
  const candidate = refitted && support(refitted)
  if (candidate && candidate.score >= best.score) {
    best = candidate
  }
  return best.ellipse
}
/** Between-class variance gives a second intensity estimate when a lash is darkest. */
function otsuThreshold(gray: Uint8Array): number {
  const histogram = new Uint32Array(256)
  let total = 0
  for (const value of gray) {
    histogram[value]++
    total += value
  }
  let count = 0
  let sum = 0
  let best = -1
  let threshold = 0
  for (let value = 0; value < 255; value++) {
    count += histogram[value]
    sum += value * histogram[value]
    if (!count || count === gray.length) {
      continue
    }
    const difference = sum / count - (total - sum) / (gray.length - count)
    const variance = count * (gray.length - count) * difference ** 2
    if (variance > best) {
      best = variance
      threshold = value
    }
  }
  return threshold
}
/** PuReST's area-based intensity estimate, restricted to the previous pupil's neighborhood. */
function trackedThreshold(
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse
): number {
  const histogram = new Uint32Array(256)
  const radius = previous.major * 1.5
  const left = Math.max(0, Math.floor(previous.center[0] - radius))
  const right = Math.min(width, Math.ceil(previous.center[0] + radius))
  const top = Math.max(0, Math.floor(previous.center[1] - radius))
  const bottom = Math.min(height, Math.ceil(previous.center[1] + radius))
  const area = Math.min(
    (right - left) * (bottom - top) * 0.4,
    Math.PI * previous.major * previous.minor
  )
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      histogram[gray[y * width + x]]++
    }
  }
  let count = 0
  for (let intensity = 0; intensity < 256; intensity++) {
    count += histogram[intensity]
    if (count >= area) {
      return intensity
    }
  }
  return 255
}
function pupilContrast(
  gray: Uint8Array,
  width: number,
  height: number,
  e: Ellipse
) {
  let inside = 0
  let outside = 0
  let ni = 0
  let no = 0
  const interior = new Uint32Array(256)
  const exteriorHistogram = new Uint32Array(256)
  const central = new Uint32Array(256)
  const annular = new Uint32Array(256)
  const c = Math.cos(e.angle)
  const s = Math.sin(e.angle)
  const step = Math.max(1, Math.floor(e.minor / 8))
  const r = Math.ceil(e.major * 1.65)
  for (
    let y = Math.max(0, Math.floor(e.center[1] - r));
    y < Math.min(height, e.center[1] + r);
    y += step
  ) {
    for (
      let x = Math.max(0, Math.floor(e.center[0] - r));
      x < Math.min(width, e.center[0] + r);
      x += step
    ) {
      const dx = x - e.center[0]
      const dy = y - e.center[1]
      const q =
        ((c * dx + s * dy) / e.major) ** 2 + ((-s * dx + c * dy) / e.minor) ** 2
      if (q < 0.64) {
        const index = y * width + x
        inside += gray[index]
        interior[gray[index]]++
        if (q < 0.16) {
          central[gray[index]]++
        } else if (q > 0.25) {
          annular[gray[index]]++
        }
        ni++
      } else if (q > 1.15 ** 2 && q < 1.65 ** 2) {
        outside += gray[y * width + x]
        exteriorHistogram[gray[y * width + x]]++
        no++
      }
    }
  }
  if (!ni || !no) {
    return {
      contrast: 0,
      homogeneity: 0,
      cutoff: 0,
      interior: 255,
      pupilIntensity: undefined,
      pupilIntensityLow: undefined,
      coreCutoff: null,
      reflectionLimit: 255,
    }
  }
  // Glints can cover more than the upper intensity quintile. Exclude pixels
  // brighter than the surrounding iris, while requiring a substantial dark core.
  const exterior = outside / no
  // Glints can cover more than the upper intensity quintile. Exclude pixels
  // brighter than the surrounding iris, while requiring a substantial dark core.
  const limit = Math.min(255, Math.ceil(exterior))
  let coreCount = 0
  let coreSum = 0
  for (let value = 0; value < limit; value++) {
    coreCount += interior[value]
    coreSum += value * interior[value]
  }
  if (coreCount < ni * 0.5) {
    return {
      contrast: 0,
      homogeneity: 0,
      cutoff: 0,
      interior: 255,
      pupilIntensity: undefined,
      pupilIntensityLow: undefined,
      coreCutoff: null,
      reflectionLimit: 255,
    }
  }
  inside = coreSum / coreCount
  let count = 0
  let low = -1
  let high = 255
  for (let value = 0; value < limit; value++) {
    count += interior[value]
    if (low < 0 && count >= coreCount * 0.2) {
      low = value
    }
    if (count >= coreCount * 0.8) {
      high = value
      break
    }
  }
  const quantile = (histogram: Uint32Array) => {
    let total = 0
    let cumulative = 0
    for (let value = 0; value < limit; value++) {
      total += histogram[value]
    }
    if (total < 8) {
      return null
    }
    for (let value = 0; value < limit; value++) {
      cumulative += histogram[value]
      if (cumulative >= total * 0.35) {
        return value
      }
    }
    return null
  }
  const centerLevel = quantile(central)
  const ringLevel = quantile(annular)
  const coreCutoff =
    centerLevel !== null && ringLevel !== null && ringLevel - centerLevel >= 6
      ? Math.round(centerLevel + Math.min(8, (ringLevel - centerLevel) * 0.25))
      : null
  let exteriorCount = 0
  let brightExterior = 255
  for (let value = 0; value < 256; value++) {
    exteriorCount += exteriorHistogram[value]
    if (exteriorCount >= no * 0.85) {
      brightExterior = value
      break
    }
  }
  // Glint-excluded intensity spread penalizes a textured iris around a darker pupil.
  return {
    contrast: exterior - inside,
    homogeneity: 1 / (1 + (high - low) / 35),
    cutoff: Math.round((inside + exterior) / 2),
    interior: inside,
    pupilIntensity: quantile(interior) ?? undefined,
    pupilIntensityLow: low,
    coreCutoff,
    reflectionLimit:
      brightExterior >= 250
        ? 256
        : Math.min(
            255,
            brightExterior +
              Math.max(
                20,
                Math.min(brightExterior * 0.7, (255 - brightExterior) * 0.35)
              )
          ),
  }
}
function strongPupilEvidence(
  ellipse: Ellipse,
  appearance: ReturnType<typeof pupilContrast>,
  boundary: PupilBoundaryEvidence
): boolean {
  return (
    ellipse.confidence >= 0.85 &&
    boundary.support >= 0.75 &&
    appearance.contrast >= 12 &&
    appearance.homogeneity >= 0.6 &&
    appearance.coreCutoff === null
  )
}
/** Correct a scale-matched iris seed using independently observed darker pupil evidence. */
function pupilOutlineSeed(
  gray: Uint8Array,
  width: number,
  height: number,
  scaleSeed: Ellipse | null,
  coreSeed: Ellipse | null
): Ellipse | null {
  if (
    !scaleSeed ||
    !coreSeed ||
    coreSeed.major >= scaleSeed.major * 0.7 ||
    normalizedRadius(coreSeed.center, scaleSeed) >= 0.75
  ) {
    return scaleSeed
  }
  const outer = pupilContrast(gray, width, height, scaleSeed)
  const inner = pupilContrast(gray, width, height, coreSeed)
  return outer.coreCutoff !== null &&
    outer.homogeneity < 0.6 &&
    inner.coreCutoff === null &&
    outer.interior - inner.interior >= 6 &&
    boundaryEvidence(gray, width, height, coreSeed, inner.reflectionLimit)
      .support >= 0.75
    ? coreSeed
    : scaleSeed
}
/** Estimate a tighter cutoff for a dim pupil with weak contrast against the iris. */
function lowContrastCutoff(
  gray: Uint8Array,
  width: number,
  height: number,
  patch: DarkestPatch,
  radius: number
): number | null {
  const surroundings: number[] = []
  for (let index = 0; index < rimDirections.length; index += 4) {
    const [x, y] = rimDirections[index]
    const value = sampleGray(
      gray,
      width,
      height,
      patch.point[0] + x * radius,
      patch.point[1] + y * radius
    )
    if (value !== null) {
      surroundings.push(value)
    }
  }
  if (surroundings.length < 8) {
    return null
  }
  surroundings.sort((a, b) => a - b)
  const irisLevel = surroundings[Math.floor(surroundings.length / 2)]
  const separation = irisLevel - patch.value
  // Brighter eyelid shadows can have similar contrast when the eye is closed.
  if (irisLevel > 96 || separation < 8 || separation >= 30) {
    return null
  }
  return patch.value + separation / 2
}
/** Shortlist compact dark regions by their local surround at pupil-sized scales. */
function localPupilSeeds(
  gray: Uint8Array,
  width: number,
  height: number,
  anchor: Ellipse | null | undefined,
  maxSeedRadius: number
): Ellipse[] {
  const size = Math.min(width, height)
  const stride = Math.max(4, Math.round(size / 65))
  const radii = anchor
    ? [0.65, 0.85, 1.05, 1.3].map((scale) => scale * anchor.major)
    : [0.026, 0.037, 0.052, 0.073].map((scale) => scale * size)
  const seeds: Pick<PupilCandidate, "ellipse" | "score">[] = []
  for (const radius of radii) {
    if (radius < 4 || radius > maxSeedRadius) {
      continue
    }
    const insideOffsets = new Int32Array(8)
    const outsideOffsets = new Int32Array(8)
    for (let index = 0; index < 8; index++) {
      const [dx, dy] = rimDirections[index * 8]
      insideOffsets[index] =
        Math.round(dx * radius * 0.48) + width * Math.round(dy * radius * 0.48)
      outsideOffsets[index] =
        Math.round(dx * radius * 1.28) + width * Math.round(dy * radius * 1.28)
    }
    const margin = Math.ceil(radius * 1.28)
    const near = Math.max(1, Math.round(radius * 0.24))
    for (let y = margin; y < height - margin; y += stride) {
      for (let x = margin; x < width - margin; x += stride) {
        const pixel = y * width + x
        const left = gray[pixel - near]
        const right = gray[pixel + near]
        const above = gray[pixel - near * width]
        const below = gray[pixel + near * width]
        const core =
          (left + right + above + below - Math.max(left, right, above, below)) /
          3
        let support = 0
        let contrast = 0
        for (let index = 0; index < 8 && support + 8 - index >= 6; index++) {
          const difference =
            gray[pixel + outsideOffsets[index]] -
            Math.max(core, gray[pixel + insideOffsets[index]])
          if (difference >= 5) {
            support++
            contrast += Math.min(26, difference)
          }
        }
        if (support < 6 || contrast < 55) {
          continue
        }
        const score = contrast * support
        if (seeds.length === 6 && score <= seeds[5].score) {
          continue
        }
        const overlap = seeds.findIndex(
          ({ ellipse: { center, major } }) =>
            Math.hypot(center[0] - x, center[1] - y) < Math.min(major, radius)
        )
        if (overlap >= 0) {
          if (seeds[overlap].score >= score) {
            continue
          }
          seeds.splice(overlap, 1)
        }
        seeds.push({
          ellipse: {
            center: [x, y],
            major: radius,
            minor: radius,
            angle: 0,
            confidence: 0,
          },
          score,
        })
        seeds.sort((a, b) => b.score - a.score)
        if (seeds.length > 6) {
          seeds.pop()
        }
      }
    }
  }
  return seeds.map(({ ellipse }) => ellipse)
}
/** Recover a low-contrast pupil near the upper lid or its recent position. */
function recoverSoftPupilRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  anchor: Ellipse,
  pupilIntensity: number,
  recent: Ellipse | null
): PupilCandidate | null {
  // Limit recovery away from the upper lid to the recent track's neighborhood.
  // The seed still has to pass the current frame's brightness and rim checks.
  const seeds = localPupilSeeds(gray, width, height, anchor, anchor.major * 1.3)
    .filter(
      ({ center: [x, y] }) =>
        y <= anchor.major * 2.65 ||
        (recent &&
          Math.hypot(x - recent.center[0], y - recent.center[1]) <=
            anchor.major * 1.1)
    )
    .slice(0, 3)
  const shift = anchor.major * 0.18
  const offsets = [-shift, 0, shift]
  const shapes = [0.82, 0.97, 1.13].flatMap((scale) => {
    const major = anchor.major * scale
    return [0.4, 0.55, 0.7].flatMap((aspect) =>
      [0, 0.35, -0.35].map((angle) => ({
        major,
        minor: major * aspect,
        angle,
      }))
    )
  })
  let pose: Ellipse | null = null
  let bestScore = 0
  for (const seed of seeds) {
    for (const dy of offsets) {
      for (const dx of offsets) {
        const center: Point = [seed.center[0] + dx, seed.center[1] + dy]
        for (const shape of shapes) {
          const ellipse = { ...shape, center, confidence: 0 }
          const wide = boundaryEvidence(
            gray,
            width,
            height,
            ellipse,
            Infinity,
            2.5
          )
          if (wide.support < 0.52 || wide.contrast < 8) {
            continue
          }
          // A broad probe crosses a blurred transition. Rank its location with
          // the narrower probe so a diffuse iris or lid shadow cannot set the size.
          const narrow = boundaryEvidence(
            gray,
            width,
            height,
            ellipse,
            Infinity,
            1.2,
            3
          )
          if (narrow.support < 0.45 || narrow.contrast < 3.75) {
            continue
          }
          const score =
            narrow.support * Math.min(9, narrow.contrast) + wide.support * 0.75
          if (score > bestScore) {
            bestScore = score
            pose = ellipse
          }
        }
      }
    }
  }
  if (!pose) {
    return null
  }

  const fitted = trackPupilRim(
    cv,
    gray,
    width,
    height,
    pose,
    anchor,
    true,
    null,
    null,
    1.7
  )
  const measuredShape = fitted && fitted.shapeObserved !== false
  const ellipse = measuredShape ? fitted.ellipse : pose
  if (
    ellipse.major < anchor.major * 0.76 ||
    ellipse.major > anchor.major * 1.24
  ) {
    return null
  }
  const appearance = pupilContrast(gray, width, height, ellipse)
  if (
    appearance.contrast < 9 ||
    appearance.homogeneity < 0.7 ||
    appearance.coreCutoff !== null ||
    Math.abs(appearance.interior - pupilIntensity) > 22
  ) {
    return null
  }
  const points: Point[] = []
  const rim = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    appearance.reflectionLimit,
    2.5,
    6,
    points
  )
  if (rim.support < 0.64 || rim.contrast < 8) {
    return null
  }
  ellipse.confidence = Math.min(0.93, 0.68 + 0.25 * rim.support)
  // Only the independent rim fit can refresh the learned shape and exposure.
  return {
    ellipse,
    points,
    refined: points,
    index: 0,
    score: ellipse.confidence,
    shapeObserved: Boolean(measuredShape),
  }
}
/** Widen the normal probe when a recent pupil still has a faint, distributed rim. */
function trackSoftPupilRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  anchor: Ellipse,
  pupilIntensity: number,
  competing: Ellipse | null
): PupilCandidate | null {
  const plausibleCore = (appearance: ReturnType<typeof pupilContrast>) =>
    appearance.coreCutoff === null &&
    appearance.homogeneity >= 0.68 &&
    Math.abs(appearance.interior - pupilIntensity) <= 14

  const previousAppearance = pupilContrast(gray, width, height, previous)
  if (previousAppearance.contrast < 8 || !plausibleCore(previousAppearance)) {
    return null
  }
  const previousRim = boundaryEvidence(
    gray,
    width,
    height,
    previous,
    previousAppearance.reflectionLimit
  )
  if (previousRim.support < 0.52 || previousRim.contrast >= 13) {
    return null
  }
  const probeScale = 2.5
  const fit = trackPupilRim(
    cv,
    gray,
    width,
    height,
    previous,
    anchor,
    false,
    null,
    null,
    probeScale
  )
  if (!fit || fit.ellipse.confidence < 0.72) {
    return null
  }
  const appearance = pupilContrast(gray, width, height, fit.ellipse)
  if (!plausibleCore(appearance)) {
    return null
  }
  const reflectionLimit = appearance.reflectionLimit
  const rim = boundaryEvidence(
    gray,
    width,
    height,
    fit.ellipse,
    reflectionLimit
  )
  if (rim.support < 0.6) {
    return null
  }
  if (
    competing &&
    rim.support <
      boundaryEvidence(gray, width, height, competing, reflectionLimit)
        .support +
        0.08
  ) {
    return null
  }
  const wideRim = boundaryEvidence(
    gray,
    width,
    height,
    fit.ellipse,
    reflectionLimit,
    probeScale
  )
  return wideRim.support >= 0.72 && wideRim.contrast >= 10 ? fit : null
}
/** Measure a diffuse rim in a small contrast-expanded patch, then verify raw pixels. */
function recoverLowLightPupilRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  anchor: Ellipse,
  intensity: number
): PupilCandidate | null {
  const plausibleCore = (appearance: ReturnType<typeof pupilContrast>) =>
    appearance.contrast >= 7 &&
    appearance.homogeneity >= 0.7 &&
    appearance.coreCutoff === null &&
    Math.abs(appearance.interior - intensity) <= 12
  const appearance = pupilContrast(gray, width, height, previous)
  if (!plausibleCore(appearance) || appearance.contrast > 24) {
    return null
  }
  const oldRim = boundaryEvidence(
    gray,
    width,
    height,
    previous,
    appearance.reflectionLimit,
    2.5,
    3
  )
  if (oldRim.support < 0.7 || oldRim.contrast > 16) {
    return null
  }
  const { crop, cropWidth, cropHeight, left, top } = copyPupilPatch(
    gray,
    width,
    height,
    previous.center,
    Math.ceil(previous.major * 1.6)
  )
  // Bounded linear gain preserves edge locations. Do not normalize the full
  // ROI or alter the brightness history used by the regular detector.
  for (let i = 0; i < crop.length; i++) {
    crop[i] = Math.max(0, Math.min(255, (crop[i] - intensity) * 2 + intensity))
  }
  const local: Ellipse = {
    ...previous,
    center: [previous.center[0] - left, previous.center[1] - top],
  }
  const fit = trackPupilRim(
    cv,
    crop,
    cropWidth,
    cropHeight,
    local,
    anchor,
    false,
    null,
    null,
    2.5
  )
  if (!fit || fit.shapeObserved === false) {
    return null
  }
  const toFrame = ([x, y]: Point): Point => [x + left, y + top]
  const ellipse = { ...fit.ellipse, center: toFrame(fit.ellipse.center) }
  if (
    ellipse.major / previous.major < 0.85 ||
    ellipse.major / previous.major > 1.15 ||
    ellipse.minor / previous.minor < 0.8 ||
    ellipse.minor / previous.minor > 1.2
  ) {
    return null
  }
  const observed = pupilContrast(gray, width, height, ellipse)
  if (!plausibleCore(observed)) {
    return null
  }
  const rim = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    observed.reflectionLimit,
    2.5,
    3
  )
  // Low amplitude alone is insufficient: require a distributed boundary on
  // the original image, not a single sharpened eyelid arc or an inferred size.
  if (rim.support < 0.8 || rim.contrast < 5) {
    return null
  }
  return {
    ...fit,
    ellipse,
    points: fit.points.map(toFrame),
    refined: fit.refined.map(toFrame),
  }
}
/** Compact corneal highlights support a location, but are never required or a rim. */
function nearbyReflectionSupport(
  gray: Uint8Array,
  width: number,
  height: number,
  ellipse: Ellipse,
  reflectionLimit: number
): number {
  if (reflectionLimit > 255) {
    return 0
  }
  const radius = Math.ceil(ellipse.major * 2.5)
  const left = Math.max(0, Math.floor(ellipse.center[0] - radius))
  const top = Math.max(0, Math.floor(ellipse.center[1] - radius))
  const right = Math.min(width, Math.ceil(ellipse.center[0] + radius))
  const bottom = Math.min(height, Math.ceil(ellipse.center[1] + radius))
  const patchWidth = right - left
  const patchHeight = bottom - top
  if (patchWidth <= 0 || patchHeight <= 0) {
    return 0
  }
  const visited = new Uint8Array(patchWidth * patchHeight)
  const queue = new Int32Array(visited.length)
  let support = 0
  for (let index = 0; index < visited.length; index++) {
    if (visited[index]) {
      continue
    }
    const x = index % patchWidth
    const y = Math.floor(index / patchWidth)
    visited[index] = 1
    if (gray[(y + top) * width + x + left] < reflectionLimit) {
      continue
    }
    let count = 1
    let sumX = 0
    let sumY = 0
    let minX = x
    let maxX = x
    let minY = y
    let maxY = y
    queue[0] = index
    for (let cursor = 0; cursor < count; cursor++) {
      const pixel = queue[cursor]
      const px = pixel % patchWidth
      const py = Math.floor(pixel / patchWidth)
      sumX += px
      sumY += py
      minX = Math.min(minX, px)
      maxX = Math.max(maxX, px)
      minY = Math.min(minY, py)
      maxY = Math.max(maxY, py)
      for (const neighbor of [
        pixel - 1,
        pixel + 1,
        pixel - patchWidth,
        pixel + patchWidth,
        pixel - patchWidth - 1,
        pixel - patchWidth + 1,
        pixel + patchWidth - 1,
        pixel + patchWidth + 1,
      ]) {
        if (neighbor < 0 || neighbor >= visited.length || visited[neighbor]) {
          continue
        }
        const nx = neighbor % patchWidth
        const ny = Math.floor(neighbor / patchWidth)
        if (Math.abs(nx - px) > 1 || Math.abs(ny - py) > 1) {
          continue
        }
        visited[neighbor] = 1
        if (gray[(ny + top) * width + nx + left] >= reflectionLimit) {
          queue[count++] = neighbor
        }
      }
    }
    // Reject broad glare, crop-truncated highlights, and thin recorded reticles.
    if (
      count < 2 ||
      count > Math.PI * (ellipse.major * 0.35) ** 2 ||
      minX === 0 ||
      minY === 0 ||
      maxX === patchWidth - 1 ||
      maxY === patchHeight - 1 ||
      Math.max(maxX - minX + 1, maxY - minY + 1) > ellipse.major * 0.9 ||
      count / ((maxX - minX + 1) * (maxY - minY + 1)) < 0.35
    ) {
      continue
    }
    const distance = Math.hypot(
      sumX / count + left - ellipse.center[0],
      sumY / count + top - ellipse.center[1]
    )
    support = Math.max(
      support,
      Math.exp(-0.5 * (distance / ellipse.major) ** 2)
    )
  }
  return support
}
/** Recenter a recent full shape when glare fragments its dark interior. */
function recoverGlareOccludedPupil(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  options: PupilDetectionOptions
): PupilCandidate | null {
  const {
    previous,
    trackingAnchor: anchor,
    pupilIntensity: intensity,
  } = options
  if (
    !previous ||
    !anchor ||
    !options.trackingAnchorConfirmed ||
    intensity === undefined ||
    intensity > 80 ||
    (options.previousAgeMs ?? 0) > 150 ||
    (options.previousShapeAgeMs ?? 0) > 200
  ) {
    return null
  }
  // Ordinary faint pupils already have a recovery path. Reserve this shape
  // prior for a fragmented interior, so it cannot override an observable core.
  const previousAppearance = pupilContrast(gray, width, height, previous)
  if (
    (previousAppearance.contrast >= 5 &&
      previousAppearance.homogeneity >= 0.6) ||
    nearbyReflectionSupport(
      gray,
      width,
      height,
      previous,
      Math.max(options.pupilReflectionLimit ?? 255, intensity + 40)
    ) < 0.1
  ) {
    return null
  }
  const reflectionLimit = options.pupilReflectionLimit ?? 255
  const step = Math.max(3, Math.round(previous.minor * 0.35))
  const seeds: PupilRecoverySeed[] = []
  // Rank a bounded set of translations on raw pixels. Do not refit axes from
  // a half pupil, or search the entire frame for another dark object.
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const ellipse: Ellipse = {
        ...previous,
        center: [
          previous.center[0] + dx * step,
          previous.center[1] + dy * step,
        ],
      }
      const wide = boundaryEvidence(
        gray,
        width,
        height,
        ellipse,
        reflectionLimit,
        2.5,
        3
      )
      const narrow = boundaryEvidence(
        gray,
        width,
        height,
        ellipse,
        reflectionLimit,
        1,
        2
      )
      if (wide.support >= 0.45 && narrow.support >= 0.4) {
        seeds.push({
          ellipse,
          score: wide.support * narrow.support * Math.min(16, wide.contrast),
        })
      }
    }
  }
  seeds.sort((a, b) => b.score - a.score)
  if (!seeds.length) {
    return null
  }
  const { crop, cropWidth, cropHeight, left, top } = copyPupilPatch(
    gray,
    width,
    height,
    previous.center,
    Math.ceil(previous.major * 3)
  )
  const source = new cv.Mat(cropHeight, cropWidth, cv.CV_8UC1)
  const filtered = new cv.Mat()
  let prepared: Uint8Array
  try {
    source.data.set(crop)
    cv.GaussianBlur(source, filtered, new cv.Size(5, 5), 0)
    prepared = Uint8Array.from(filtered.data, (value) =>
      Math.max(0, Math.min(255, 128 + (value - intensity) * 4))
    )
  } finally {
    source.delete()
    filtered.delete()
  }
  const identity: PupilRimIdentity = {
    minimumIntensity: Math.max(0, (options.pupilIntensityLow ?? intensity) - 8),
    maximumIntensity: Math.min(255, intensity + 16),
    reflectionLimit,
    reference: previous,
  }
  for (const { ellipse: seed } of seeds.slice(0, 3)) {
    const fit = trackPupilRim(
      cv,
      prepared,
      cropWidth,
      cropHeight,
      { ...seed, center: [seed.center[0] - left, seed.center[1] - top] },
      anchor,
      true,
      null,
      null,
      1.7
    )
    if (!fit || fit.shapeObserved !== false) {
      continue
    }
    const toFrame = ([x, y]: Point): Point => [x + left, y + top]
    const ellipse = { ...fit.ellipse, center: toFrame(fit.ellipse.center) }
    const appearance = pupilContrast(gray, width, height, ellipse)
    const visible = darkPupilBoundary(
      gray,
      width,
      height,
      ellipse,
      identity,
      true
    )
    const wide = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      reflectionLimit,
      2.5,
      3
    )
    const narrow = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      reflectionLimit,
      1,
      2
    )
    if (
      appearance.contrast < 5 ||
      appearance.homogeneity < 0.6 ||
      appearance.coreCutoff !== null ||
      Math.abs(appearance.interior - intensity) > 16 ||
      wide.support < 0.45 ||
      narrow.support < 0.4 ||
      visible.support < 0.125 ||
      visible.arcCondition < 0.2 ||
      visible.persistentFraction < 0.95
    ) {
      continue
    }
    return {
      ...fit,
      ellipse,
      points: fit.points.map(toFrame),
      refined: fit.refined.map(toFrame),
    }
  }
  return null
}
/** Measure a noise-limited pupil locally, then validate its rim on untouched pixels. */
function recoverDenoisedPupil(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  options: PupilDetectionOptions,
  recentOnly = false
): PupilCandidate | null {
  const {
    previous,
    trackingAnchor: anchor,
    pupilIntensity: intensity,
  } = options
  if (
    !anchor ||
    !options.trackingAnchorConfirmed ||
    intensity === undefined ||
    (recentOnly && intensity > 60)
  ) {
    return null
  }
  const seeds = recentOnly
    ? []
    : localPupilSeeds(gray, width, height, anchor, anchor.major * 1.4).slice(
        0,
        3
      )
  const candidates = [...(previous ? [previous] : []), ...seeds]
  let best: PupilCandidate | null = null
  let previousCandidate: PupilCandidate | null = null
  for (const [index, seed] of candidates.entries()) {
    const isPrevious = index === 0 && !!previous
    const shape = isPrevious
      ? seed
      : (localPupilShape(gray, width, height, seed) ?? seed)
    // A circular search seed can include iris around an oblique pupil. Check
    // the estimated pupil interior, then validate the final fit on raw pixels.
    const appearance = pupilContrast(gray, width, height, shape)
    if (
      appearance.contrast < 5 ||
      // Glare can raise contrast around an occluded but recently observed
      // pupil. Let late recovery try its full shape before abandoning it.
      ((recentOnly || !isPrevious) &&
        appearance.contrast > (recentOnly ? 10 : 20)) ||
      appearance.homogeneity < 0.7 ||
      appearance.coreCutoff !== null
    ) {
      continue
    }
    const reflection = recentOnly
      ? 0
      : nearbyReflectionSupport(
          gray,
          width,
          height,
          shape,
          Math.max(appearance.reflectionLimit, appearance.interior + 40)
        )
    if (isPrevious && appearance.contrast > 20 && reflection < 0.25) {
      continue
    }
    const changedExposure =
      !recentOnly &&
      appearance.interior < intensity - 12 &&
      appearance.homogeneity >= 0.8 &&
      boundaryEvidence(
        gray,
        width,
        height,
        shape,
        appearance.reflectionLimit,
        2.5,
        3
      ).support >= 0.9
    if (Math.abs(appearance.interior - intensity) > 12 && !changedExposure) {
      continue
    }
    const { crop, cropWidth, cropHeight, left, top } = copyPupilPatch(
      gray,
      width,
      height,
      seed.center,
      Math.ceil(Math.max(seed.major, anchor.major) * 1.8)
    )
    const source = new cv.Mat(cropHeight, cropWidth, cv.CV_8UC1)
    const denoised = new cv.Mat()
    let prepared: Uint8Array
    try {
      source.data.set(crop)
      // Suppress sensor noise before bounded gain; do not sharpen noise or
      // change the raw image used for appearance and corneal reflections.
      cv.GaussianBlur(source, denoised, new cv.Size(7, 7), 0)
      prepared = Uint8Array.from(denoised.data, (value) =>
        Math.max(0, Math.min(255, 128 + (value - appearance.interior) * 4))
      )
    } finally {
      source.delete()
      denoised.delete()
    }
    const local: Ellipse = {
      ...shape,
      center: [shape.center[0] - left, shape.center[1] - top],
    }
    let fit = trackPupilRim(
      cv,
      prepared,
      cropWidth,
      cropHeight,
      local,
      anchor,
      true,
      null,
      null,
      1.7
    )
    if (fit?.shapeObserved === false) {
      // The first pass may only recenter the old shape. Measure the current
      // axes once more from that observed pose, using the same small patch.
      const refined = trackPupilRim(
        cv,
        prepared,
        cropWidth,
        cropHeight,
        fit.ellipse,
        anchor,
        true,
        null,
        null,
        1.7
      )
      if (refined && refined.shapeObserved !== false) {
        fit = refined
      }
    }
    if (
      recentOnly &&
      (!fit || fit.shapeObserved === false || fit.ellipse.confidence < 0.82)
    ) {
      continue
    }
    // A partial fit may translate a recently observed shape, but cannot seed
    // a new track or refresh size/brightness from a single eyelid arc.
    if (
      !fit ||
      (fit.shapeObserved === false &&
        !(isPrevious && (options.previousAgeMs ?? 0) <= 150))
    ) {
      const measured = detectSpatialPupil(
        cv,
        prepared,
        cropWidth,
        cropHeight,
        0,
        {
          thresholdMode: "auto",
          expectedCenter: [seed.center[0] - left, seed.center[1] - top],
          centerRadius: seed.major * 0.7,
          minRadius: anchor.major * 0.75,
          maxRadius: anchor.major * 1.3,
          includePreviewMasks: false,
        }
      )
      fit = measured.ellipse
        ? {
            ellipse: measured.ellipse,
            points: measured.contour,
            refined: measured.refined,
            index: 0,
            score: 0,
          }
        : null
    }
    if (!fit) {
      continue
    }
    // The contrast exception exists to preserve a partly hidden known shape;
    // it must not turn a reflection fragment into a newly measured ellipse.
    if (isPrevious && appearance.contrast > 20 && fit.shapeObserved !== false) {
      continue
    }
    const toFrame = ([x, y]: Point): Point => [x + left, y + top]
    const ellipse = { ...fit.ellipse, center: toFrame(fit.ellipse.center) }
    if (
      ellipse.major < anchor.major * 0.75 ||
      ellipse.major > anchor.major * 1.3 ||
      ellipse.minor < anchor.minor * 0.4 ||
      // A distant faint patch needs a compact reflection or a strongly
      // measured darker rim that can supersede stale brightness memory.
      (previous &&
        reflection < 0.25 &&
        !changedExposure &&
        Math.hypot(
          ellipse.center[0] - previous.center[0],
          ellipse.center[1] - previous.center[1]
        ) >
          Math.max(anchor.major, previous.major) * 3)
    ) {
      continue
    }
    const observed = pupilContrast(gray, width, height, ellipse)
    const rim = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      observed.reflectionLimit,
      2.5,
      3
    )
    const narrow = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      observed.reflectionLimit,
      1,
      2
    )
    const brightnessTolerance = Math.max(
      4,
      2 * (intensity - (options.pupilIntensityLow ?? intensity)),
      // A measured low-contrast pupil can brighten slightly as the eye moves.
      // Scale the extra allowance by its separation from the surrounding iris.
      observed.contrast * 0.5
    )
    const fullRim = fit.shapeObserved !== false && ellipse.confidence >= 0.85
    // Overriding brightness memory requires agreement at both sampling widths;
    // a broad dark corner can have an apparent rim only at the wider spacing.
    const exposureObserved =
      changedExposure && fullRim && rim.support >= 0.85 && narrow.support >= 0.8
    // A jump that also enlarges the rim can be a merged eyelid corner. Normal
    // translations and constriction still use the established faint-rim test.
    const expandedBeyondDiameter =
      previous &&
      (options.previousAgeMs ?? 0) <= 50 &&
      ellipse.major > previous.major * 1.1 &&
      Math.hypot(
        ellipse.center[0] - previous.center[0],
        ellipse.center[1] - previous.center[1]
      ) >
        previous.major * 2
    const distantUnverifiedFit =
      !isPrevious &&
      intensity >= glareRecoveryIntensityFloor &&
      (!previous ||
        Math.hypot(
          ellipse.center[0] - previous.center[0],
          ellipse.center[1] - previous.center[1]
        ) >
          previous.major * 1.5) &&
      (!fullRim ||
        narrow.support < 0.75 ||
        rim.support < 0.85 ||
        ellipse.minor < anchor.minor * 0.6) &&
      nearbyReflectionSupport(
        gray,
        width,
        height,
        ellipse,
        Math.max(observed.reflectionLimit, observed.interior + 35)
      ) < 0.42
    if (
      observed.contrast < 5 ||
      observed.homogeneity < 0.7 ||
      observed.coreCutoff !== null ||
      (Math.abs(observed.interior - intensity) > 12 && !exposureObserved) ||
      (observed.pupilIntensity ?? Infinity) > intensity + brightnessTolerance ||
      rim.support < (fullRim ? 0.7 : 0.8) ||
      rim.contrast < 5 ||
      narrow.support < (fullRim ? 0.5 : 0.55) ||
      distantUnverifiedFit ||
      (expandedBeyondDiameter &&
        reflection < 0.25 &&
        !(fullRim && rim.support >= 0.85 && narrow.support >= 0.8))
    ) {
      continue
    }
    const candidate: PupilCandidate = {
      ...fit,
      ellipse,
      points: fit.points.map(toFrame),
      refined: fit.refined.map(toFrame),
      score:
        reflection >= 0.25 || changedExposure
          ? rim.support *
            narrow.support *
            Math.min(20, rim.contrast) *
            observed.homogeneity *
            (fullRim ? 1 : 0.75) *
            (1 + reflection * 0.5)
          : rim.support * narrow.support * Math.min(10, rim.contrast),
    }
    if (isPrevious) {
      previousCandidate = candidate
    }
    // Without an independent cue, keep the existing local continuation. A
    // different faint blob alone is not evidence that the eye changed targets.
    if (
      previousCandidate &&
      previousCandidate.ellipse.confidence >= 0.82 &&
      !isPrevious &&
      reflection < 0.25 &&
      !changedExposure
    ) {
      continue
    }
    if (!best || candidate.score > best.score) {
      best = candidate
    }
    if (recentOnly && index === 0 && ellipse.confidence >= 0.82) {
      return best
    }
  }
  return best
}
/** Refit a recently observed pupil when its edge softens under the lid or glare. */
function recoverFaintTrackedRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  anchor: Ellipse,
  pupilIntensity: number
): PupilCandidate | null {
  let pose = previous
  let bestScore = 0
  const step = Math.max(3, Math.round(previous.minor * 0.35))
  // Use the measured axes to shortlist a center before fitting a wider profile.
  for (const dy of [-step, 0, step]) {
    for (const dx of [-2 * step, -step, 0, step, 2 * step]) {
      const center: Point = [previous.center[0] + dx, previous.center[1] + dy]
      const shifted = { ...previous, center }
      const rim = boundaryEvidence(gray, width, height, shifted, Infinity, 2.5)
      const score = rim.support * Math.min(14, rim.contrast)
      if (rim.support >= 0.63 && score > bestScore) {
        bestScore = score
        pose = shifted
      }
    }
  }
  let fitted = trackPupilRim(
    cv,
    gray,
    width,
    height,
    pose,
    anchor,
    true,
    null,
    null,
    3.5
  )
  if (!fitted && bestScore > 0) {
    const { crop, cropWidth, cropHeight, left, top } = copyPupilPatch(
      gray,
      width,
      height,
      pose.center,
      Math.ceil(pose.major * 1.65)
    )
    const prepared = prepareIrLocalEye(
      cv,
      crop,
      cropWidth,
      cropHeight,
      0.85,
      true
    )
    if (prepared) {
      const localPose: Ellipse = {
        ...pose,
        center: [pose.center[0] - left, pose.center[1] - top],
      }
      const patchFit = trackPupilRim(
        cv,
        prepared,
        cropWidth,
        cropHeight,
        localPose,
        anchor,
        true,
        null,
        null,
        1.7
      )
      if (patchFit) {
        const toFrame = ([x, y]: Point): Point => [x + left, y + top]
        fitted = {
          ...patchFit,
          ellipse: {
            ...patchFit.ellipse,
            center: toFrame(patchFit.ellipse.center),
          },
          points: patchFit.points.map(toFrame),
          refined: patchFit.refined.map(toFrame),
        }
      }
    }
  }
  if (!fitted) {
    return null
  }
  const ellipse = fitted.ellipse
  if (
    Math.hypot(
      ellipse.center[0] - previous.center[0],
      ellipse.center[1] - previous.center[1]
    ) >
      previous.major * 0.9 ||
    ellipse.major < previous.major * 0.8 ||
    ellipse.major > previous.major * 1.2 ||
    ellipse.minor < previous.minor * 0.72 ||
    ellipse.minor > previous.minor * 1.22 ||
    !compatiblePupilScale(ellipse, anchor, true)
  ) {
    return null
  }
  // Verify contrast and rim coverage on the unfiltered pixels.
  const appearance = pupilContrast(gray, width, height, ellipse)
  if (
    appearance.contrast < 9 ||
    appearance.homogeneity < 0.72 ||
    appearance.coreCutoff !== null ||
    Math.abs(appearance.interior - pupilIntensity) > 14
  ) {
    return null
  }
  const rim = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    appearance.reflectionLimit,
    2.5
  )
  return rim.support >= 0.7 && rim.contrast >= 8 ? fitted : null
}
/** Estimate the orientation of a foreshortened pupil before measuring its rim. */
function localPupilShape(
  gray: Uint8Array,
  width: number,
  height: number,
  seed: Ellipse
): Ellipse | null {
  const [cx, cy] = seed.center
  const radius = seed.major
  const inside: number[] = []
  const outside: number[] = []
  for (let i = 0; i < rimDirections.length; i += 8) {
    const [x, y] = rimDirections[i]
    const inner = sampleGray(
      gray,
      width,
      height,
      cx + x * radius * 0.28,
      cy + y * radius * 0.28
    )
    const outer = sampleGray(
      gray,
      width,
      height,
      cx + x * radius * 1.2,
      cy + y * radius * 1.2
    )
    if (inner !== null && outer !== null) {
      inside.push(inner)
      outside.push(outer)
    }
  }
  if (inside.length < 6) {
    return null
  }
  inside.sort((a, b) => a - b)
  outside.sort((a, b) => a - b)
  const core = inside[2]
  const surround = outside[Math.floor(outside.length / 2)]
  if (surround - core < 8) {
    return null
  }
  const cutoff = (core + surround) / 2
  const limit = Math.floor(radius)
  let weight = 0
  let sx = 0
  let sy = 0
  let xx = 0
  let xy = 0
  let yy = 0
  for (let y = -limit; y <= limit; y++) {
    for (let x = -limit; x <= limit; x++) {
      if (x * x + y * y > radius * radius) {
        continue
      }
      const w = Math.min(8, cutoff - gray[(cy + y) * width + cx + x])
      if (w <= 0) {
        continue
      }
      weight += w
      sx += x * w
      sy += y * w
      xx += x * x * w
      xy += x * y * w
      yy += y * y * w
    }
  }
  if (!weight) {
    return null
  }
  sx /= weight
  sy /= weight
  xx = xx / weight - sx * sx
  xy = xy / weight - sx * sy
  yy = yy / weight - sy * sy
  const spread = Math.hypot(xx - yy, 2 * xy)
  return {
    center: [cx + sx, cy + sy],
    major: Math.sqrt(2 * (xx + yy + spread)),
    minor: Math.sqrt(2 * Math.max(0, xx + yy - spread)),
    angle: Math.atan2(2 * xy, xx - yy) / 2,
    confidence: 0,
  }
}
function copyPupilPatch(
  gray: Uint8Array,
  width: number,
  height: number,
  center: Point,
  radius: number,
  sampleRed?: PupilDetectionOptions["sampleRed"]
) {
  const x = Math.round(center[0])
  const y = Math.round(center[1])
  const left = Math.max(0, x - radius)
  const top = Math.max(0, y - radius)
  const cropWidth = Math.min(width, x + radius) - left
  const cropHeight = Math.min(height, y + radius) - top
  const crop = new Uint8Array(cropWidth * cropHeight)
  for (let row = 0; row < cropHeight; row++) {
    if (sampleRed) {
      for (let col = 0; col < cropWidth; col++) {
        crop[row * cropWidth + col] = Math.min(
          255,
          1.2 * sampleRed(left + col, top + row)
        )
      }
    } else {
      const start = (top + row) * width + left
      crop.set(gray.subarray(start, start + cropWidth), row * cropWidth)
    }
  }
  return { crop, cropWidth, cropHeight, left, top }
}
/** Fit in a small, contrast-corrected patch and verify the ellipse on the original image. */
function recoverLocalIlluminationPupil(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  seed: Ellipse,
  anchor: Ellipse,
  maxRadius: number,
  { sampleRed, unevenLight }: LocalPupilRecoveryOptions = {}
): PupilCandidate | null {
  const [x, y] = seed.center
  const { crop, cropWidth, cropHeight, left, top } = copyPupilPatch(
    gray,
    width,
    height,
    seed.center,
    Math.ceil(seed.major * (unevenLight ? 1.8 : 1.5)),
    sampleRed
  )
  const prepared = sampleRed
    ? crop
    : prepareIrLocalEye(cv, crop, cropWidth, cropHeight, 0.85, true)
  if (!prepared) {
    return null
  }
  const measured = detectSpatialPupil(cv, prepared, cropWidth, cropHeight, 0, {
    thresholdMode: "auto",
    // Anatomical bounds also prevent a second local recovery inside this patch.
    expectedCenter: [x - left, y - top],
    centerRadius: seed.major * (unevenLight ? 0.72 : 0.7),
    minRadius: anchor.major * 0.6,
    maxRadius: Math.min(
      maxRadius * 1.15,
      unevenLight ? anchor.major * 1.35 : seed.major * 1.3,
      anchor.major * 1.4
    ),
    includePreviewMasks: false,
  })
  if (!measured.ellipse || measured.ellipse.confidence < 0.84) {
    return null
  }
  const toFrame = ([px, py]: Point): Point => [px + left, py + top]
  const ellipse = {
    ...measured.ellipse,
    center: toFrame(measured.ellipse.center),
  }
  if (
    ellipse.major < anchor.major * 0.6 ||
    !compatiblePupilScale(ellipse, anchor, true)
  ) {
    return null
  }
  const appearance = pupilContrast(gray, width, height, ellipse)
  if (unevenLight) {
    // Lighting correction can turn a lid or glint into a plausible contour.
    // Require a substantial dark core and distributed support on raw pixels.
    if (
      appearance.interior < dimPupilIntensityLimit ||
      appearance.contrast < 18 ||
      appearance.homogeneity < 0.6 ||
      appearance.coreCutoff !== null ||
      ellipse.minor < Math.max(0.5 * ellipse.major, 0.65 * anchor.minor) ||
      ellipse.major < anchor.major * 0.75
    ) {
      return null
    }
    const narrow = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      appearance.reflectionLimit,
      1,
      3
    )
    const rim = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      appearance.reflectionLimit,
      2.5,
      5
    )
    if (narrow.support < 0.68 || rim.support < 0.75 || rim.contrast < 12) {
      return null
    }
    const recentFit = unevenLight.recent
    const continuesStrongRim =
      recentFit &&
      Math.hypot(
        recentFit.center[0] - ellipse.center[0],
        recentFit.center[1] - ellipse.center[1]
      ) <=
        recentFit.major * 0.75 &&
      narrow.support >= 0.8 &&
      rim.support >= 0.85
    // A distant patch must have a corneal cue as well as a measured rim.
    // Reflections only corroborate a candidate that passed the raw rim checks.
    if (
      !continuesStrongRim &&
      nearbyReflectionSupport(
        gray,
        width,
        height,
        ellipse,
        Math.max(appearance.reflectionLimit, appearance.interior + 35)
      ) < 0.42
    ) {
      return null
    }
    ellipse.confidence = Math.min(ellipse.confidence, 0.66 + 0.3 * rim.support)
    return {
      ellipse,
      points: measured.contour.map(toFrame),
      refined: measured.refined.map(toFrame),
      index: 0,
      score: narrow.support * rim.support * Math.min(25, appearance.contrast),
    }
  }
  if (
    appearance.contrast < (sampleRed ? 8 : 10) ||
    appearance.interior > (sampleRed ? 32 : dimPupilIntensityLimit) ||
    appearance.homogeneity < 0.65 ||
    appearance.coreCutoff !== null
  ) {
    return null
  }
  const minimumRimSupport = Math.max(
    sampleRed ? 0.49 : 0.58,
    (sampleRed ? 6 : 9.5) / appearance.contrast
  )
  let rim = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    appearance.reflectionLimit,
    1.7
  )
  if (
    sampleRed &&
    (rim.support < minimumRimSupport || rim.contrast < 8) &&
    boundaryEvidence(
      prepared,
      cropWidth,
      cropHeight,
      measured.ellipse,
      Infinity,
      1.7
    ).support >= 0.75
  ) {
    // A clear red rim can coincide with a softer transition in luminance.
    rim = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      appearance.reflectionLimit,
      2.5
    )
  }
  if (rim.support < minimumRimSupport || rim.contrast < 8) {
    return null
  }
  ellipse.confidence = Math.min(ellipse.confidence, 0.7 + 0.25 * rim.support)
  return {
    ellipse,
    points: measured.contour.map(toFrame),
    refined: measured.refined.map(toFrame),
    index: 0,
    score: rim.support * Math.min(appearance.contrast, 28),
  }
}
/** Recover a glare-split pupil using outward edges around its remembered scale. */
function recoverAnchoredPupilRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  seed: Ellipse,
  anchor: Ellipse
): PupilCandidate | null {
  const angle =
    localPupilShape(gray, width, height, seed)?.angle ?? anchor.angle
  const shift = anchor.major * 0.22
  const offsets = [0, -shift, shift]
  let pose: Ellipse | null = null
  let poseScore = 0
  // Thresholds can split the pupil at a reflection. Shortlist a pose from
  // outward edge samples within one pupil-sized neighborhood instead.
  for (const scale of [1, 0.82, 1.17]) {
    const major = anchor.major * scale
    for (const minor of [anchor.minor * scale, major * 0.55]) {
      for (const dx of offsets) {
        for (const dy of offsets) {
          const ellipse: Ellipse = {
            center: [seed.center[0] + dx, seed.center[1] + dy],
            major,
            minor,
            angle,
            confidence: 0,
          }
          const wide = boundaryEvidence(
            gray,
            width,
            height,
            ellipse,
            Infinity,
            2.3,
            4
          )
          if (wide.support < 0.72 || wide.contrast < 9) {
            continue
          }
          const narrow = boundaryEvidence(
            gray,
            width,
            height,
            ellipse,
            Infinity,
            1,
            3
          )
          const score =
            narrow.support * wide.support * Math.min(15, wide.contrast)
          if (score > poseScore) {
            pose = ellipse
            poseScore = score
          }
        }
      }
    }
  }
  if (!pose) {
    return null
  }
  const measured = trackPupilRim(
    cv,
    gray,
    width,
    height,
    pose,
    anchor,
    true,
    null,
    null,
    1.7
  )
  // Prefer observed axes, but keep the verified pose when a glint breaks the
  // edge fit into a fragment. Only a complete fit can update shape history.
  const hypotheses = measured ? [measured.ellipse, pose] : [pose]
  for (const ellipse of hypotheses) {
    if (
      ellipse.major < anchor.major * 0.78 ||
      ellipse.major > anchor.major * 1.25 ||
      ellipse.minor < Math.max(ellipse.major * 0.43, anchor.minor * 0.6)
    ) {
      continue
    }
    const appearance = pupilContrast(gray, width, height, ellipse)
    if (
      appearance.contrast < 14 ||
      appearance.homogeneity < 0.6 ||
      appearance.coreCutoff !== null
    ) {
      continue
    }
    const points: Point[] = []
    const wide = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      appearance.reflectionLimit,
      2.5,
      5
    )
    const narrow = boundaryEvidence(
      gray,
      width,
      height,
      ellipse,
      appearance.reflectionLimit,
      1,
      3,
      points
    )
    if (wide.support < 0.79 || wide.contrast < 10 || narrow.support < 0.65) {
      continue
    }
    const completeRim =
      narrow.support >= 0.88 && wide.support >= 0.9 && wide.contrast >= 15
    const reflection = nearbyReflectionSupport(
      gray,
      width,
      height,
      ellipse,
      Math.max(appearance.reflectionLimit, appearance.interior + 35)
    )
    const shapeObserved =
      ellipse === measured?.ellipse && measured.shapeObserved !== false
    if (
      ((!shapeObserved || !completeRim) && reflection < 0.48) ||
      (appearance.homogeneity < 0.64 &&
        (reflection < 0.65 || narrow.support < 0.8))
    ) {
      continue
    }
    return {
      ellipse: {
        ...ellipse,
        confidence: shapeObserved ? 0.66 + 0.3 * wide.support : 0.84,
      },
      points: shapeObserved ? measured.points : points,
      refined: shapeObserved ? measured.refined : points,
      shapeObserved,
      index: 0,
      score:
        narrow.support *
        wide.support *
        Math.min(24, appearance.contrast) *
        (1 + 0.3 * reflection),
    }
  }
  return null
}

/** Recover a recent rim from current red pixels when luminance masks lose its shape. */
function recoverRecentRedRim(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  previous: Ellipse,
  sampleRed: NonNullable<PupilDetectionOptions["sampleRed"]>
): PupilCandidate | null {
  const { crop, cropWidth, cropHeight, left, top } = copyPupilPatch(
    gray,
    width,
    height,
    previous.center,
    Math.ceil(previous.major * 1.6),
    sampleRed
  )
  const local: Ellipse = {
    ...previous,
    center: [previous.center[0] - left, previous.center[1] - top],
  }
  const fit = trackPupilRim(
    cv,
    crop,
    cropWidth,
    cropHeight,
    local,
    local,
    true,
    null,
    null,
    1.7
  )
  if (
    !fit ||
    fit.ellipse.confidence < (fit.shapeObserved === false ? 0.78 : 0.84)
  ) {
    return null
  }
  const toFrame = ([x, y]: Point): Point => [x + left, y + top]
  const ellipse = { ...fit.ellipse, center: toFrame(fit.ellipse.center) }
  if (
    ellipse.major < previous.major * 0.8 ||
    Math.hypot(
      ellipse.center[0] - previous.center[0],
      ellipse.center[1] - previous.center[1]
    ) >
      previous.major * 0.5
  ) {
    return null
  }
  const appearance = pupilContrast(gray, width, height, ellipse)
  if (
    appearance.contrast < 8 ||
    appearance.interior > 32 ||
    appearance.homogeneity < 0.65 ||
    appearance.coreCutoff !== null
  ) {
    return null
  }
  const rim = boundaryEvidence(
    gray,
    width,
    height,
    ellipse,
    appearance.reflectionLimit,
    2.5
  )
  const redRim = boundaryEvidence(
    crop,
    cropWidth,
    cropHeight,
    fit.ellipse,
    Infinity,
    1.7
  )
  if (
    rim.support < 0.58 ||
    rim.contrast < 8 ||
    redRim.support < 0.75 ||
    redRim.contrast < 12
  ) {
    return null
  }
  ellipse.confidence = Math.min(
    ellipse.confidence,
    fit.shapeObserved === false
      ? maxPartialConfidence
      : 0.7 + 0.25 * rim.support
  )
  return {
    ...fit,
    ellipse,
    points: fit.points.map(toFrame),
    refined: fit.refined.map(toFrame),
    score: ellipse.confidence,
  }
}
function rimMask(points: Point[], width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (const [x, y] of points) {
    const ix = Math.round(x)
    const iy = Math.round(y)
    if (ix >= 0 && iy >= 0 && ix < width && iy < height) {
      mask[iy * width + ix] = 255
    }
  }
  return mask
}
export function detectSpatialPupil(
  cv: CV,
  gray: Uint8Array,
  width: number,
  height: number,
  thresholdOffset: number,
  options: PupilDetectionOptions = {}
): Detection {
  const result: Detection = {
    ellipse: null,
    seed: null,
    contour: [],
    refined: [],
    previews: [],
    selected: -1,
    reason: "Pupil not found",
  }
  if (width < 24 || height < 24 || gray.length !== width * height) {
    return { ...result, reason: "Select a larger eye region" }
  }
  const manual = options.thresholdMode === "manual"
  const unconstrainedAuto =
    !manual &&
    !options.centerRegion &&
    options.centerRadius === undefined &&
    options.minRadius === undefined &&
    options.maxRadius === undefined
  const localRecoveryAllowed = unconstrainedAuto && thresholdOffset === 0
  const dimHistory =
    localRecoveryAllowed &&
    options.pupilIntensity !== undefined &&
    options.pupilIntensity <= dimPupilIntensityLimit
  const supportedSize = (ellipse: Ellipse, confidence = ellipse.confidence) => {
    const anchor = options.trackingAnchor
    // A dark lid can merge with the pupil at a corner. Require strong current
    // evidence before accepting a sudden expansion beyond both known sizes.
    return (
      !dimHistory ||
      !options.trackingAnchorConfirmed ||
      !anchor ||
      !options.previous ||
      ellipse.major <= anchor.major * 1.3 ||
      ellipse.major <= options.previous.major * 1.25 ||
      confidence >= 0.88
    )
  }
  const partialReference =
    !manual &&
    options.trackingAnchorConfirmed &&
    options.previous &&
    (options.previousShapeAgeMs ?? 0) > 200 &&
    (options.previousShapeAgeMs ?? 0) > (options.previousAgeMs ?? 0) &&
    (options.previousAgeMs ?? 0) <= 750
      ? options.previous
      : null
  const partialPatch = partialReference
    ? darkestPatch(gray, width, height, 0, options.centerRegion)
    : null
  const partialAppearance = partialReference
    ? pupilContrast(gray, width, height, partialReference)
    : null
  // Only an independently supported complete current rim may refresh exposure.
  // A cap hidden beneath the lid must retain the last full-rim glare ceiling.
  const currentFullAppearance = (() => {
    if (
      !partialReference ||
      !partialAppearance ||
      partialAppearance.contrast < 12 ||
      partialAppearance.homogeneity < 0.6 ||
      partialAppearance.coreCutoff !== null
    ) {
      return null
    }
    if (
      boundaryEvidence(
        gray,
        width,
        height,
        partialReference,
        partialAppearance.reflectionLimit
      ).support >= 0.75
    ) {
      return partialAppearance
    }
    if (
      partialAppearance.reflectionLimit <= (options.pupilReflectionLimit ?? 255)
    ) {
      return null
    }
    // Exposure and eye movement can occur together. Allow one bounded profile
    // with current brightness, requiring a full rim that preserves both axes.
    const refreshed = trackPupilRim(
      cv,
      gray,
      width,
      height,
      partialReference,
      options.trackingAnchor ?? partialReference,
      false,
      null,
      {
        minimumIntensity: Math.max(
          0,
          (partialAppearance.pupilIntensityLow ?? 0) - 8
        ),
        maximumIntensity: Math.min(
          255,
          (partialAppearance.pupilIntensity ?? 0) + 16
        ),
        reflectionLimit: partialAppearance.reflectionLimit,
        reference: partialReference,
      }
    )
    if (!refreshed || refreshed.shapeObserved === false) {
      return null
    }
    const ellipse = refreshed.ellipse
    if (
      ellipse.major / partialReference.major < 0.9 ||
      ellipse.major / partialReference.major > 1.15 ||
      ellipse.minor / partialReference.minor < 0.9 ||
      ellipse.minor / partialReference.minor > 1.15
    ) {
      return null
    }
    const appearance = pupilContrast(gray, width, height, ellipse)
    return strongPupilEvidence(
      ellipse,
      appearance,
      boundaryEvidence(gray, width, height, ellipse, appearance.reflectionLimit)
    )
      ? appearance
      : null
  })()
  const learnedIntensity =
    options.pupilIntensity !== undefined &&
    Number.isFinite(options.pupilIntensity)
      ? options.pupilIntensity
      : undefined
  const currentIntensity =
    currentFullAppearance?.pupilIntensity ?? learnedIntensity
  let lowerIntensity =
    currentFullAppearance?.pupilIntensityLow ??
    currentIntensity ??
    partialPatch?.value ??
    0
  if (
    !currentFullAppearance &&
    options.pupilIntensityLow !== undefined &&
    Number.isFinite(options.pupilIntensityLow)
  ) {
    lowerIntensity = options.pupilIntensityLow
  }
  let identity: PupilRimIdentity | null = null
  if (partialReference && partialPatch) {
    identity = {
      minimumIntensity: Math.max(0, lowerIntensity - 8),
      maximumIntensity: Math.min(
        255,
        currentIntensity !== undefined
          ? currentIntensity + 16
          : partialPatch.value + 25
      ),
      // A partially covered interior can no longer estimate iris brightness.
      // Retain its accepted full-rim glare ceiling instead of admitting the lid.
      reflectionLimit:
        currentFullAppearance?.reflectionLimit ??
        options.pupilReflectionLimit ??
        partialAppearance!.reflectionLimit,
      reference: partialReference,
    }
  }
  const withinBounds = (ellipse: Ellipse) =>
    (options.centerRegion === undefined ||
      pointInPolygon(ellipse.center, options.centerRegion)) &&
    (options.minRadius === undefined || ellipse.major >= options.minRadius) &&
    (options.maxRadius === undefined || ellipse.major <= options.maxRadius) &&
    (options.expectedCenter === undefined ||
      options.centerRadius === undefined ||
      Math.hypot(
        ellipse.center[0] - options.expectedCenter[0],
        ellipse.center[1] - options.expectedCenter[1]
      ) <= options.centerRadius)
  const compatibleScale = (ellipse: Ellipse) =>
    manual ||
    compatiblePupilScale(
      ellipse,
      options.trackingAnchor,
      options.trackingAnchorConfirmed
    )
  const compatibleAppearance = (
    ellipse: Ellipse,
    appearance: ReturnType<typeof pupilContrast>
  ) =>
    manual ||
    !options.trackingAnchorConfirmed ||
    !options.trackingAnchor ||
    ellipse.major <= options.trackingAnchor.major * 1.1 ||
    appearance.coreCutoff === null ||
    appearance.homogeneity >= 0.6
  const trackedResult = (tracked: PupilCandidate): Detection => {
    const mask =
      options.includePreviewMasks !== false
        ? rimMask(tracked.refined, width, height)
        : undefined
    const appearance = pupilContrast(gray, width, height, tracked.ellipse)
    return {
      ...result,
      fullShapeSearched: result.fullShapeSearched ?? false,
      shapeObserved: tracked.shapeObserved !== false,
      pupilIntensity:
        tracked.shapeObserved !== false ? appearance.pupilIntensity : undefined,
      pupilIntensityLow:
        tracked.shapeObserved !== false
          ? appearance.pupilIntensityLow
          : undefined,
      pupilReflectionLimit:
        tracked.shapeObserved !== false
          ? appearance.reflectionLimit
          : undefined,
      strongEvidence:
        tracked.shapeObserved !== false &&
        strongPupilEvidence(
          tracked.ellipse,
          appearance,
          boundaryEvidence(
            gray,
            width,
            height,
            tracked.ellipse,
            identity?.reflectionLimit ?? appearance.reflectionLimit
          )
        ),
      ellipse: tracked.ellipse,
      seed: tracked.ellipse.center,
      contour: tracked.points,
      refined: tracked.refined,
      selected: 0,
      previews: [
        {
          label: "Tracked rim",
          method: "tracking",
          threshold: appearance.cutoff,
          score: tracked.ellipse.confidence,
          ...(mask ? { mask } : {}),
        },
      ],
      reason: "Pupil found",
    }
  }
  const recent =
    !manual && options.previous && (options.previousAgeMs ?? 0) <= 150
      ? options.previous
      : null
  const canRetainShape = (options.previousShapeAgeMs ?? 0) <= 200 || !!identity
  let weakTracked: PupilCandidate | null = null
  if (recent) {
    const tracked = trackPupilRim(
      cv,
      gray,
      width,
      height,
      recent,
      options.trackingAnchor ?? recent,
      false,
      null,
      identity
    )
    if (
      tracked &&
      withinBounds(tracked.ellipse) &&
      compatibleScale(tracked.ellipse) &&
      supportedSize(tracked.ellipse) &&
      (tracked.shapeObserved !== false || canRetainShape)
    ) {
      const appearance = pupilContrast(gray, width, height, tracked.ellipse)
      if (compatibleAppearance(tracked.ellipse, appearance)) {
        if (
          identity &&
          tracked.shapeObserved === false &&
          tracked.ellipse.confidence >= maxPartialConfidence &&
          !options.refreshShape
        ) {
          return trackedResult(tracked)
        }
        if (
          tracked.shapeObserved !== false &&
          appearance.contrast >= 16 &&
          (appearance.coreCutoff === null || options.trackingAnchorConfirmed)
        ) {
          return trackedResult(tracked)
        }
        // Keep a weak fresh measurement available while stronger image evidence competes.
        tracked.score =
          (tracked.ellipse.confidence *
            (0.55 + 0.45 * Math.min(1, appearance.contrast / 60)) *
            appearance.homogeneity +
            0.12) *
          Math.log1p(Math.PI * tracked.ellipse.major * tracked.ellipse.minor)
        weakTracked = tracked
      }
    }
  }
  // A complete recent low-contrast rim can avoid the global threshold search.
  // This opt-in leaves remote and manual tracker behavior unchanged.
  if (options.lowLightTracking && recent && unconstrainedAuto) {
    const denoised = recoverDenoisedPupil(
      cv,
      gray,
      width,
      height,
      options,
      true
    )
    if (
      denoised &&
      withinBounds(denoised.ellipse) &&
      compatibleScale(denoised.ellipse) &&
      supportedSize(denoised.ellipse)
    ) {
      const found = trackedResult(denoised)
      found.previews[0].label = "Denoised rim"
      return found
    }
  }
  const regionSize = Math.min(width, height)
  // Cropping reduces the pixels searched while a confirmed pupil keeps its
  // pixel size. Leave room around the fitted rim even in a tight region.
  const frameSize = Math.min(
    options.frameShortSide ?? regionSize,
    regionSize * 2
  )
  const pupilIntensity = options.pupilIntensity ?? Infinity
  const grayCropRecovery =
    dimHistory &&
    pupilIntensity > darkChannelRecoveryLimit &&
    options.trackingAnchorConfirmed &&
    (options.trackingAnchor?.major ?? 0) > regionSize * 0.086 &&
    frameSize > regionSize
  const recoverySize =
    grayCropRecovery ||
    (dimHistory &&
      options.trackingAnchorConfirmed &&
      options.sampleRed &&
      pupilIntensity <= darkChannelRecoveryLimit)
      ? frameSize
      : regionSize
  const maxLocalRadius = recoverySize * 0.086
  const recoverLocalPupil = (): Detection | null => {
    if (!localRecoveryAllowed) {
      return null
    }
    const anchor = options.trackingAnchorConfirmed
      ? options.trackingAnchor
      : null
    if (anchor && anchor.major > maxLocalRadius) {
      return null
    }
    const reference =
      dimHistory && options.previous && (options.previousAgeMs ?? 0) <= 300
        ? options.previous
        : null
    const supportedLocation = (ellipse: Ellipse) => {
      // A track returning after a gap cannot learn a substantially larger
      // shape from the weak local-contrast search. Lids can have a smooth rim.
      if (
        options.lowLightTracking &&
        anchor &&
        !recent &&
        (ellipse.major > anchor.major * 1.3 ||
          ellipse.minor > anchor.minor * 1.45)
      ) {
        return false
      }
      if (grayCropRecovery && anchor) {
        if (
          ellipse.major < anchor.major * 0.75 ||
          ellipse.major > anchor.major * 1.25
        ) {
          return false
        }
        // Verify a larger crop candidate on the uncorrected image to reject lids.
        const appearance = pupilContrast(gray, width, height, ellipse)
        if (
          appearance.contrast < 12 ||
          Math.abs(appearance.interior - pupilIntensity) > 24
        ) {
          return false
        }
        const rim = boundaryEvidence(
          gray,
          width,
          height,
          ellipse,
          appearance.reflectionLimit,
          1.7
        )
        if (rim.support < 0.66 || rim.contrast < 9) {
          return false
        }
      }
      if (
        !reference ||
        Math.hypot(
          ellipse.center[0] - reference.center[0],
          ellipse.center[1] - reference.center[1]
        ) <=
          Math.max(reference.major, anchor?.major ?? 0) * 2.5
      ) {
        return true
      }
      // After a short loss, a distant patch needs an independently strong rim.
      // Two repeated fits can otherwise lock onto the same stationary eyelid shadow.
      if (ellipse.confidence < 0.9) {
        return false
      }
      const appearance = pupilContrast(gray, width, height, ellipse)
      return strongPupilEvidence(
        ellipse,
        appearance,
        boundaryEvidence(
          gray,
          width,
          height,
          ellipse,
          appearance.reflectionLimit
        )
      )
    }
    const seeds = localPupilSeeds(
      gray,
      width,
      height,
      anchor,
      recoverySize * 0.15
    )
    for (const seed of seeds) {
      let measured = trackPupilRim(cv, gray, width, height, seed, seed, true)
      if (
        !measured ||
        measured.shapeObserved === false ||
        measured.ellipse.confidence < 0.84
      ) {
        const oriented = localPupilShape(gray, width, height, seed)
        if (oriented) {
          measured = trackPupilRim(
            cv,
            gray,
            width,
            height,
            oriented,
            oriented,
            true,
            null,
            null,
            1.7
          )
        }
      }
      if (
        !measured ||
        measured.shapeObserved === false ||
        measured.ellipse.confidence < 0.84 ||
        measured.ellipse.major > maxLocalRadius ||
        !compatibleScale(measured.ellipse) ||
        !supportedLocation(measured.ellipse)
      ) {
        continue
      }
      const appearance = pupilContrast(gray, width, height, measured.ellipse)
      if (
        appearance.contrast < 10 ||
        appearance.contrast > 60 ||
        appearance.interior > 145 ||
        appearance.homogeneity < 0.65 ||
        appearance.coreCutoff !== null ||
        (identity &&
          !supportedFullPupilRim(
            gray,
            width,
            height,
            measured.ellipse,
            identity
          ))
      ) {
        continue
      }
      result.fullShapeSearched = true
      const found = trackedResult(measured)
      found.previews[0].label = "Local contrast"
      found.previews[0].method = "edges"
      return found
    }
    if (anchor && dimHistory) {
      let best: PupilCandidate | null = null
      for (const seed of seeds.slice(0, 2)) {
        const measured = recoverLocalIlluminationPupil(
          cv,
          gray,
          width,
          height,
          seed,
          anchor,
          maxLocalRadius
        )
        if (
          measured &&
          supportedLocation(measured.ellipse) &&
          (!best || measured.score > best.score)
        ) {
          best = measured
          if (best.score >= 18) {
            break
          }
        }
      }
      let usedRed = false
      // Some IR cameras retain a usable pupil edge in red after luminance
      // conversion. Try one small patch and still require a matching raw rim.
      if (
        !best &&
        options.sampleRed &&
        (options.pupilIntensity ?? 255) <= darkChannelRecoveryLimit &&
        seeds[0]
      ) {
        const measured = recoverLocalIlluminationPupil(
          cv,
          gray,
          width,
          height,
          seeds[0],
          anchor,
          maxLocalRadius,
          { sampleRed: options.sampleRed }
        )
        if (measured && supportedLocation(measured.ellipse)) {
          best = measured
          usedRed = true
        }
      }
      if (best) {
        result.fullShapeSearched = true
        const found = trackedResult(best)
        found.previews[0].label = usedRed
          ? "Red channel recovery"
          : "Local illumination"
        found.previews[0].method = "edges"
        return found
      }
    }
    if (options.lowLightTracking && anchor && !dimHistory) {
      let best: PupilCandidate | null = null
      for (const seed of seeds.slice(0, 2)) {
        const appearance = pupilContrast(gray, width, height, seed)
        if (
          appearance.contrast < 14 ||
          appearance.interior < dimPupilIntensityLimit
        ) {
          continue
        }
        const measured = recoverLocalIlluminationPupil(
          cv,
          gray,
          width,
          height,
          seed,
          anchor,
          maxLocalRadius,
          { unevenLight: { recent } }
        )
        if (measured && (!best || measured.score > best.score)) {
          best = measured
        }
      }
      if (best) {
        const found = trackedResult(best)
        found.previews[0].label = "Local illumination"
        found.previews[0].method = "edges"
        return found
      }
    }
    if (
      options.lowLightTracking &&
      anchor &&
      learnedIntensity !== undefined &&
      learnedIntensity >= glareRecoveryIntensityFloor
    ) {
      let best: PupilCandidate | null = null
      for (const seed of seeds.slice(0, 3)) {
        const measured = recoverAnchoredPupilRim(
          cv,
          gray,
          width,
          height,
          seed,
          anchor
        )
        if (
          measured &&
          supportedLocation(measured.ellipse) &&
          (measured.shapeObserved ||
            !recent ||
            (options.previousAgeMs ?? 0) > 50 ||
            isContinuousPupil(measured.ellipse, recent, width, height)) &&
          (!best || measured.score > best.score)
        ) {
          best = measured
        }
      }
      if (best) {
        const found = trackedResult(best)
        found.previews[0].label = "Anchored rim"
        return found
      }
    }
    return null
  }
  const patch =
    partialPatch ?? darkestPatch(gray, width, height, 0, options.centerRegion)
  if (!patch) {
    return result
  }
  result.seed = patch.point
  // Prefer the observed dark core without ruling out a pupil brighter than a lash
  // or the dark end of an illumination gradient.
  const coreSimilarity = (interior: number) =>
    0.3 + 0.7 / (1 + (Math.max(0, interior - patch.value) / 15) ** 2)
  const scaleSimilarity = (ellipse: Ellipse) =>
    !manual && options.trackingAnchorConfirmed && options.trackingAnchor
      ? 0.25 +
        0.75 *
          Math.exp(
            -3 *
              Math.abs(Math.log(ellipse.major / options.trackingAnchor.major))
          )
      : 1
  if (weakTracked) {
    weakTracked.score *=
      scaleSimilarity(weakTracked.ellipse) *
      coreSimilarity(
        pupilContrast(gray, width, height, weakTracked.ellipse).interior
      )
  }
  const cutoff = (value: number) =>
    Math.round(Math.max(0, Math.min(255, value)))
  const otsu = manual ? 0 : otsuThreshold(gray)
  // Black padding can be much darker than the pupil.
  // Keep the strict hypotheses, then search the brighter scene population.
  const foregroundPatch =
    !manual && patch.value < otsu * 0.3 && hasBlackPadding(gray, width, height)
      ? darkestPatch(gray, width, height, otsu + 1, options.centerRegion)
      : null
  const foregroundThreshold = foregroundPatch
    ? foregroundPatch.value + 30
    : Math.max(patch.value + 35, otsu * 0.8)
  const globalThresholds = manual
    ? [cutoff(thresholdOffset)]
    : [
        patch.value + 15,
        Math.max(patch.value + 25, otsu * 0.55),
        foregroundThreshold,
      ].map((value) => cutoff(value + thresholdOffset))
  const canUseLocalHistory =
    !manual && options.previous && (options.previousAgeMs ?? 0) <= 150
  const estimatedThreshold = canUseLocalHistory
    ? trackedThreshold(gray, width, height, options.previous!) + thresholdOffset
    : null
  const thresholds =
    estimatedThreshold === null
      ? globalThresholds
      : [-6, 0, 6].map((delta) => cutoff(estimatedThreshold + delta))
  const owned: CvOwnedObject[] = []
  const own = <T extends CvOwnedObject>(value: T): T => {
    owned.push(value)
    return value
  }
  try {
    result.fullShapeSearched = true
    const source = own(new cv.Mat(height, width, cv.CV_8UC1))
    source.data.set(gray)
    result.previews = thresholds.map((threshold, index) => ({
      label: manual ? "Manual" : ["Strict", "Balanced", "Relaxed"][index],
      threshold,
      method: "global",
      score: 0,
    }))
    const mask = own(new cv.Mat(height, width, cv.CV_8UC1))
    const filtered = own(new cv.Mat())
    const contours = own(new cv.MatVector())
    const hierarchy = own(new cv.Mat())
    // A large crop must not imply a large erosion kernel for a tiny pupil.
    const kernelSize = options.previous
      ? Math.min(5, Math.max(1, Math.floor(options.previous.minor * 0.12) | 1))
      : 3
    const kernel = own(
      cv.getStructuringElement(
        cv.MORPH_ELLIPSE,
        new cv.Size(kernelSize, kernelSize)
      )
    )
    const proposals: PupilProposal[] = []
    let bestCandidate: PupilCandidate | null = null
    let irregular = false
    let fragmented = false
    let seedEllipse: Ellipse | null = null
    let scaleSeed: Ellipse | null = null
    let scaleSeedScore = 0
    // Near fixations viewed from a temple can compress a complete pupil
    // below 1:5. Only accept a full contour at an established pupil scale.
    const lockedRig = options.sceneRigLocked && options.trackingAnchorConfirmed
    const consider = (
      ellipse: Ellipse,
      index: number,
      points: Point[],
      refined: Point[]
    ) => {
      if (
        !validEllipse(ellipse, width, height, lockedRig) ||
        !withinBounds(ellipse)
      ) {
        return
      }
      const anchor = options.trackingAnchor
      // The major axis changes little during a saccade. Keep its scale through
      // a blink so a tiny iris feature cannot establish a new pupil identity.
      if (!compatibleScale(ellipse)) {
        return
      }
      const appearance = pupilContrast(gray, width, height, ellipse)
      // A brighter-scene cutoff may merge pupil and iris during acquisition.
      // Without an established identity, do not promote that enclosing outline.
      if (
        foregroundPatch &&
        !options.trackingAnchorConfirmed &&
        appearance.coreCutoff !== null
      ) {
        return
      }
      if (!compatibleAppearance(ellipse, appearance)) {
        return
      }
      const boundary = boundaryEvidence(
        gray,
        width,
        height,
        ellipse,
        identity?.reflectionLimit ?? appearance.reflectionLimit
      )
      if (boundary.support < 0.55) {
        return
      }
      const contrast = Math.max(
        appearance.contrast,
        boundary.contrast * boundary.support
      )
      if (contrast < 8 || appearance.homogeneity < 0.3) {
        return
      }
      const confidence = Math.min(
        ellipse.confidence,
        0.4 + 0.6 * boundary.support
      )
      if (confidence < 0.65 || !supportedSize(ellipse, confidence)) {
        return
      }
      // A nearby, weak oversized fit often follows the eyelid shadow. A new
      // location or a strongly observed rim can still establish a larger pupil.
      if (
        !manual &&
        anchor &&
        ellipse.major > anchor.major * 1.6 &&
        confidence < 0.9 &&
        Math.hypot(
          ellipse.center[0] - (options.previous ?? anchor).center[0],
          ellipse.center[1] - (options.previous ?? anchor).center[1]
        ) <
          anchor.major * 2
      ) {
        return
      }
      const fitted = { ...ellipse, confidence }
      // Validate current pupil arcs before a reflected cap can become a new
      // full-shape reference. Outward brightness must persist beyond the rim.
      if (
        identity &&
        !supportedFullPupilRim(gray, width, height, fitted, identity)
      ) {
        return
      }
      let score =
        confidence *
        (0.55 + 0.45 * Math.min(1, contrast / 60)) *
        appearance.homogeneity
      const referenceCenter = options.previous?.center ?? options.expectedCenter
      if (referenceCenter) {
        const distance = Math.hypot(
          fitted.center[0] - referenceCenter[0],
          fitted.center[1] - referenceCenter[1]
        )
        const expectedDistance = Math.max(
          options.previous?.major ?? 0,
          Math.min(width, height) * 0.1
        )
        const position = Math.exp(-0.5 * (distance / expectedDistance) ** 2)
        const size = options.previous
          ? Math.exp(-Math.abs(Math.log(fitted.major / options.previous.major)))
          : 1
        // A small preference stabilizes a track, while stronger image evidence can beat it.
        score += 0.12 * position * size
      }
      if (index === options.previousSelected) {
        score += 0.03
      }
      // Integrated rim evidence favors a whole pupil over a few dark iris pixels.
      score *= Math.log1p(Math.PI * fitted.major * fitted.minor)
      score *= coreSimilarity(appearance.interior)
      score *= scaleSimilarity(fitted)
      const seedRadius = normalizedRadius(patch.point, fitted)
      if (seedRadius > 1) {
        score *= 0.5
      }
      if (!manual && bestCandidate) {
        const other = bestCandidate.ellipse
        const smaller = fitted.major < other.major ? fitted : other
        const larger = smaller === fitted ? other : fitted
        if (smaller.major < larger.major * 0.7 && smaller.confidence >= 0.72) {
          // Comparing the inner major radius to the outer minor radius
          // excludes two valid nested ellipses under foreshortening.
          const contained = nestedPupil(smaller, larger)
          const otherAppearance = pupilContrast(gray, width, height, other)
          const smallerInterior =
            smaller === fitted ? appearance.interior : otherAppearance.interior
          const largerInterior =
            larger === fitted ? appearance.interior : otherAppearance.interior
          // An enclosing iris can have a strong outer rim. Prefer an independently
          // supported darker pupil inside it, following PuRe's nested-pupil check.
          const largerAppearance =
            larger === fitted ? appearance : otherAppearance
          if (
            contained &&
            largerAppearance.coreCutoff !== null &&
            largerInterior - smallerInterior >= 6 &&
            (!options.trackingAnchorConfirmed ||
              !anchor ||
              larger.major > anchor.major * 1.3 ||
              largerAppearance.homogeneity < 0.6)
          ) {
            if (larger === fitted) {
              return
            }
            score = Math.max(score, bestCandidate.score + 0.001)
          }
        }
      }
      result.previews[index].score = Math.max(
        result.previews[index].score,
        confidence
      )
      if (!bestCandidate || score > bestCandidate.score) {
        bestCandidate = { score, index, points, refined, ellipse: fitted }
      }
    }
    const queueRecovery = (proposal: PupilProposal) => {
      const duplicate = proposals.findIndex(
        (other) =>
          Math.hypot(
            other.ellipse.center[0] - proposal.ellipse.center[0],
            other.ellipse.center[1] - proposal.ellipse.center[1]
          ) < 3 &&
          Math.abs(other.ellipse.major - proposal.ellipse.major) < 3 &&
          Math.abs(other.ellipse.minor - proposal.ellipse.minor) < 3
      )
      if (duplicate >= 0) {
        if (proposals[duplicate].quality >= proposal.quality) {
          return
        }
        proposals.splice(duplicate, 1)
      }
      proposals.push(proposal)
      proposals.sort((a, b) => b.quality - a.quality)
      if (proposals.length > 3) {
        proposals.pop()
      }
    }
    const findCandidates = (
      input: InstanceType<CV["Mat"]>,
      index: number,
      edgeBased = false
    ) => {
      cv.findContours(
        input,
        contours,
        hierarchy,
        edgeBased ? cv.RETR_LIST : cv.RETR_EXTERNAL,
        cv.CHAIN_APPROX_NONE
      )
      const regions: PupilContourRegion[] = []
      for (let i = 0; i < contours.size(); i++) {
        const contour = contours.get(i)
        try {
          const area = cv.contourArea(contour)
          const box = cv.boundingRect(contour)
          if (
            contour.rows < 6 ||
            (!edgeBased && area < 20) ||
            area > width * height * 0.9 ||
            (!edgeBased &&
              Math.max(box.width / box.height, box.height / box.width) > 8)
          ) {
            continue
          }
          let priority = edgeBased
            ? Math.min(box.width, box.height) / Math.max(box.width, box.height)
            : area / (box.width * box.height)
          if (options.previous) {
            const distance = Math.hypot(
              box.x + box.width / 2 - options.previous.center[0],
              box.y + box.height / 2 - options.previous.center[1]
            )
            priority +=
              0.1 * Math.exp(-distance / Math.max(1, options.previous.major))
          }
          priority *= Math.log1p(Math.max(area, contour.rows))
          regions.push({ index: i, area, priority, bounds: box })
          regions.sort((a, b) => b.priority - a.priority)
          if (regions.length > maxContourCandidates) {
            regions.pop()
          }
        } finally {
          contour.delete()
        }
      }
      const fragments: RefinedPupilContour[] = []
      const fitContour = (
        points: Point[],
        refined: Point[],
        area: number,
        fragmentCount = 1
      ) => {
        const fitPoints = cv.matFromArray(
          refined.length,
          1,
          cv.CV_32FC2,
          refined.flat()
        )
        let fitted: Ellipse
        try {
          fitted = convertEllipse(cv.fitEllipse(fitPoints))
        } finally {
          fitPoints.delete()
        }
        if (
          !finite([
            ...fitted.center,
            fitted.major,
            fitted.minor,
            fitted.angle,
          ]) ||
          fitted.minor <= 0 ||
          !withinBounds(fitted)
        ) {
          return
        }
        const tolerance = Math.max(1.5, fitted.minor * 0.06)
        const agreement =
          points.filter((p) => edgeError(p, fitted) <= tolerance).length /
          points.length
        const fill = Math.min(1, area / (Math.PI * fitted.major * fitted.minor))
        fitted.confidence = Math.min(fill, agreement)
        if (
          !manual &&
          !edgeBased &&
          index === 0 &&
          validEllipse(fitted, width, height, lockedRig)
        ) {
          if (
            normalizedRadius(patch.point, fitted) < 1 &&
            (!seedEllipse || fitted.major < seedEllipse.major)
          ) {
            seedEllipse = fitted
          }
        }
        const boundary = validEllipse(fitted, width, height, lockedRig)
          ? boundaryEvidence(gray, width, height, fitted)
          : { support: 0, contrast: 0 }
        const anchor = options.trackingAnchor
        if (
          !manual &&
          !edgeBased &&
          anchor &&
          options.trackingAnchorConfirmed &&
          fitted.major >= anchor.major * 0.8 &&
          fitted.major <= anchor.major * 1.25 &&
          boundary.support >= 0.4
        ) {
          const containsSeed = normalizedRadius(patch.point, fitted) < 1
          const score =
            boundary.support *
            Math.exp(-Math.abs(Math.log(fitted.major / anchor.major)))
          // A glint can ruin mask fill while leaving a usable whole outline.
          // Preserve one scale-compatible seed from any of the four masks;
          // fresh signed rim measurements still have to validate the fit.
          if (containsSeed && score > scaleSeedScore) {
            scaleSeed = fitted
            scaleSeedScore = score
          }
        }
        if (!edgeBased) {
          consider(fitted, index, points, refined)
        }
        if (refined.length >= 12) {
          irregular = true
          queueRecovery({
            index,
            points,
            refined,
            ellipse: fitted,
            area,
            quality:
              (boundary.support * 0.6 +
                agreement * 0.2 +
                Math.min(1, refined.length / points.length) * 0.2) *
              Math.log1p(Math.max(area, points.length)) *
              Math.sqrt(fragmentCount) *
              (0.25 +
                0.75 * pupilContrast(gray, width, height, fitted).homogeneity),
          })
        }
      }
      for (const region of regions) {
        const contour = contours.get(region.index)
        const area = region.area
        try {
          const points: Point[] = []
          const stride = Math.max(1, Math.ceil(contour.rows / maxContourPoints))
          const coordinates = contour.data32S
          for (let j = 0; j < contour.rows; j += stride) {
            const x = coordinates[j * 2]
            const y = coordinates[j * 2 + 1]
            // The crop edge is not an observed pupil boundary. Keep the remaining arcs.
            if (x > 1 && y > 1 && x < width - 2 && y < height - 2) {
              points.push([x, y])
            }
          }
          if (points.length < 6) {
            continue
          }
          const refined = edgeBased
            ? curvedEdgePoints(points)
            : refineContour(points)
          if (refined.length < 6) {
            continue
          }
          // contourArea joins boundary pixel centres. For a thin pupil
          // this significantly undercounts the segmented pixels. Count
          // boundary and interior lattice points (Pick's theorem) only
          // for a complete, unsampled CHAIN_APPROX_NONE mask contour.
          const completeMask =
            lockedRig && !edgeBased && !manual && points.length === contour.rows
          const measuredArea = completeMask
            ? area + points.length / 2 + 1
            : area
          fitContour(points, refined, measuredArea)
          if (!manual && !edgeBased) {
            fragments.push({ region, points, refined })
          }
        } finally {
          contour.delete()
        }
      }
      // Reflections can divide one pupil into disconnected masks. Combine only
      // neighboring core fragments; image evidence still validates the final rim.
      fragments.sort((a, b) => b.region.area - a.region.area)
      const fragmentMargin = (
        a: PupilContourRegion["bounds"],
        b: PupilContourRegion["bounds"]
      ) =>
        Math.max(
          3,
          Math.min(Math.max(a.width, a.height), Math.max(b.width, b.height)) *
            0.25
        )
      const nearby = (
        a: PupilContourRegion["bounds"],
        b: PupilContourRegion["bounds"]
      ) => {
        const margin = fragmentMargin(a, b)
        return (
          Math.max(a.x - b.x - b.width, b.x - a.x - a.width) <= margin &&
          Math.max(a.y - b.y - b.height, b.y - a.y - a.height) <= margin
        )
      }
      const cores = options.previous
        ? [options.previous.center, patch.point]
        : [patch.point]
      let combined = 0
      for (let i = 0; i < Math.min(8, fragments.length) && combined < 3; i++) {
        for (
          let j = i + 1;
          j < Math.min(8, fragments.length) && combined < 3;
          j++
        ) {
          const a = fragments[i]
          const b = fragments[j]
          const ab = a.region.bounds
          const bb = b.region.bounds
          const margin = fragmentMargin(ab, bb)
          const left = Math.min(ab.x, bb.x)
          const right = Math.max(ab.x + ab.width, bb.x + bb.width)
          const top = Math.min(ab.y, bb.y)
          const bottom = Math.max(ab.y + ab.height, bb.y + bb.height)
          if (
            b.region.area < a.region.area * 0.08 ||
            !nearby(ab, bb) ||
            !cores.some(
              ([x, y]) =>
                x >= left - margin &&
                x <= right + margin &&
                y >= top - margin &&
                y <= bottom + margin
            )
          ) {
            continue
          }
          combined++
          fragmented = true
          const joined = [a, b]
          for (const fragment of fragments.slice(0, 8)) {
            if (joined.length >= 4) {
              break
            }
            if (
              !joined.includes(fragment) &&
              fragment.region.area >= a.region.area * 0.08 &&
              joined.some((part) =>
                nearby(part.region.bounds, fragment.region.bounds)
              )
            ) {
              joined.push(fragment)
            }
          }
          fitContour(
            joined.flatMap((part) => part.points),
            joined.flatMap((part) => part.refined),
            joined.reduce((area, part) => area + part.region.area, 0),
            joined.length
          )
        }
      }
    }
    let recoveryAttempts = 0
    const recoverBestProposal = () => {
      if (recoveryAttempts >= 2) {
        return
      }
      const proposal = proposals.shift()
      if (!proposal) {
        return
      }
      recoveryAttempts++
      const recovered = recoverPupilRim(
        cv,
        proposal.points,
        proposal.refined,
        proposal.ellipse,
        proposal.area,
        width,
        height,
        gray,
        !manual
      )
      if (recovered) {
        consider(recovered, proposal.index, proposal.points, proposal.refined)
      }
    }
    const segment = (index: number) => {
      const maskPixels = mask.data
      const threshold = result.previews[index].threshold
      for (let i = 0; i < gray.length; i++) {
        maskPixels[i] = gray[i] <= threshold ? 255 : 0
      }
      cv.morphologyEx(mask, filtered, cv.MORPH_OPEN, kernel)
      if (options.includePreviewMasks !== false) {
        result.previews[index].mask = Uint8Array.from(filtered.data)
      }
      findCandidates(filtered, index)
    }
    const currentBest = (): PupilCandidate | null => bestCandidate
    // Outline previews do not perform segmentation. Count threshold passes,
    // so an outline refinement cannot suppress the fourth recovery mask.
    const canSegmentAgain = () =>
      result.previews.filter((preview) => preview.method === "global").length <
      4
    for (let index = 0; index < thresholds.length; index++) {
      segment(index)
      // Reconstruct dark-core arcs before broader iris masks can
      // displace them from the bounded recovery shortlist.
      if (
        index === 0 &&
        estimatedThreshold === null &&
        (fragmented ||
          !currentBest() ||
          currentBest()!.ellipse.confidence < 0.88)
      ) {
        recoverBestProposal()
      }
    }
    const broadCandidate = currentBest()
    const coreCutoff =
      broadCandidate &&
      pupilContrast(gray, width, height, broadCandidate.ellipse).coreCutoff
    // An iris can win the first masks because its outer boundary is stronger.
    // Spend the fourth mask on its darker central pupil when that structure exists.
    if (
      !manual &&
      canSegmentAgain() &&
      broadCandidate &&
      coreCutoff !== null &&
      coreCutoff !== undefined &&
      coreCutoff < thresholds[0] - 4
    ) {
      result.previews.push({
        label: "Dark core",
        threshold: cutoff(coreCutoff),
        method: "global",
        score: 0,
      })
      proposals.length = 0
      segment(result.previews.length - 1)
      recoverBestProposal()
    }
    const localCandidate = currentBest()
    const previous = options.previous
    const moved =
      previous &&
      localCandidate &&
      (!isContinuousPupil(localCandidate.ellipse, previous, width, height) ||
        Math.hypot(
          localCandidate.ellipse.center[0] - previous.center[0],
          localCandidate.ellipse.center[1] - previous.center[1]
        ) >
          previous.major * 0.75)
    if (
      !manual &&
      canSegmentAgain() &&
      ((estimatedThreshold !== null &&
        moved &&
        globalThresholds[0] < thresholds[0] - 6) ||
        !currentBest() ||
        currentBest()!.ellipse.confidence < 0.82)
    ) {
      let reacquireThreshold: number
      let localCutoff = null
      if (!foregroundPatch && !moved) {
        const pupilRadius =
          options.trackingAnchor?.major ?? Math.min(width, height) * 0.105
        localCutoff = lowContrastCutoff(
          gray,
          width,
          height,
          patch,
          pupilRadius * 1.35
        )
      }
      if (
        localCutoff !== null &&
        cutoff(localCutoff + thresholdOffset) < thresholds[0]
      ) {
        // A dim, softly focused pupil can merge with the iris even in the
        // strict mask. Spend the remaining pass below that cutoff instead.
        reacquireThreshold = localCutoff + thresholdOffset
      } else if (estimatedThreshold !== null) {
        const thresholdIndex =
          foregroundPatch || (!moved && localCandidate) ? 2 : 0
        reacquireThreshold = globalThresholds[thresholdIndex]
      } else {
        const foregroundIntensity = foregroundPatch
          ? foregroundPatch.value + 40
          : otsu
        reacquireThreshold = foregroundIntensity + thresholdOffset
      }
      result.previews.push({
        label: "Reacquire",
        threshold: cutoff(reacquireThreshold),
        method: "global",
        score: 0,
      })
      // A local histogram can still describe the iris after an abrupt change.
      // Preserve its three hypotheses, then compare independent dark-core evidence.
      if (estimatedThreshold !== null && moved) {
        proposals.length = 0
      }
      segment(result.previews.length - 1)
      if (estimatedThreshold !== null && moved) {
        recoverBestProposal()
      }
    }
    if (!currentBest() || currentBest()!.ellipse.confidence < 0.88) {
      recoverBestProposal()
    }
    scaleSeed = pupilOutlineSeed(gray, width, height, scaleSeed, seedEllipse)
    const recoveredCandidate = currentBest()
    const // Reflections can leave only an upper fragment in the strict mask.
      // Refine the recovered whole-pupil candidate before the smaller seed.
      outlineSeed =
        scaleSeed ??
        (recoveredCandidate &&
        options.trackingAnchorConfirmed &&
        options.trackingAnchor &&
        recoveredCandidate.ellipse.major >= options.trackingAnchor.major * 0.8
          ? recoveredCandidate.ellipse
          : seedEllipse)
    if (
      !manual &&
      outlineSeed &&
      outlineSeed.confidence >= 0.1 &&
      (!recoveredCandidate ||
        recoveredCandidate.ellipse.confidence < 0.9 ||
        pupilContrast(gray, width, height, recoveredCandidate.ellipse)
          .coreCutoff !== null)
    ) {
      const outlined = trackPupilRim(
        cv,
        gray,
        width,
        height,
        outlineSeed,
        options.trackingAnchor ?? outlineSeed,
        true,
        recent
      )
      if (outlined && outlined.shapeObserved !== false) {
        const index = result.previews.length
        result.previews.push({
          label: "Rim recovery",
          threshold: globalThresholds[0],
          method: "edges",
          score: 0,
          ...(options.includePreviewMasks !== false
            ? { mask: rimMask(outlined.refined, width, height) }
            : {}),
        })
        consider(outlined.ellipse, index, outlined.points, outlined.refined)
      }
    }
    if (
      (recent || partialReference) &&
      (!weakTracked ||
        !identity ||
        weakTracked.ellipse.confidence < maxPartialConfidence) &&
      (!currentBest() || currentBest()!.ellipse.confidence < 0.72)
    ) {
      const reference = (recent ?? partialReference)!
      const anchor = options.trackingAnchor ?? reference
      // A partial arc can move the pupil. Let a measured full rim resize it
      // so repeated relocations cannot compound a scale hypothesis.
      const maxInferredRadius =
        options.lowLightTracking &&
        (learnedIntensity ?? 0) >= glareRecoveryIntensityFloor
          ? Math.max(reference.major, anchor.major) * 1.05
          : Infinity
      const relocated = relocatePupilRim(
        cv,
        gray,
        width,
        height,
        reference,
        anchor,
        patch,
        identity,
        !!identity && weakTracked?.shapeObserved === false
      )
      if (
        relocated &&
        withinBounds(relocated.ellipse) &&
        compatibleScale(relocated.ellipse) &&
        supportedSize(relocated.ellipse) &&
        compatibleAppearance(
          relocated.ellipse,
          pupilContrast(gray, width, height, relocated.ellipse)
        ) &&
        (relocated.shapeObserved !== false ||
          (canRetainShape && relocated.ellipse.major <= maxInferredRadius))
      ) {
        return trackedResult(relocated)
      }
    }
    if (
      !manual &&
      recoveryAttempts < 2 &&
      (!currentBest() || currentBest()!.ellipse.confidence < 0.82)
    ) {
      // At most one extra edge pass and one more robust fit; no unbounded threshold search.
      cv.GaussianBlur(source, filtered, new cv.Size(3, 3), 0)
      cv.Canny(filtered, mask, 12, 36, 3, true)
      const index = result.previews.length
      result.previews.push({
        label: "Edge recovery",
        threshold: thresholds[0],
        method: "edges",
        score: 0,
        ...(options.includePreviewMasks !== false
          ? { mask: Uint8Array.from(mask.data) }
          : {}),
      })
      proposals.length = 0
      findCandidates(mask, index, true)
      recoverBestProposal()
    }
    const winner = currentBest()
    const acceptable = (
      candidate: PupilCandidate | null
    ): candidate is PupilCandidate =>
      candidate !== null &&
      candidate.ellipse.confidence >=
        (options.previous &&
        isContinuousPupil(candidate.ellipse, options.previous, width, height)
          ? 0.72
          : 0.82)
    let competing: Ellipse | null = null
    if (acceptable(winner)) {
      competing = winner.ellipse
    } else if (acceptable(weakTracked)) {
      competing = weakTracked.ellipse
    }
    if (
      options.lowLightTracking &&
      !competing &&
      recent &&
      !identity &&
      options.trackingAnchorConfirmed &&
      options.trackingAnchor &&
      learnedIntensity !== undefined &&
      learnedIntensity < 80
    ) {
      const lowLight = recoverLowLightPupilRim(
        cv,
        gray,
        width,
        height,
        recent,
        options.trackingAnchor,
        learnedIntensity
      )
      if (
        lowLight &&
        withinBounds(lowLight.ellipse) &&
        compatibleScale(lowLight.ellipse) &&
        supportedSize(lowLight.ellipse)
      ) {
        const found = trackedResult(lowLight)
        found.previews[0].label = "Low-light rim"
        return found
      }
    }
    let measuredRecovery: PupilCandidate | null | undefined
    if (options.lowLightTracking && unconstrainedAuto && !competing) {
      measuredRecovery = recoverDenoisedPupil(cv, gray, width, height, options)
      // Prefer a complete measured rim to the coarse shape hypotheses below.
      // Cache the attempt so a weak/partial result is considered only once.
      if (
        measuredRecovery &&
        measuredRecovery.shapeObserved !== false &&
        measuredRecovery.ellipse.confidence >= 0.85 &&
        withinBounds(measuredRecovery.ellipse) &&
        compatibleScale(measuredRecovery.ellipse) &&
        supportedSize(measuredRecovery.ellipse)
      ) {
        const found = trackedResult(measuredRecovery)
        found.previews[0].label = "Denoised rim"
        return found
      }
    }
    const expandsInPlace =
      recent &&
      competing &&
      Math.hypot(
        competing.center[0] - recent.center[0],
        competing.center[1] - recent.center[1]
      ) <=
        recent.minor * 0.75 &&
      (competing.major > recent.major * 1.22 ||
        competing.minor > recent.minor * 1.22)
    // A soft rim can disappear from the threshold masks or merge with the
    // lid. Try one local profile, and require better coverage to replace a fit.
    if (
      recent &&
      !identity &&
      (!competing || expandsInPlace) &&
      options.trackingAnchorConfirmed &&
      options.trackingAnchor &&
      learnedIntensity !== undefined &&
      (options.previousAgeMs ?? 0) <= 100
    ) {
      const softRim = trackSoftPupilRim(
        cv,
        gray,
        width,
        height,
        recent,
        options.trackingAnchor,
        learnedIntensity,
        competing
      )
      if (
        softRim &&
        withinBounds(softRim.ellipse) &&
        compatibleScale(softRim.ellipse) &&
        supportedSize(softRim.ellipse)
      ) {
        const found = trackedResult(softRim)
        found.previews[0].label = "Soft tracked rim"
        return found
      }
    }
    // During acquisition a large, elongated lens shadow can win the global masks.
    const largeUnconfirmedFit =
      winner &&
      !options.trackingAnchorConfirmed &&
      winner.ellipse.major > Math.min(width, height) * 0.15 &&
      winner.ellipse.minor / winner.ellipse.major < 0.55 &&
      winner.ellipse.confidence < 0.9
    if (
      (!acceptable(winner) && !acceptable(weakTracked)) ||
      largeUnconfirmedFit
    ) {
      if (options.lowLightTracking && unconstrainedAuto) {
        const occluded = recoverGlareOccludedPupil(
          cv,
          gray,
          width,
          height,
          options
        )
        if (
          occluded &&
          withinBounds(occluded.ellipse) &&
          compatibleScale(occluded.ellipse)
        ) {
          const found = trackedResult(occluded)
          found.previews[0].label = "Glare-occluded rim"
          return found
        }
      }
      const recovered = recoverLocalPupil()
      if (recovered) {
        return recovered
      }
      const anchor = options.trackingAnchor
      if (
        unconstrainedAuto &&
        options.trackingAnchorConfirmed &&
        anchor &&
        frameSize > regionSize &&
        learnedIntensity !== undefined
      ) {
        if (
          anchor.major > regionSize * 0.086 &&
          learnedIntensity > darkChannelRecoveryLimit &&
          learnedIntensity <= softRimIntensityLimit
        ) {
          const softRim = recoverSoftPupilRim(
            cv,
            gray,
            width,
            height,
            anchor,
            learnedIntensity,
            recent
          )
          if (softRim) {
            const found = trackedResult(softRim)
            found.previews[0].label = "Soft rim recovery"
            return found
          }
        }
        if (recent) {
          const faintRim = recoverFaintTrackedRim(
            cv,
            gray,
            width,
            height,
            recent,
            anchor,
            learnedIntensity
          )
          if (faintRim) {
            const found = trackedResult(faintRim)
            found.previews[0].label = "Faint tracked rim"
            return found
          }
        }
      }
      // Restrict a partial red-rim measurement to a recently observed shape.
      const { sampleRed, trackingAnchor, pupilIntensity, previousShapeAgeMs } =
        options
      if (
        dimHistory &&
        sampleRed &&
        (pupilIntensity ?? Infinity) <= darkChannelRecoveryLimit &&
        recent &&
        options.trackingAnchorConfirmed &&
        trackingAnchor &&
        trackingAnchor.major <= maxLocalRadius &&
        (previousShapeAgeMs ?? Infinity) <= 100
      ) {
        const rim = recoverRecentRedRim(
          cv,
          gray,
          width,
          height,
          recent,
          sampleRed
        )
        if (
          rim &&
          withinBounds(rim.ellipse) &&
          compatibleScale(rim.ellipse) &&
          supportedSize(rim.ellipse)
        ) {
          const found = trackedResult(rim)
          found.previews[0].label = "Red rim recovery"
          return found
        }
      }
    }
    if (
      weakTracked?.shapeObserved === false &&
      (identity || options.trackingAnchorConfirmed)
    ) {
      const appearance =
        winner && pupilContrast(gray, width, height, winner.ellipse)
      if (
        !winner ||
        !appearance ||
        !strongPupilEvidence(
          winner.ellipse,
          appearance,
          boundaryEvidence(
            gray,
            width,
            height,
            winner.ellipse,
            identity?.reflectionLimit ?? appearance.reflectionLimit
          )
        )
      ) {
        return trackedResult(weakTracked)
      }
      // A strong full measurement refreshes shape and brightness even when
      // the partial fit's historical size gives it a higher ranking score.
      weakTracked = null
    }
    if (weakTracked && (!winner || weakTracked.score >= winner.score)) {
      return trackedResult(weakTracked)
    }
    if (winner) {
      result.selected = winner.index
      result.contour = winner.points
      result.refined = winner.refined
      result.ellipse = winner.ellipse
      const appearance = pupilContrast(gray, width, height, winner.ellipse)
      const boundary = boundaryEvidence(
        gray,
        width,
        height,
        winner.ellipse,
        identity?.reflectionLimit ?? appearance.reflectionLimit
      )
      result.strongEvidence =
        !manual && strongPupilEvidence(winner.ellipse, appearance, boundary)
      result.pupilIntensity = appearance.pupilIntensity
      result.pupilIntensityLow = appearance.pupilIntensityLow
      result.pupilReflectionLimit = appearance.reflectionLimit
      const preview = result.previews[winner.index]
      if (preview.method === "edges") {
        preview.threshold = pupilContrast(
          gray,
          width,
          height,
          winner.ellipse
        ).cutoff
      }
      result.reason =
        winner.ellipse.confidence >= 0.82 ? "Pupil found" : "Pupil fit is weak"
    } else {
      if (options.lowLightTracking && unconstrainedAuto) {
        const denoised =
          measuredRecovery === undefined
            ? recoverDenoisedPupil(cv, gray, width, height, options)
            : measuredRecovery
        if (
          denoised &&
          withinBounds(denoised.ellipse) &&
          compatibleScale(denoised.ellipse) &&
          supportedSize(denoised.ellipse)
        ) {
          const found = trackedResult(denoised)
          found.previews[0].label = "Denoised rim"
          return found
        }
      }
      const previous = options.previousSelected
      result.selected =
        previous !== undefined &&
        previous >= 0 &&
        previous < result.previews.length
          ? previous
          : 0
      if (irregular) {
        result.reason =
          "Pupil boundary obscured \u00B7 adjust the eye region or lighting"
      }
    }
    return result
  } finally {
    for (let i = owned.length - 1; i >= 0; i--) {
      owned[i].delete()
    }
  }
}
