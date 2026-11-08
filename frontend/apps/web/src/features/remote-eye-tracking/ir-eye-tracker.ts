import { pointInPolygon } from "../eye-tracking/geometry"
import { isContinuousPupil } from "../eye-tracking/detection"
import type { Ellipse } from "../eye-tracking/eye-tracking.types"
import type { CV } from "../eye-tracking/opencv.types"
import { PupilTracker } from "../eye-tracking/pupil-tracker"
import type {
  IrEyeAcquisitionCandidate,
  IrEyeBackgroundCandidate,
  IrEyeCoordinates,
  IrPupilSizeEvidence,
} from "./ir-eye-tracker.types"
import {
  detectIrEye,
  type IrEyeOptions,
  type IrReference,
  type IrTrackingState,
} from "./ir-features"
import { prepareIrEye, prepareIrLocalEye } from "./ir-preprocessing"
import type { Point } from "./remote-eye-tracking.types"
export type { IrEyeCoordinates } from "./ir-eye-tracker.types"

/** Compare recovery evidence in the independently measured head frame. */
function eyeFramePupil(
  pupil: Ellipse,
  coordinates?: IrEyeCoordinates
): Ellipse | null {
  if (!coordinates) {
    return pupil
  }
  const { origin, scale, angle } = coordinates
  if (!(scale > 0) || ![...origin, scale, angle].every(Number.isFinite)) {
    return null
  }
  const x = pupil.center[0] - origin[0]
  const y = pupil.center[1] - origin[1]
  const cosine = Math.cos(angle)
  const sine = Math.sin(angle)
  return {
    ...pupil,
    center: [(cosine * x + sine * y) / scale, (-sine * x + cosine * y) / scale],
    major: pupil.major / scale,
    minor: pupil.minor / scale,
    angle: pupil.angle - angle,
  }
}

/** Compare fallback fits using the original pixels, without their contrast gains. */
function rawDarkPupilContrast(
  gray: Uint8Array,
  width: number,
  height: number,
  pupil: Ellipse
): number {
  const [cx, cy] = pupil.center
  const cosine = Math.cos(pupil.angle)
  const sine = Math.sin(pupil.angle)
  const radius = Math.ceil(1.5 * pupil.major)
  const core: number[] = []
  const surround: number[] = []
  const minX = Math.max(0, Math.floor(cx) - radius)
  const maxX = Math.min(width - 1, Math.ceil(cx) + radius)
  const minY = Math.max(0, Math.floor(cy) - radius)
  const maxY = Math.min(height - 1, Math.ceil(cy) + radius)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx
      const dy = y - cy
      const distanceSquared =
        ((cosine * dx + sine * dy) / pupil.major) ** 2 +
        ((-sine * dx + cosine * dy) / pupil.minor) ** 2
      if (distanceSquared < 0.65 ** 2) {
        core.push(gray[y * width + x])
      } else if (distanceSquared >= 1 && distanceSquared < 1.5 ** 2) {
        surround.push(gray[y * width + x])
      }
    }
  }
  // Medians reduce the influence of compact glints and stray bright pixels.
  core.sort((a, b) => a - b)
  surround.sort((a, b) => a - b)
  return (
    (surround[Math.floor(surround.length / 2)] ?? 0) -
    (core[Math.floor(core.length / 2)] ?? 255)
  )
}

