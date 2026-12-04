import { alignGazePoint } from "../tracking-calibration/session-alignment"
import type { SessionAlignment } from "../tracking-calibration/session-alignment.types"
import {
  applyAffineMapping,
  fitAffineMapping,
  fitBinocularMapping,
  mapBinocularGaze,
  mappingValidationError,
} from "./calibration-mapping"
import {
  applyQuadraticMapping,
  selectQuadraticMapping,
} from "./calibration-polynomial"
import { DEFAULT_GAZE_ORIENTATION } from "./calibration-orientation"
import type { BinocularReading, GazeOrientation } from "./calibration.types"
import type {
  Calibration,
  CalibrationSample,
  Point,
  TrackingFrame,
  Vector3,
} from "./eye-tracking.types"
import { finite } from "./geometry"
import {
  fitHeadCompensation,
  mapHeadCompensatedGaze,
} from "./head-tracking/head-calibration"
import type { HeadPose } from "./head-tracking/head-pose.types"
import { evaluateValidation } from "../tracking-calibration/validation-metrics"
import type {
  ValidationMetrics,
  ValidationReading,
  ValidationViewport,
} from "../tracking-calibration/validation-metrics.types"
import { applyGazeOffset } from "./gaze-offset"
import {
  SCREEN_CALIBRATION_TARGETS,
  SCREEN_ACCURACY_TARGETS,
} from "../tracking-calibration/screen-calibration"
export const CALIBRATION_TARGETS = SCREEN_CALIBRATION_TARGETS
export const VALIDATION_TARGETS = SCREEN_ACCURACY_TARGETS
export function gazeFeature(direction: Vector3): Point | null {
  return finite(direction) && direction[2] < -0.1
    ? [direction[0] / -direction[2], direction[1] / -direction[2]]
    : null
}
const MAX_EYE_PAIR_SKEW_MS = 65
export const MAX_EYE_PAIR_AGE_MS = 200
function usableEyeFeature(
  frame: TrackingFrame | null,
  now: number
): Point | null {
  const confidence = frame?.detection.ellipse?.confidence ?? 0
  if (
    !frame?.gaze ||
    !Number.isFinite(frame.timestamp) ||
    !Number.isFinite(now) ||
    now < frame.timestamp ||
    now - frame.timestamp > MAX_EYE_PAIR_AGE_MS ||
    frame.detection.tracking === "lost" ||
    frame.detection.tracking === "reacquiring" ||
    !Number.isFinite(confidence) ||
    confidence < 0.5 ||
    confidence > 1
  ) {
    return null
  }
  return gazeFeature(frame.gaze.direction)
}

/** Use each eye frame at most once. A short poll may still display the last fresh pair. */
export class BinocularFrameSynchronizer {
  private firstId = -1
  private secondId = -1
  private pair: BinocularReading | null = null

