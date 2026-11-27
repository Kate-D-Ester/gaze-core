import type { Ellipse } from "../eye-tracking/eye-tracking.types"
import { pointInPolygon } from "../eye-tracking/geometry"
import { loadOpenCv } from "../eye-tracking/opencv"
import { createLandmarker } from "./face-landmarker"
import { IrBinocularPupilRefiner, IrEyeTracker } from "./ir-eye-tracker"
import type { IrPupilRefinementEye } from "./ir-eye-tracker"
import {
  buildIrFaceFeatures,
  IR_EYE_CORNERS,
  irEyeAperture,
  irEyeRegions,
  irEyeSearchBounds,
  irFaceTrackingScale,
} from "./ir-face-features"
import { buildIrFeatures } from "./ir-features"
import { buildTrackingVectors } from "./tracking-vectors"
import { buildIrRigidFrame } from "./ir-perspective"
import type { IrSphereObservation } from "./ir-face-features.types"
import type {
  IrEyeFrame,
  IrFaceLocator,
  IrProcessorOptions,
} from "./ir-processor.types"
import type {
  Point,
  Rect,
  RemoteObservation,
  RemoteProcessor,
} from "./remote-eye-tracking.types"
import { inspectRgbFace } from "./rgb-features"
export type { IrFaceLocator } from "./ir-processor.types"
async function loadFaceLocator(): Promise<IrFaceLocator> {
  const { landmarker, canvas } = await createLandmarker({
    outputFaceBlendshapes: false,
  })
  return {
    detect: (frame, timestamp) => landmarker.detectForVideo(frame, timestamp),
    dispose() {
      landmarker.close()
      canvas
        .getContext("webgl2")
        ?.getExtension("WEBGL_lose_context")
        ?.loseContext()
      canvas.width = canvas.height = 0
    },
  }
}
const maxProcessingDimension = 640
function pixelRoi(roi: Rect, width: number, height: number): Rect | null {
  if (
    ![roi.x, roi.y, roi.width, roi.height, width, height].every(
      Number.isFinite
    ) ||
    roi.width <= 0 ||
    roi.height <= 0 ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  const x = Math.floor(clamp(roi.x) * width)
  const y = Math.floor(clamp(roi.y) * height)
  const right = Math.ceil(clamp(roi.x + roi.width) * width)
  const bottom = Math.ceil(clamp(roi.y + roi.height) * height)
  return right - x >= 24 && bottom - y >= 24
    ? { x, y, width: right - x, height: bottom - y }
    : null
}
function automaticRegion(roi: Rect) {
  return roi.x === 0 && roi.y === 0 && roi.width === 1 && roi.height === 1
}
/** Only eye crops are resized; the original camera frame supplies all pupil pixels. */
export async function createIrProcessor(
  options: IrProcessorOptions = {}
): Promise<RemoteProcessor> {
  if (typeof OffscreenCanvas === "undefined") {
    throw new Error(
      "IR processing requires worker canvas support in this browser"
    )
  }
  const { cv } = await loadOpenCv()
  let locator: IrFaceLocator | null = options.faceLocator ?? null
  if (options.faceLocator === undefined) {
    try {
      locator = await loadFaceLocator()
    } catch {
      /* Close-up pupil/reflection tracking can still run without face inference. */
    }
  }
  const canvas = new OffscreenCanvas(1, 1)
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) {
    locator?.dispose()
    throw new Error("The IR worker could not create its image canvas")
  }
  const closeup = new IrEyeTracker(cv)
  const eyeTrackers = [new IrEyeTracker(cv), new IrEyeTracker(cv)]
  const pupilRefiner = new IrBinocularPupilRefiner()
  const resetTracking = () => {
    closeup.reset()
    eyeTrackers.forEach((eye) => eye.reset())
    pupilRefiner.reset()
  }
  let regionKey = ""
  let disposed = false
  let lastTimestamp = -Infinity
  let pipeline: "face" | "closeup" | null = null
  function readPatch(frame: ImageBitmap, roi: Rect) {
    const scale = Math.min(
      1,
      maxProcessingDimension / Math.max(roi.width, roi.height)
    )
    const width = Math.round(roi.width * scale)
    const height = Math.round(roi.height * scale)
    canvas.width = width
    canvas.height = height
    context!.drawImage(
      frame,
      roi.x,
      roi.y,
      roi.width,
      roi.height,
      0,
      0,
      width,
      height
    )
    const rgba = context!.getImageData(0, 0, width, height).data
    const gray = new Uint8Array(width * height)
    for (let i = 0; i < gray.length; i++) {
      gray[i] = Math.round(
        0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]
      )
    }
    return {
      gray,
      width,
      height,
      x: roi.x,
      y: roi.y,
      scaleX: roi.width / width,
      scaleY: roi.height / height,
    }
  }
  function measure(
    frame: ImageBitmap,
    roi: Rect,
    timestamp: number,
    threshold: number,
    tracker: IrEyeTracker,
    eyeFrame?: IrEyeFrame
  ) {
    const patch = readPatch(frame, roi)
    const { gray, width, height, scaleX, scaleY } = patch
    const scale = Math.min(
      1,
      maxProcessingDimension / Math.max(roi.width, roi.height)
    )
    const eyeCoordinates = eyeFrame
      ? {
          origin: [
            (eyeFrame.center[0] - roi.x) * scale,
            (eyeFrame.center[1] - roi.y) * scale,
          ] as Point,
          scale: eyeFrame.trackingScale * scale,
          angle: eyeFrame.angle,
        }
      : undefined
    const centerRegion = eyeFrame?.aperture.map(([x, y]): Point => [
      (x - roi.x) * scale,
      (y - roi.y) * scale,
    ])
    const recoveryOptions =
      eyeFrame && eyeCoordinates
        ? {
            expectedCenter: eyeCoordinates.origin,
            centerRadius:
              Math.max(
                6,
                ...eyeFrame.aperture.map(([x, y]) =>
                  Math.hypot(x - eyeFrame.center[0], y - eyeFrame.center[1])
                )
              ) * scale,
            maxRadius: eyeFrame.span * 0.22 * scale,
            centerRegion,
          }
        : undefined
    const detected = tracker.process(
      gray,
      width,
      height,
      threshold,
      timestamp,
      {
        maxRadius: eyeFrame
          ? (eyeFrame.search?.maxRadius ?? eyeFrame.span * 0.22) * scale
          : undefined,
        centerRadius: eyeFrame
          ? (eyeFrame.search?.centerRadius ?? eyeFrame.span * 0.42) * scale
          : undefined,
        expectedCenter: eyeFrame?.search
          ? [
              (eyeFrame.search.center[0] - roi.x) * scale,
              (eyeFrame.search.center[1] - roi.y) * scale,
            ]
          : eyeCoordinates?.origin,
        centerRegion,
      },
      eyeCoordinates,
      recoveryOptions
    )
    const pupil: Ellipse | null = detected.pupil
      ? {
          ...detected.pupil,
          center: [
            roi.x + detected.pupil.center[0] * scaleX,
            roi.y + detected.pupil.center[1] * scaleY,
          ],
          major: detected.pupil.major * Math.sqrt(scaleX * scaleY),
          minor: detected.pupil.minor * Math.sqrt(scaleX * scaleY),
        }
      : null
    const glint: Point | null = detected.glint
      ? [roi.x + detected.glint[0] * scaleX, roi.y + detected.glint[1] * scaleY]
      : null
    return { detected, pupil, glint, patch, eyeFrame }
  }
  return {
    async process(frame, timestamp, settings) {
      const started = performance.now()
      const roi = pixelRoi(settings.roi, frame.width, frame.height)
      const empty = (reason: string): RemoteObservation => ({
        timestamp,
        width: frame.width,
        height: frame.height,
        feature: null,
        quality: 0,
        reason,
        eyes: [],
        glints: [],
        eyeRegions: [],
        faceBox: roi,
        pose: null,
        basePoint: null,
        method: "IR pupil detection",
        processingMs: performance.now() - started,
      })
      if (disposed) {
        return empty("IR processor stopped")
      }
      if (!roi || !Number.isFinite(timestamp) || timestamp <= lastTimestamp) {
        resetTracking()
        return empty("Waiting for a fresh valid IR frame")
      }
      lastTimestamp = timestamp
      const key = `${frame.width},${frame.height},${roi.x},${roi.y},${roi.width},${roi.height},${settings.threshold}`
      if (key !== regionKey) {
        resetTracking()
        pipeline = null
        regionKey = key
      }
      try {
        const automatic = automaticRegion(settings.roi)
        if (automatic && locator && pipeline !== "closeup") {
          const geometry = inspectRgbFace(
            locator.detect(frame, timestamp),
            frame.width,
            frame.height,
            { requireIris: false, allowPartialEyes: true }
          )
          if (geometry.valid) {
            pipeline = "face"
            const trackingScale = irFaceTrackingScale(geometry, frame.width)
            if (trackingScale === null) {
              resetTracking()
              return empty("IR head-reference scale unavailable")
            }
            const regions = irEyeRegions(geometry, frame.width, frame.height)
            const observed = regions.map((region, i) => {
              const [a, b] = IR_EYE_CORNERS[i].map(
                (index) => geometry.landmarks[index]
              )
              const span = Math.hypot(b[0] - a[0], b[1] - a[1])
              if (region.width < 24 || region.height < 24) {
                eyeTrackers[i].resetRecovery()
                return null
              }
              return measure(
                frame,
                region,
                timestamp,
                settings.threshold,
                eyeTrackers[i],
                {
                  center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
                  span,
                  trackingScale,
                  angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
                  aperture: irEyeAperture(geometry, i),
                  search: irEyeSearchBounds(geometry, i),
                }
              )
            })
            const rawCenters = observed.map(
              (result) => result?.pupil?.center ?? null
            ) as [Point | null, Point | null]
            const corrected: [boolean, boolean] = [false, false]
            if (settings.threshold === 0) {
              const refinementEyes = observed.map(
                (result): IrPupilRefinementEye | null => {
                  if (!result?.pupil || !result.eyeFrame) {
                    return null
                  }
                  return {
                    center: result.pupil.center,
                    radius: result.pupil.major,
                    strongEvidence: result.detected.strongEvidence === true,
                    polarity: result.detected.polarity,
                    origin: result.eyeFrame.center,
                    span: result.eyeFrame.span,
                    angle: result.eyeFrame.angle,
                  }
                }
              ) as [IrPupilRefinementEye | null, IrPupilRefinementEye | null]
              const centers = pupilRefiner.refine(
                refinementEyes,
                timestamp,
                (index, padding) => {
                  const result = observed[index]
                  if (!result) {
                    return null
                  }
                  if (padding === 0) {
                    return result.patch
                  }
                  const region = regions[index]
                  const x = Math.max(0, region.x - padding)
                  const y = Math.max(0, region.y - padding)
                  try {
                    return readPatch(frame, {
                      x,
                      y,
                      width:
                        Math.min(
                          frame.width,
                          region.x + region.width + padding
                        ) - x,
                      height:
                        Math.min(
                          frame.height,
                          region.y + region.height + padding
                        ) - y,
                    })
                  } catch {
                    // Optional refinement must not erase fresh native pupil measurements.
                    return null
                  }
                }
              )
              for (const index of [0, 1] as const) {
                const result = observed[index]
                const center = centers[index]
                if (
                  result?.pupil &&
                  result.eyeFrame &&
                  center &&
                  center.every(Number.isFinite) &&
                  pointInPolygon(center, result.eyeFrame.aperture) &&
                  Math.hypot(
                    center[0] - result.pupil.center[0],
                    center[1] - result.pupil.center[1]
                  ) > 0
                ) {
                  result.pupil = { ...result.pupil, center }
                  corrected[index] = true
                }
              }
            } else {
              pupilRefiner.reset()
            }
            const pupils = observed.map((result) => result?.pupil ?? null)
            const eyes = pupils.flatMap((pupil, index) =>
              pupil
                ? [
                    {
                      center: pupil.center,
                      radius: pupil.major,
                      reticleRadius: geometry.eyes[index]?.reticleRadius,
                    },
                  ]
                : []
            )
            const glints = observed.flatMap((result) =>
              result?.glint ? [result.glint] : []
            )
            const rigidFrame = buildIrRigidFrame(
              geometry,
              frame.width,
              frame.height
            )
            const binocularGeometry: IrSphereObservation | undefined =
              rigidFrame
                ? {
                    version: "ir-rigid-head-v2",
                    headConfidence: geometry.quality,
                    frame: rigidFrame,
                    pupils: observed.map((result) =>
                      result?.pupil
                        ? {
                            center: result.pupil.center,
                            confidence:
                              result.pupil.confidence *
                              (result.detected.strongEvidence ? 1 : 0.6),
                          }
                        : null
                    ) as IrSphereObservation["pupils"],
                  }
                : undefined
            const feedback = {
              eyes,
              glints,
              eyeRegions: regions,
              faceBox: geometry.faceBox,
              pose: geometry.pose,
              binocularGeometry,
              irPupilRefinement: {
                rawCenters,
                corrected,
                strongEvidence: observed.map(
                  (result) => result?.detected.strongEvidence === true
                ) as [boolean, boolean],
                polarity: observed.map(
                  (result) => result?.detected.polarity ?? null
                ) as ["dark" | "bright" | null, "dark" | "bright" | null],
              },
              vectors: buildTrackingVectors(
                geometry,
                pupils.map((pupil) => pupil?.center ?? null),
                "ir-pupil"
              ),
              method: "IR binocular pupils + head pose",
            }
            if (pupils.some((p) => !p)) {
              return {
                ...empty("Pupil not clear. Move closer or adjust IR lighting."),
                ...feedback,
              }
            }
            const features = buildIrFaceFeatures(
              geometry,
              pupils.map((p) => p!.center),
              settings.irRollCompensation ? "camera-axes-v2" : "legacy"
            )
            if (!features) {
              return { ...empty("IR pupil geometry unavailable"), ...feedback }
            }
            return {
              ...empty(""),
              ...feedback,
              ...features,
              quality: Math.min(
                geometry.quality,
                ...pupils.map((p) => p!.confidence)
              ),
              reason: null,
              processingMs: performance.now() - started,
            }
          }
          eyeTrackers.forEach((tracker) => tracker.resetRecovery())
          pupilRefiner.reset()
          if (pipeline === "face" || geometry.reason !== "face-not-found") {
            return empty(geometry.reason)
          }
        }
        // A real close-up can use PCCR. Never reinterpret small full-face blobs as a close-up eye.
        const { detected, pupil, glint } = measure(
          frame,
          roi,
          timestamp,
          settings.threshold,
          closeup
        )
        if (
          automatic &&
          pipeline !== "closeup" &&
          (!pupil || pupil.major < Math.sqrt(frame.width * frame.height) * 0.04)
        ) {
          return empty(
            locator
              ? "Face not found. Face the camera or select a close-up eye region."
              : "Automatic eye localization unavailable. Select one eye region."
          )
        }
        if (pupil && automatic) {
          pipeline = "closeup"
        }
        const feedback = {
          eyes: pupil ? [{ center: pupil.center, radius: pupil.major }] : [],
          glints: glint ? [glint] : [],
          eyeRegions: [roi],
          method: "IR pupil / corneal reflection",
        }
        if (!pupil || !glint) {
          return {
            ...empty(detected.reason ?? "IR pupil and reflection unavailable"),
            ...feedback,
          }
        }
        const features = buildIrFeatures(
          pupil,
          glint,
          frame.width,
          frame.height
        )
        if (!features.feature.every(Number.isFinite)) {
          return {
            ...empty("IR reference measurement is invalid"),
            ...feedback,
          }
        }
        return {
          ...empty(""),
          ...feedback,
          ...features,
          quality: detected.quality,
          reason: null,
          processingMs: performance.now() - started,
        }
      } catch {
        resetTracking()
        return empty(
          "IR frame processing failed; check the source and eye region"
        )
      }
    },
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      resetTracking()
      locator?.dispose()
      canvas.width = canvas.height = 1
    },
  }
}