function pupilContainsReflection(pupil: Ellipse, reflection: Point): boolean {
  const dx = reflection[0] - pupil.center[0]
  const dy = reflection[1] - pupil.center[1]
  const cosine = Math.cos(pupil.angle)
  const sine = Math.sin(pupil.angle)
  return (
    ((cosine * dx + sine * dy) / pupil.major) ** 2 +
      ((-sine * dx + cosine * dy) / pupil.minor) ** 2 <=
    1
  )
}
/** Eye-local coordinates from current canthi, independent of the pupil. */
/** Pupil history survives missing glints; references still require a current reflection. */
export class IrEyeTrack {
  private readonly tracking: IrTrackingState
  private reference: IrReference | null = null
  private coordinates: IrEyeCoordinates | undefined
  private dimensions = ""
  private readonly cv: CV
  constructor(cv: CV) {
    this.cv = cv
    this.tracking = { pupils: new PupilTracker(cv) }
  }
  get polarity() {
    return this.tracking.polarity
  }
  reset() {
    this.tracking.pupils.reset()
    this.tracking.polarity = undefined
    this.reference = null
    this.coordinates = undefined
    this.dimensions = ""
  }
  process(
    gray: Uint8Array,
    width: number,
    height: number,
    threshold: number,
    timestamp: number,
    options: IrEyeOptions = {},
    coordinates?: IrEyeCoordinates,
    originalGray: Uint8Array = gray
  ) {
    const dimensions = `${width},${height}`
    if (this.coordinates && coordinates) {
      const scale = coordinates.scale / this.coordinates.scale
      const angle = coordinates.angle - this.coordinates.angle
      if (scale < 0.5 || scale > 2 || Math.abs(angle) > Math.PI / 3) {
        this.reset()
      } else {
        const c = Math.cos(angle)
        const s = Math.sin(angle)
        const offset: Point = [
          coordinates.origin[0] -
            scale *
              (c * this.coordinates.origin[0] - s * this.coordinates.origin[1]),
          coordinates.origin[1] -
            scale *
              (s * this.coordinates.origin[0] + c * this.coordinates.origin[1]),
        ]
        this.tracking.pupils.transform(scale, angle, offset)
        if (this.reference) {
          const map = ([x, y]: Point): Point => [
            scale * (c * x - s * y) + offset[0],
            scale * (s * x + c * y) + offset[1],
          ]
          this.reference = {
            ...this.reference,
            pupil: {
              ...this.reference.pupil,
              center: map(this.reference.pupil.center),
              major: this.reference.pupil.major * scale,
              minor: this.reference.pupil.minor * scale,
              angle: this.reference.pupil.angle + angle,
            },
            glint: map(this.reference.glint),
          }
        }
      }
    } else if (
      dimensions !== this.dimensions ||
      !!coordinates !== !!this.coordinates
    ) {
      this.reset()
    }
    this.coordinates = coordinates
    this.dimensions = dimensions
    const result = detectIrEye(
      this.cv,
      gray,
      width,
      height,
      threshold,
      timestamp,
      this.reference,
      { ...options, referenceMotionCompensated: coordinates !== undefined },
      this.tracking,
      originalGray
    )
    if (result.reference) {
      this.reference = result.reference
    } else if (this.reference && timestamp - this.reference.timestamp > 250) {
      this.reference = null
    }
    return result
  }
}
/** Keep native and enhanced intensity histories separate; fresh native evidence wins. */
export class IrEyeTracker {
  private readonly native: IrEyeTrack
  private readonly enhanced: IrEyeTrack
  private readonly local: IrEyeBackgroundCandidate[]
  private readonly cv: CV
  private readonly recovery: IrEyeTrack
  private pendingRecovery: IrEyeAcquisitionCandidate | null = null
  private sizeEvidence: IrPupilSizeEvidence | null = null
  constructor(cv: CV) {
    this.cv = cv
    this.native = new IrEyeTrack(cv)
    this.enhanced = new IrEyeTrack(cv)
    this.recovery = new IrEyeTrack(cv)
    this.local = [0.48, 0.24].map((backgroundFraction) => ({
      backgroundFraction,
      track: new IrEyeTrack(cv),
    }))
  }
  reset() {
    this.native.reset()
    this.enhanced.reset()
    this.local.forEach(({ track }) => track.reset())
    this.resetRecovery()
    this.sizeEvidence = null
  }
  /** A skipped face observation breaks acquisition, without erasing established pupil history. */
  resetRecovery() {
    this.recovery.reset()
    this.pendingRecovery = null
  }
  process(
    gray: Uint8Array,
    width: number,
    height: number,
    threshold: number,
    timestamp: number,
    options: IrEyeOptions = {},
    coordinates?: IrEyeCoordinates,
    recoveryOptions?: IrEyeOptions
  ) {
    const coordinateSpace = coordinates ? "head" : `${width},${height}`
    const sizeScale = coordinates?.scale ?? 1
    const age = this.sizeEvidence
      ? timestamp - this.sizeEvidence.timestamp
      : Infinity
    const automatic = threshold === 0 && options.centerRegion !== undefined
    const recentSize =
      automatic &&
      this.sizeEvidence &&
      this.sizeEvidence.coordinateSpace === coordinateSpace &&
      age >= 0 &&
      age <= 750 &&
      sizeScale > 0 &&
      Number.isFinite(sizeScale)
        ? this.sizeEvidence.radius * sizeScale
        : null
    if (
      !automatic ||
      !Number.isFinite(age) ||
      age < 0 ||
      age > 750 ||
      this.sizeEvidence?.coordinateSpace !== coordinateSpace
    ) {
      this.sizeEvidence = null
    }
    // Photometric histories stay separate, but every branch measures the same
    // physical pupil. A fallback cannot silently acquire a much larger iris/lid.
    const bounded = (bounds: IrEyeOptions): IrEyeOptions =>
      recentSize === null
        ? bounds
        : {
            ...bounds,
            temporalMaxRadius: recentSize * 1.4,
          }
    const acceptSize = (result: ReturnType<IrEyeTrack["process"]>) => {
      if (
        automatic &&
        result.pupil &&
        sizeScale > 0 &&
        Number.isFinite(sizeScale)
      ) {
        const measuredRadius = result.pupil.major / sizeScale
        // Weak current fits may relax the search bound gradually (15%/second),
        // so real dilation cannot get stuck at an old full-rim size. They cannot
        // immediately replace that size with a much larger iris or lid outline.
        let radius = this.sizeEvidence?.radius
        if (result.strongEvidence) {
          radius = measuredRadius
        } else if (radius !== undefined) {
          radius = Math.max(
            radius,
            Math.min(measuredRadius, radius * Math.exp((0.15 * age) / 1000))
          )
        }
        if (radius !== undefined) {
          this.sizeEvidence = { radius, timestamp, coordinateSpace }
        }
      }
      return result
    }
    const current = this.measure(
      gray,
      width,
      height,
      threshold,
      timestamp,
      bounded(options),
      coordinates
    )
    // A supported measurement wins. Wider acquisition cannot displace it.
    if (current.pupil || !recoveryOptions || threshold !== 0) {
      this.resetRecovery()
      return acceptSize(current)
    }
    const recovered = this.recovery.process(
      gray,
      width,
      height,
      threshold,
      timestamp,
      { ...bounded(recoveryOptions), requireRawRim: true },
      coordinates
    )
    // Repeated elliptical texture is not enough to acquire outside the iris
    // proposal. Require an additional fresh, unambiguous interior reflection.
    if (
      !recovered.pupil ||
      recovered.pupil.confidence < 0.82 ||
      !recovered.glint ||
      !pupilContainsReflection(recovered.pupil, recovered.glint)
    ) {
      this.resetRecovery()
      return current
    }
    const pupil = eyeFramePupil(recovered.pupil, coordinates)
    if (!pupil) {
      this.resetRecovery()
      return current
    }
    const recoverySpace = coordinates ? "eye" : `${width},${height}`
    const previous = this.pendingRecovery
    const scale = coordinates?.scale ?? 1
    const confirmed =
      previous &&
      previous.coordinateSpace === recoverySpace &&
      timestamp > previous.timestamp &&
      timestamp - previous.timestamp <= 750 &&
      isContinuousPupil(pupil, previous.pupil, width / scale, height / scale)
    this.pendingRecovery = { pupil, timestamp, coordinateSpace: recoverySpace }
    return confirmed ? acceptSize(recovered) : current
  }
  private measure(
    gray: Uint8Array,
    width: number,
    height: number,
    threshold: number,
    timestamp: number,
    options: IrEyeOptions,
    coordinates?: IrEyeCoordinates
  ) {
    const native = this.native.process(
      gray,
      width,
      height,
      threshold,
      timestamp,
      options,
      coordinates
    )
    if (threshold !== 0 || !options.centerRegion) {
      return native
    }
    // Native success must not starve recovery of recent pupil history. A later
    // contrast change may leave only partial arcs, which need a current anchor.
    const prepared = prepareIrEye(gray, width, height)
    let enhanced = native
    if (prepared) {
      enhanced = this.enhanced.process(
        prepared,
        width,
        height,
        threshold,
        timestamp,
        { ...options, requireRawRim: true },
        coordinates,
        gray
      )
    } else {
      this.enhanced.reset()
    }
    if (native.pupil) {
      return native
    }
    let recovered = native
    let recoveredPolarity: IrTrackingState["polarity"]
    for (const { backgroundFraction, track } of this.local) {
      const local = prepareIrLocalEye(
        this.cv,
        gray,
        width,
        height,
        backgroundFraction
      )
      if (!local) {
        track.reset()
        continue
      }
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!pointInPolygon([x, y], options.centerRegion)) {
            local[y * width + x] = 255
          }
        }
      }
      const result = track.process(
        local,
        width,
        height,
        threshold,
        timestamp,
        { ...options, requireRawRim: true },
        coordinates,
        gray
      )
      // Broad normalization preserves the pupil interior; a finer rim is the fallback.
      // Keep both histories current, even when the first scale supplies this frame.
      if (!recovered.pupil && result.pupil) {
        recovered = result
        recoveredPolarity = track.polarity
      }
    }
    if (!recovered.pupil || !enhanced.pupil) {
      return recovered.pupil ? recovered : enhanced
    }
    const separation = Math.hypot(
      enhanced.pupil.center[0] - recovered.pupil.center[0],
      enhanced.pupil.center[1] - recovered.pupil.center[1]
    )
    if (separation < 2 || this.enhanced.polarity !== "dark") {
      return recovered
    }
    const enhancedContrast = rawDarkPupilContrast(
      gray,
      width,
      height,
      enhanced.pupil
    )
    if (enhancedContrast < 10) {
      return recovered
    }
    if (recoveredPolarity === "bright") {
      // A bright fit within a dark iris remains plausible. A separate bright
      // patch can be a reflection introduced by local contrast normalization.
      return separation > Math.max(enhanced.pupil.major, recovered.pupil.major)
        ? enhanced
        : recovered
    }
    const recoveredContrast = rawDarkPupilContrast(
      gray,
      width,
      height,
      recovered.pupil
    )
    return enhancedContrast >=
      Math.max(recoveredContrast + 4, 1.5 * recoveredContrast)
      ? enhanced
      : recovered
  }
}

