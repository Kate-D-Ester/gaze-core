import { pointDistance } from "@/lib/tracking-math"
import { fitScreenCoordinates } from "../eye-tracking/calibration-least-squares"
import { applyAffineMapping } from "../eye-tracking/calibration-mapping"
import { ScreenCalibrationGuide } from "../tracking-calibration/screen-calibration"
import type {
  IrFixationAlignment,
  IrFixationAnchor,
} from "./ir-fixation-guide.types"
import type { Point } from "./remote-eye-tracking.types"
import { fixationMedian, fixationNoise } from "./ir-fixation-statistics"

function normalize(point: Point, origin: Point, scale: Point): Point {
  return [(point[0] - origin[0]) / scale[0], (point[1] - origin[1]) / scale[1]]
}

function fitAlignment(
  features: Point[],
  targets: Point[]
): IrFixationAlignment | null {
  // Both the displayed targets and measured eye response must span two axes.
  if (
    !fitScreenCoordinates(
      targets.map((point) => [1, ...point]),
      features
    )
  ) {
    return null
  }
  const origin = features[0]
  const scale = [0, 1].map((axis) =>
    Math.max(
      0.000001,
      ...features.map((point) => Math.abs(point[axis] - origin[axis]))
    )
  ) as Point
  const coefficients = fitScreenCoordinates(
    features.map((point) => [1, ...normalize(point, origin, scale)]),
    targets
  )
  if (!coefficients) {
    return null
  }
  return { origin, scale, coefficients }
}

/** Coarse IR guidance learns camera axes; it never changes the live gaze model. */
export class IrFixationGuide {
  private anchors: IrFixationAnchor[] = []
  private alignment: IrFixationAlignment | null = null
  private guide: ScreenCalibrationGuide | null = null

  constructor(private readonly minimumMovement: number) {}

  record(target: Point, points: Point[]): void {
    const valid = points.filter((point) => point.every(Number.isFinite))
    if (!valid.length) {
      return
    }
    const feature = fixationMedian(valid)
    const noise = fixationNoise(valid, feature)
    this.anchors = this.anchors.filter(
      (anchor) => !anchor.target.every((value, axis) => value === target[axis])
    )
    this.anchors.push({ target: [...target], points: valid, feature, noise })
    this.align()
  }

  supportsHold(target: Point, points: Point[]): boolean {
    const anchors = this.anchors.filter(
      (anchor) => !anchor.target.every((value, axis) => value === target[axis])
    )
    const targets = [...anchors.map((anchor) => anchor.target), target]
    const bracketsCenter = [0, 1].every(
      (axis) =>
        targets.some((point) => point[axis] < 0.5) &&
        targets.some((point) => point[axis] > 0.5)
    )
    if (!bracketsCenter) {
      return true
    }
    // Check the same median that record() will fit, not the rolling mean.
    // Tiny asymmetric detector noise must not masquerade as a second eye axis.
    return (
      fitAlignment(
        [...anchors.map((anchor) => anchor.feature), fixationMedian(points)],
        targets
      ) !== null
    )
  }

  private project(point: Point): Point | null {
    if (!this.alignment) {
      return null
    }
    return applyAffineMapping(
      this.alignment.coefficients,
      normalize(point, this.alignment.origin, this.alignment.scale)
    )
  }

  private align(): void {
    this.guide = null
    this.alignment = null
    const center = this.anchors.find((anchor) =>
      anchor.target.every((value) => value === 0.5)
    )
    if (!center || this.anchors.length < 3) {
      return
    }
    // Center and the first two corners are non-collinear. Their labeled holds
    // establish sign, relative scale and cross-axis response without extra dots.
    // QR rejects degenerate measurements instead of inventing an orientation.
    this.alignment = fitAlignment(
      this.anchors.map((anchor) => anchor.feature),
      this.anchors.map((anchor) => anchor.target)
    )
    if (!this.alignment) {
      return
    }
    this.guide = new ScreenCalibrationGuide([1, 1], 0.015)
    for (const anchor of this.anchors) {
      const projected = anchor.points.flatMap((point) => {
        const value = this.project(point)
        return value ? [value] : []
      })
      this.guide.record(anchor.target, projected)
    }
    // Three labeled medians always fit an affine map, even when the vertical
    // separation is only detector noise. Do not gate new holds with a map that
    // cannot recognize its own reference holds at their measured uncertainty.
    const consistent = this.anchors.every((anchor) => {
      const projected = this.project(anchor.feature)
      return (
        projected !== null &&
        this.guide!.matches(projected, anchor.target, anchor.points.length)
      )
    })
    if (!consistent) {
      this.guide = null
    }
  }

  supportsTarget(target: Point): boolean {
    return (
      this.guide !== null &&
      target.every((value, axis) => {
        const positions = this.anchors.map((anchor) => anchor.target[axis])
        return (
          value >= Math.min(...positions) && value <= Math.max(...positions)
        )
      })
    )
  }

  atOtherAnchor(point: Point, target: Point): boolean {
    let measured = point
    let radius = this.minimumMovement
    const supported = this.supportsTarget(target)
    if (supported) {
      const projected = this.project(point)
      if (!projected) {
        return true
      }
      measured = projected
      radius = 0.025
    }
    let anchors = this.anchors
    if (!supported) {
      anchors = this.anchors
        .filter(
          (anchor) =>
            !anchor.target.every((value, axis) => value === target[axis])
        )
        .slice(-1)
    }
    return anchors.some((anchor) => {
      if (anchor.target.every((value, axis) => value === target[axis])) {
        return false
      }
      let reference = anchor.feature
      if (supported) {
        const projected = this.project(reference)
        if (!projected) {
          return true
        }
        reference = projected
      }
      return pointDistance(measured, reference) <= radius
    })
  }

  contradicts(point: Point, target: Point): boolean {
    if (this.atOtherAnchor(point, target)) {
      return true
    }
    if (!this.supportsTarget(target)) {
      return false
    }
    const projected = this.project(point)
    return projected === null || this.guide!.contradicts(projected, target)
  }

  matches(point: Point, target: Point, observationCount = 1): boolean {
    if (
      !point.every(Number.isFinite) ||
      !Number.isFinite(observationCount) ||
      observationCount < 1
    ) {
      return false
    }
    if (this.supportsTarget(target)) {
      const projected = this.project(point)
      return (
        projected !== null &&
        this.guide!.matches(projected, target, observationCount)
      )
    }
    if (target.every((value) => value === 0.5)) {
      return true
    }
    // A center hold alone cannot identify camera mirroring or rotation. During
    // bootstrap require a distinct stable fixation, not an assumed quadrant.
    // RemoteFixationGuide also requires the center head pose in this phase.
    return this.anchors
      .filter(
        (anchor) =>
          !anchor.target.every((value, axis) => value === target[axis])
      )
      .slice(-1)
      .every((anchor) => {
        const uncertainty =
          Math.hypot(...anchor.noise) *
          Math.sqrt(
            1 / anchor.points.length + 1 / Math.min(observationCount, 32)
          )
        return (
          pointDistance(point, anchor.feature) >
          Math.max(this.minimumMovement, 2.5 * uncertainty)
        )
      })
  }
}