  read(
    first: TrackingFrame | null,
    second: TrackingFrame | null,
    now: number
  ): BinocularReading | null {
    const feature = usableEyeFeature(first, now)
    const secondEye = usableEyeFeature(second, now)
    if (!first || !second || !feature || !secondEye) {
      this.pair = null
      return null
    }
    if (
      first.id > this.firstId &&
      second.id > this.secondId &&
      Math.abs(first.timestamp - second.timestamp) <= MAX_EYE_PAIR_SKEW_MS
    ) {
      this.firstId = first.id
      this.secondId = second.id
      this.pair = {
        id: first.id,
        // Both observations must be newer than the target's settle interval.
        timestamp: Math.min(first.timestamp, second.timestamp),
        feature,
        secondEye,
        ...(first.gaze?.origin &&
        second.gaze?.origin &&
        finite(first.gaze.origin) &&
        finite(second.gaze.origin)
          ? {
              rays: {
                first: {
                  origin: [...first.gaze.origin] as Vector3,
                  direction: [...first.gaze.direction] as Vector3,
                },
                second: {
                  origin: [...second.gaze.origin] as Vector3,
                  direction: [...second.gaze.direction] as Vector3,
                },
              },
            }
          : {}),
        confidence: Math.min(
          first.detection.ellipse!.confidence,
          second.detection.ellipse!.confidence
        ),
      }
    }
    if (this.pair && now - this.pair.timestamp > MAX_EYE_PAIR_AGE_MS) {
      this.pair = null
    }
    return this.pair
  }
}
export function mapGaze(
  calibration: Calibration,
  feature: Point,
  headPose?: HeadPose | null,
  secondEye?: Point
): Point | null {
  if (!finite(feature)) {
    return null
  }
  if (calibration.binocular) {
    return mapBinocularGaze(calibration.binocular, feature, secondEye)
  }
  if (calibration.headCompensation) {
    if (!headPose) {
      return null
    }
    return mapHeadCompensatedGaze(
      calibration.headCompensation,
      feature,
      headPose
    )
  }
  if (calibration.quadraticMapping) {
    return applyQuadraticMapping(
      calibration.quadraticMapping,
      calibration.coefficients,
      feature
    )
  }
  return applyAffineMapping(calibration.coefficients, feature)
}
function fitMapping(
  samples: CalibrationSample[],
  orientation: GazeOrientation,
  validate: boolean,
  screenAspectRatio: number
): Calibration | null {
  if (samples.some((sample) => sample.headPose)) {
    const headCompensation = fitHeadCompensation(
      samples,
      orientation,
      validate,
      screenAspectRatio
    )
    if (!headCompensation) {
      return null
    }
    return {
      coefficients: headCompensation.coefficients,
      headCompensation,
      validationError: headCompensation.validationError,
    }
  }
  const coefficients = fitAffineMapping(samples)
  if (!coefficients) {
    return null
  }
  let validationError = 0
  if (validate) {
    const error = mappingValidationError(samples)
    if (error === null) {
      return null
    }
    validationError = error
    const nonlinear = selectQuadraticMapping(samples, coefficients, error)
    if (nonlinear) {
      return {
        coefficients,
        quadraticMapping: nonlinear.mapping,
        validationError: nonlinear.validationError,
      }
    }
  }
  return { coefficients, validationError }
}
export function fitCalibration(
  samples: CalibrationSample[],
  orientation: GazeOrientation = DEFAULT_GAZE_ORIENTATION,
  screenAspectRatio = 1.6
): Calibration | null {
  if (new Set(samples.map((sample) => sample.target.join(","))).size < 9) {
    return null
  }
  if (samples.some((sample) => sample.secondEye)) {
    const result = fitBinocularMapping(
      samples,
      samples.map(({ target }) => target.join(","))
    )
    const coefficients = fitAffineMapping(samples)
    return result && coefficients
      ? {
          coefficients,
          binocular: result.mapping,
          validationError: result.validationRms,
        }
      : null
  }
  return fitMapping(samples, orientation, true, screenAspectRatio)
}
export function fitInitialCalibration(
  samples: CalibrationSample[],
  orientation: GazeOrientation = DEFAULT_GAZE_ORIENTATION
): Calibration | null {
  // Bootstrap directional guidance at the neutral pose; this is never a head compensation model.
  return fitMapping(
    samples.map((sample) => ({
      feature: sample.feature,
      target: sample.target,
    })),
    orientation,
    false,
    1.6
  )
}
/** Validation uses the same paired ray/pose projections as calibration collection. */
export function mapCalibrationSample(
  calibration: Calibration,
  sample: CalibrationSample
): Point | null {
  if (!calibration.headCompensation || !sample.headMeasurements) {
    return mapGaze(
      calibration,
      sample.feature,
      sample.headPose,
      sample.secondEye
    )
  }
  if (sample.headMeasurements.length === 0) {
    return null
  }
  const mean: Point = [0, 0]
  for (const measurement of sample.headMeasurements) {
    const point = mapGaze(calibration, measurement.feature, measurement.pose)
    if (!point) {
      return null
    }
    mean[0] += point[0] / sample.headMeasurements.length
    mean[1] += point[1] / sample.headMeasurements.length
  }
  return mean
}

export function screenValidationReadings(
  calibration: Calibration,
  samples: CalibrationSample[],
  offset: Point = [0, 0],
  alignment: SessionAlignment | null = null
): ValidationReading[] {
  const readings: ValidationReading[] = []
  let fallbackTimestamp = 0
  for (const [targetId, sample] of samples.entries()) {
    if (sample.measurements?.length) {
      for (const measurement of sample.measurements) {
        readings.push({
          timestamp: measurement.timestamp,
          targetId,
          target: sample.target,
          point: applyGazeOffset(
            alignGazePoint(
              mapGaze(
                calibration,
                measurement.feature,
                measurement.headPose,
                measurement.secondEye
              ),
              alignment
            ),
            offset
          ),
        })
      }
    } else if (sample.headMeasurements?.length) {
      for (const measurement of sample.headMeasurements) {
        readings.push({
          timestamp: measurement.pose.timestamp,
          targetId,
          target: sample.target,
          point: applyGazeOffset(
            alignGazePoint(
              mapGaze(calibration, measurement.feature, measurement.pose),
              alignment
            ),
            offset
          ),
        })
      }
    } else {
      readings.push({
        timestamp: fallbackTimestamp++,
        targetId,
        target: sample.target,
        point: applyGazeOffset(
          alignGazePoint(mapCalibrationSample(calibration, sample), alignment),
          offset
        ),
      })
    }
  }
  return readings
}

export function evaluateScreenValidation(
  calibration: Calibration,
  samples: CalibrationSample[],
  viewport: ValidationViewport,
  offset: Point = [0, 0],
  alignment: SessionAlignment | null = null
): ValidationMetrics {
  return evaluateValidation(
    screenValidationReadings(calibration, samples, offset, alignment),
    viewport
  )
}