export type IrPupilRefinementEye = {
  center: Point
  radius: number
  strongEvidence: boolean
  polarity?: "dark" | "bright"
  origin: Point
  span: number
  angle: number
}

export type IrPupilRefinementPatch = {
  gray: Uint8Array
  width: number
  height: number
  x: number
  y: number
  scaleX: number
  scaleY: number
}

type RefinementHistory = {
  local: Point
  normalizedRadius: number
  signature: number[]
}

const REFINEMENT_MAX_AGE_MS = 350
const REFINEMENT_ANGLES = Array.from({ length: 24 }, (_, i) => [
  Math.cos((i * Math.PI) / 12),
  Math.sin((i * Math.PI) / 12),
])
const SIGNATURE_OFFSETS = Array.from({ length: 11 }, (_, i) => (i - 5) * 0.26)
  .flatMap((x) =>
    Array.from({ length: 11 }, (_, i): Point => [x, (i - 5) * 0.26])
  )
  .filter(([x, y]) => x * x + y * y <= 1.3 ** 2)

function refineGray(
  patch: IrPupilRefinementPatch,
  x: number,
  y: number
): number {
  const px = Math.max(
    0,
    Math.min(patch.width - 1.01, (x - patch.x) / patch.scaleX)
  )
  const py = Math.max(
    0,
    Math.min(patch.height - 1.01, (y - patch.y) / patch.scaleY)
  )
  const ix = Math.floor(px)
  const iy = Math.floor(py)
  const fx = px - ix
  const fy = py - iy
  const row = iy * patch.width + ix
  const upper = (1 - fx) * patch.gray[row]! + fx * patch.gray[row + 1]!
  const lower =
    (1 - fx) * patch.gray[row + patch.width]! +
    fx * patch.gray[row + patch.width + 1]!
  return (1 - fy) * upper + fy * lower
}

