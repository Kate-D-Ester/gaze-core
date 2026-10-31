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
      }
    }
    // Keep both recovery histories current rather than starving the fallback when one succeeds.
    return recovered.pupil ? recovered : enhanced
  }
}