function pupilSignature(
  patch: IrPupilRefinementPatch,
  center: Point,
  radius: number,
  cosine: number,
  sine: number
): number[] {
  return SIGNATURE_OFFSETS.map(([x, y]) =>
    refineGray(
      patch,
      center[0] + radius * (cosine * x - sine * y),
      center[1] + radius * (sine * x + cosine * y)
    )
  )
}

function patchCorrelations(
  previous: number[],
  raw: number[],
  proposed: number[]
): [number, number] | null {
  const samples = previous.flatMap((value, i) =>
    Math.max(value, raw[i]!, proposed[i]!) < 140
      ? [[value, raw[i]!, proposed[i]!]]
      : []
  )
  if (samples.length < previous.length * 0.7) {
    return null
  }
  const means = [0, 1, 2].map(
    (axis) => samples.reduce((sum, row) => sum + row[axis]!, 0) / samples.length
  )
  const centered = samples.map((row) =>
    row.map((value, axis) => value - means[axis]!)
  )
  const squares = [0, 1, 2].map((axis) =>
    centered.reduce((sum, row) => sum + row[axis]! ** 2, 0)
  )
  if (squares.some((square) => square < samples.length * 9)) {
    return null
  }
  const correlation = (axis: number) =>
    centered.reduce((sum, row) => sum + row[0]! * row[axis]!, 0) /
    Math.sqrt(squares[0]! * squares[axis]!)
  return [correlation(1), correlation(2)]
}

function medianThree(a: number, b: number, c: number): number {
  return a + b + c - Math.min(a, b, c) - Math.max(a, b, c)
}

function strongerPupilCenter(
  eye: IrPupilRefinementEye,
  patch: IrPupilRefinementPatch,
  history: RefinementHistory,
  cosine: number,
  sine: number
): Point | null {
  const profiles = [0.85, 1, 1.18].flatMap((scale) =>
    [0.72, 0.92].map((aspect) =>
      REFINEMENT_ANGLES.map(([x, y]) => {
        const dx = scale * eye.radius * (cosine * x! - sine * y! * aspect)
        const dy = scale * eye.radius * (sine * x! + cosine * y! * aspect)
        return [0.4, 0.62, 0.8, 1.06, 1.24, 1.43].map((r): Point => [
          dx * r,
          dy * r,
        ])
      })
    )
  )
  const levels = new Uint32Array(256)
  for (const value of patch.gray) {
    levels[value]!++
  }
  let cumulative = 0
  let glare = 142
  for (const [value, count] of levels.entries()) {
    cumulative += count
    if (cumulative >= patch.gray.length * 0.8) {
      glare = Math.max(glare, value + 40)
      break
    }
  }
  const score = (center: Point) => {
    let best = -Infinity
    for (const profile of profiles) {
      let masked = 0
      const contrast = profile.map((ray) => {
        const [a, b, c, d, e, f] = ray.map(([x, y]) =>
          refineGray(patch, center[0] + x, center[1] + y)
        )
        if (Math.max(a!, b!, c!, d!, e!, f!) >= glare) {
          masked++
          return 0
        }
        return Math.max(
          -40,
          Math.min(40, medianThree(d!, e!, f!) - medianThree(a!, b!, c!))
        )
      })
      if (masked <= 8) {
        contrast.sort((a, b) => a - b)
        best = Math.max(
          best,
          (0.65 * (contrast[11]! + contrast[12]!)) / 2 + 0.35 * contrast[6]!
        )
      }
    }
    return best
  }
  const raw = eye.center
  const [u, v] = history.local
  const previous: Point = [
    eye.origin[0] + eye.span * (cosine * u - sine * v),
    eye.origin[1] + eye.span * (sine * u + cosine * v),
  ]
  const rawScore = score(raw)
  if (!Number.isFinite(rawScore)) {
    return null
  }
  let center = raw
  let centerScore = rawScore
  let rank = rawScore
  const margin = eye.radius * 1.18 * 1.43 + 1
  const maxTravel = Math.min(Math.max(2 * eye.radius, 0.14 * eye.span), 18)
  const consider = (x: number, y: number) => {
    if (
      x < patch.x + margin ||
      x >= patch.x + patch.width * patch.scaleX - margin ||
      y < patch.y + margin ||
      y >= patch.y + patch.height * patch.scaleY - margin
    ) {
      return
    }
    const distance = Math.hypot(x - raw[0], y - raw[1])
    if (distance > maxTravel) {
      return
    }
    const support = score([x, y])
    const candidateRank = support - 0.12 * distance
    if (candidateRank > rank) {
      center = [x, y]
      centerScore = support
      rank = candidateRank
    }
  }
  const rawSearch = Math.max(1.3 * eye.radius, 3)
  const previousSearch = Math.max(0.74 * eye.radius, 3)
  const minX = Math.floor(
    Math.min(raw[0] - rawSearch, previous[0] - previousSearch)
  )
  const maxX = Math.ceil(
    Math.max(raw[0] + rawSearch, previous[0] + previousSearch)
  )
  const minY = Math.floor(
    Math.min(raw[1] - rawSearch, previous[1] - previousSearch)
  )
  const maxY = Math.ceil(
    Math.max(raw[1] + rawSearch, previous[1] + previousSearch)
  )
  for (
    let x = Math.max(minX, Math.ceil(raw[0] - maxTravel));
    x <= Math.min(maxX, raw[0] + maxTravel);
    x++
  ) {
    for (
      let y = Math.max(minY, Math.ceil(raw[1] - maxTravel));
      y <= Math.min(maxY, raw[1] + maxTravel);
      y++
    ) {
      if (
        Math.hypot(x - raw[0], y - raw[1]) <= maxTravel &&
        (Math.hypot(x - raw[0], y - raw[1]) <= rawSearch ||
          Math.hypot(x - previous[0], y - previous[1]) <= previousSearch)
      ) {
        consider(x, y)
      }
    }
  }
  if (center !== raw) {
    const [x, y] = center
    for (const dx of [-0.5, 0, 0.5]) {
      for (const dy of [-0.5, 0, 0.5]) {
        consider(x + dx, y + dy)
      }
    }
  }
  if (
    Math.hypot(center[0] - raw[0], center[1] - raw[1]) < 1 ||
    centerScore < 6 ||
    centerScore - rawScore < 4
  ) {
    return null
  }
  const radius = history.normalizedRadius * eye.span
  const correlations = patchCorrelations(
    history.signature,
    pupilSignature(patch, raw, radius, cosine, sine),
    pupilSignature(patch, center, radius, cosine, sine)
  )
  return correlations &&
    correlations[1] >= 0.75 &&
    correlations[1] - correlations[0] >= 0.2
    ? center
    : null
}

/** Correct a fresh weak center only when current pixels independently support a unilateral repair. */
export class IrBinocularPupilRefiner {
  private previous: {
    timestamp: number
    eyes: [RefinementHistory, RefinementHistory]
  } | null = null

  reset(): void {
    this.previous = null
  }

  refine(
    eyes: readonly [IrPupilRefinementEye | null, IrPupilRefinementEye | null],
    timestamp: number,
    getPatch: (
      eyeIndex: 0 | 1,
      padding: number
    ) => IrPupilRefinementPatch | null
  ): [Point | null, Point | null] {
    const result: [Point | null, Point | null] = [
      eyes[0]?.center ?? null,
      eyes[1]?.center ?? null,
    ]
    const previous = this.previous
    if (timestamp === previous?.timestamp) {
      return result
    }
    this.reset()
    if (
      !eyes[0] ||
      !eyes[1] ||
      !Number.isFinite(timestamp) ||
      eyes.some(
        (eye) =>
          !eye ||
          eye.polarity === "bright" ||
          eye.radius <= 0 ||
          eye.span <= 0 ||
          ![
            ...eye.center,
            ...eye.origin,
            eye.radius,
            eye.span,
            eye.angle,
          ].every(Number.isFinite)
      )
    ) {
      return result
    }
    const pair = [eyes[0], eyes[1]] as const
    const indices = [0, 1] as const
    const bases = pair.map(
      ({ angle }) => [Math.cos(angle), Math.sin(angle)] as const
    )
    const patches = indices.map((index) => getPatch(index, 0))
    const validPatch = (
      patch: IrPupilRefinementPatch | null
    ): patch is IrPupilRefinementPatch =>
      Boolean(
        patch &&
        patch.width >= 2 &&
        patch.height >= 2 &&
        patch.gray.length === patch.width * patch.height &&
        patch.scaleX > 0 &&
        patch.scaleY > 0
      )
    if (!patches.every(validPatch)) {
      return result
    }
    const sample = (index: 0 | 1): RefinementHistory => {
      const eye = pair[index]
      const [cosine, sine] = bases[index]!
      const x = (eye.center[0] - eye.origin[0]) / eye.span
      const y = (eye.center[1] - eye.origin[1]) / eye.span
      return {
        local: [cosine * x + sine * y, -sine * x + cosine * y],
        normalizedRadius: eye.radius / eye.span,
        signature: pupilSignature(
          patches[index]!,
          eye.center,
          eye.radius,
          cosine,
          sine
        ),
      }
    }
    const current: [RefinementHistory, RefinementHistory] = [
      sample(0),
      sample(1),
    ]
    this.previous = { timestamp, eyes: current }
    if (
      !previous ||
      timestamp <= previous.timestamp ||
      timestamp - previous.timestamp > REFINEMENT_MAX_AGE_MS
    ) {
      return result
    }
    const changes = indices.map((index): Point => [
      current[index].local[0] - previous.eyes[index].local[0],
      current[index].local[1] - previous.eyes[index].local[1],
    ])
    for (const index of indices) {
      const eye = pair[index]
      const [dx, dy] = changes[index]!
      const [px, py] = changes[1 - index]!
      const radius = current[index].normalizedRadius
      if (
        eye.strongEvidence ||
        Math.hypot(dx - px, dy - py) < radius ||
        Math.hypot(px, py) > radius * 0.5
      ) {
        continue
      }
      const expanded = getPatch(index, 8)
      const patch = validPatch(expanded) ? expanded : patches[index]!
      const [cosine, sine] = bases[index]!
      result[index] =
        strongerPupilCenter(eye, patch, previous.eyes[index], cosine, sine) ??
        eye.center
    }
    return result
  }
}
