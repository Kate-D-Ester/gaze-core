import * as tf from "@tensorflow/tfjs"
import { createLandmarker } from "./face-landmarker"
import type {
  Point,
  RemoteObservation,
  RemoteProcessingTiming,
  RemoteProcessor,
} from "./remote-eye-tracking.types"
import {
  buildRgbFeatures,
  inspectRgbFace,
  prepareBlazeGazeGeometry,
  type RgbPixels,
} from "./rgb-features"
import { selectRgbBackend } from "./rgb-backend"
import { releaseUnusedRgbBackends } from "./rgb-backend-resources"
import type { RgbAppearanceReadout } from "./rgb-appearance.types"
import type { RgbBackend } from "./rgb-backend.types"
import { createRgbEyePatchPlan, sampleRgbEyePatch } from "./rgb-eye-patch"
import { reusableRgbGeometry, RgbLidReadoutGuard } from "./rgb-geometry-history"
import type { RgbGeometryHistory } from "./rgb-geometry-history.types"
import type { RgbEyelidHistory } from "./rgb-features.types"
import { RGB_BASE_MODEL_VERSION } from "./rgb-model-version"
import { refineRgbIrisOffsets } from "./rgb-iris-features"
import { buildTrackingVectors } from "./tracking-vectors"
import {
  nativeGazeSlopes,
  nativeHeadAngles,
  planNativeGazeReadback,
  sampleNativeEye,
} from "../../../../../research/gaze-3d/browser/native-gaze-input"
import { loadNativeGazeModel } from "../../../../../research/gaze-3d/browser/native-gaze-model"
import {
  createRgbAppearanceReadout,
  runRgbAppearanceReadout,
  RGB_EMBEDDING_VERSION,
} from "./rgb-appearance"
export {
  createRgbAppearanceReadout,
  runRgbAppearanceReadout,
} from "./rgb-appearance"
export const RGB_METHODS = {
  mobile: "Local BlazeGaze + iris + handheld head pose",
  webcam: "Local BlazeGaze + iris + desktop head pose",
} as const
const ASSETS = "/models/remote-eye-tracking"
const NATIVE_GAZE_ASSETS = "/vision-runtime/gaze-direction"
/** Loads and checks the pretrained three-input model before exposing a processor. */
export async function loadRgbAppearanceModel(
  source: string | tf.io.IOHandler
): Promise<tf.LayersModel> {
  const model = await tf.loadLayersModel(source)
  const shapes = model.inputs.map((input) => input.shape)
  if (
    shapes.length !== 3 ||
    shapes[0].slice(1).join(",") !== "128,512,3" ||
    shapes[1][1] !== 3 ||
    shapes[2][1] !== 3 ||
    model.outputs.length !== 1 ||
    model.outputs[0].shape[1] !== 2
  ) {
    model.dispose()
    throw new Error(
      "The bundled RGB appearance model has incompatible inputs or outputs"
    )
  }
  model.trainable = false
  return model
}
/** All tensors, including unwanted prediction outputs, are scoped/disposed per frame. */
export async function runRgbAppearanceModel(
  model: tf.LayersModel | RgbAppearanceReadout,
  patch: RgbPixels,
  headVector: [number, number, number],
  faceOrigin: [number, number, number]
): Promise<Point | null> {
  const result = await runRgbAppearanceReadout(
    model,
    patch,
    headVector,
    faceOrigin
  )
  return result.point
}

async function activateTensorBackend(backend: RgbBackend): Promise<boolean> {
  try {
    if (!(await tf.setBackend(backend))) {
      return false
    }
    await tf.ready()
    if (backend === "webgl") {
      // Avoid changing calibration features on GPUs limited to half precision.
      return (
        tf.env().getBool("WEBGL_RENDER_FLOAT32_CAPABLE") &&
        tf.env().getBool("WEBGL_RENDER_FLOAT32_ENABLED")
      )
    }
    return true
  } catch {
    return false
  }
}
async function initializeTensorBackend(
  mode: "mobile" | "webcam",
  preferCpu: boolean
): Promise<RgbBackend> {
  const { setWasmPaths } = await import("@tensorflow/tfjs-backend-wasm")
  setWasmPaths(`${ASSETS}/tfjs-wasm/`)
  // Workers without cross-origin isolation cannot use SharedArrayBuffer. Single-thread SIMD
  // keeps the local WASM fallback available without adding deployment-header requirements.
  tf.env().set("WASM_HAS_MULTITHREAD_SUPPORT", false)
  const candidates: RgbBackend[] =
    mode === "mobile" ? ["wasm", "webgl", "cpu"] : ["webgl", "wasm", "cpu"]
  for (const backend of candidates) {
    if (preferCpu && backend === "webgl") {
      continue
    }
    if (await activateTensorBackend(backend)) {
      return backend
    }
  }
  throw new Error("No local TensorFlow inference backend is available")
}
function createBenchmarkEyePatch(sample: number): RgbPixels {
  const width = 512
  const height = 128
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4
      data[index] = (x + sample * 61) % 256
      data[index + 1] = (y * 2 + sample * 37) % 256
      data[index + 2] = (x + y + sample * 23) % 256
      data[index + 3] = 255
    }
  }
  return { width, height, data }
}
/** Lazy, entirely same-origin inference. The caller owns and closes each transferred bitmap. */
export async function createRgbProcessor(
  mode: "mobile" | "webcam",
  preferCpu = false
): Promise<RemoteProcessor> {
  const preferredBackend = await initializeTensorBackend(mode, preferCpu)
  const {
    landmarker,
    canvas: visionCanvas,
    delegate,
  } = await createLandmarker({ preferCpu })
  let model: tf.LayersModel
  try {
    model = await loadRgbAppearanceModel(`${ASSETS}/blazegaze/model.json`)
  } catch (error) {
    landmarker.close()
    visionCanvas.width = visionCanvas.height = 0
    throw error
  }
  let readout: RgbAppearanceReadout | null = null
  let backend: RgbBackend
  try {
    readout = createRgbAppearanceReadout(model)
    const patches = [createBenchmarkEyePatch(0), createBenchmarkEyePatch(1)]
    backend = await selectRgbBackend(preferredBackend, {
      activate: (kind) =>
        preferCpu && kind === "webgl"
          ? Promise.resolve(false)
          : activateTensorBackend(kind),
      predict: (sample) =>
        runRgbAppearanceModel(
          readout!,
          patches[sample]!,
          [0, 0, -1],
          [0, 0, 60]
        ),
      now: () => performance.now(),
    })
    // Restore warmed weights to the chosen backend before the first camera frame.
    await runRgbAppearanceModel(readout, patches[0]!, [0, 0, -1], [0, 0, 60])
    releaseUnusedRgbBackends(model)
  } catch (error) {
    model.dispose()
    landmarker.close()
    visionCanvas.width = visionCanvas.height = 0
    throw error
  }
  const canvas = new OffscreenCanvas(1, 1)
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) {
    model.dispose()
    landmarker.close()
    visionCanvas.width = visionCanvas.height = 0
    throw new Error(
      "Unable to read camera pixels for local eye appearance inference"
    )
  }
  let directionLoadError: string | undefined
  const nativeModel = await loadNativeGazeModel(NATIVE_GAZE_ASSETS).catch(
    (error: unknown) => {
      directionLoadError =
        error instanceof Error ? error.message : String(error)
      return null
    }
  )
  let disposed = false
  let busy = false
  let lastTimestamp = -Infinity
  let lastBlinkAt = -Infinity
  let physicalHistory: RgbGeometryHistory | null = null
  const eyelidHistory: RgbEyelidHistory = []
  const lidReadout = new RgbLidReadoutGuard(mode)
  let previousSize = ""
  const method = `${RGB_METHODS[mode]} (${delegate}/${backend})${nativeModel ? " + gaze direction" : ""}`
  return {
    async process(
      frame: ImageBitmap,
      timestamp: number
    ): Promise<RemoteObservation> {
      const start = performance.now()
      const width = frame.width
      const height = frame.height
      const timing: RemoteProcessingTiming = {}
      const empty = (reason: string): RemoteObservation => {
        lidReadout.reset()
        return {
          timestamp,
          width,
          height,
          feature: null,
          quality: 0,
          reason,
          eyes: [],
          faceBox: null,
          pose: null,
          basePoint: null,
          method,
          webcamDirectionError: directionLoadError,
          processingMs: performance.now() - start,
          timing,
        }
      }
      if (disposed) {
        return empty("processor-disposed")
      }
      if (busy) {
        return empty("processor-busy")
      }
      if (
        !Number.isFinite(timestamp) ||
        timestamp < 0 ||
        timestamp <= lastTimestamp
      ) {
        return empty("stale-frame")
      }
      if (!(width > 0 && height > 0)) {
        return empty("invalid-frame")
      }
      lastTimestamp = timestamp
      busy = true
      try {
        const size = `${width}x${height}`
        if (size !== previousSize) {
          canvas.width = width
          canvas.height = height
          physicalHistory = null
          eyelidHistory.length = 0
          lastBlinkAt = -Infinity
          previousSize = size
        }
        const landmarksStart = performance.now()
        const result = landmarker.detectForVideo(frame, timestamp)
        const geometry = inspectRgbFace(result, width, height, {
          eyelidHistory,
          timestamp,
          trackVisibleEyes: true,
        })
        timing.landmarksMs = performance.now() - landmarksStart
        const previous = reusableRgbGeometry(physicalHistory, {
          timestamp,
          width,
          height,
          reason: geometry.valid ? null : geometry.reason,
        })
        if (!previous) {
          physicalHistory = null
        }
        if (!geometry.valid) {
          if (geometry.reason === "blink") {
            lastBlinkAt = timestamp
          }
          if (
            geometry.reason !== "blink" &&
            geometry.reason !== "eye-obscured"
          ) {
            eyelidHistory.length = 0
            lastBlinkAt = -Infinity
          }
          return empty(geometry.reason)
        }
        const patchPlanStart = performance.now()
        const plan = createRgbEyePatchPlan(width, height, geometry.landmarks)
        const vectors = buildTrackingVectors(geometry)
        const nativeCrops =
          nativeModel && plan.sourceRect && geometry.visibleEyes?.every(Boolean)
            ? planNativeGazeReadback(vectors, plan.sourceRect, width, height)
            : null
        const rect = nativeCrops?.readback ?? plan.sourceRect
        const readbackStart = performance.now()
        let pixels: ImageData | null = null
        if (rect) {
          context.drawImage(
            frame,
            rect.x,
            rect.y,
            rect.width,
            rect.height,
            rect.x,
            rect.y,
            rect.width,
            rect.height
          )
          pixels = context.getImageData(rect.x, rect.y, rect.width, rect.height)
        }
        timing.readbackMs = performance.now() - readbackStart
        timing.readbackPixels = rect ? rect.width * rect.height : 0
        const patchStart = performance.now()
        const origin: Point = rect ? [rect.x, rect.y] : [0, 0]
        const irisStart = performance.now()
        const irisRefinement = refineRgbIrisOffsets(pixels, origin, geometry)
        timing.irisRefinementMs = performance.now() - irisStart
        const visible = (geometry.visibleEyes ?? [true, true]).map(
          (visible, eye) =>
            visible &&
            (!geometry.uncertainIris?.[eye] ||
              irisRefinement.confidence[eye]! >= 0.35)
        )
        if (!visible[0] || !visible[1]) {
          lidReadout.reset()
          if (!visible.some(Boolean)) {
            lastBlinkAt = timestamp
            return empty("blink")
          }
          // After closure, an ambiguous lid contour can still be part of the
          // same blink. A clear iris obstruction can hand off immediately.
          if (
            timestamp - lastBlinkAt < 750 &&
            (geometry.possibleBlink || geometry.uncertainIris?.some(Boolean))
          ) {
            return empty("blink")
          }
          const singleRgbEye = visible[0] ? "rightEye" : "leftEye"
          return {
            ...empty("eye-obscured"),
            singleRgbEye,
            reason: null,
            quality: geometry.quality,
            eyes: geometry.eyes.filter((_, i) => visible[i]),
            pose: geometry.pose,
            faceBox: geometry.faceBox,
            vectors: {
              ...vectors,
              rightEye: visible[0] ? vectors.rightEye : null,
              leftEye: visible[1] ? vectors.leftEye : null,
            },
          }
        }
        lastBlinkAt = -Infinity
        const patch = sampleRgbEyePatch(pixels, plan, origin)
        timing.eyePatchMs =
          performance.now() - patchStart + (readbackStart - patchPlanStart)
        if (!patch) {
          physicalHistory = null
          return empty("invalid-appearance-prediction")
        }
        const geometryStart = performance.now()
        const input = prepareBlazeGazeGeometry(
          geometry,
          width,
          height,
          previous
        )
        timing.geometryMs = performance.now() - geometryStart
        const appearanceStart = performance.now()
        const appearanceRead = runRgbAppearanceReadout(
          readout!,
          patch,
          input.headVector,
          input.faceOrigin
        )
        let nativeRead: Promise<Point | null> | null = null
        let directionError = directionLoadError
        if (nativeModel && nativeCrops && pixels) {
          const headAnglesDegrees = nativeHeadAngles(geometry.pose)
          const leftEye = sampleNativeEye(pixels, origin, nativeCrops.left)
          const rightEye = sampleNativeEye(pixels, origin, nativeCrops.right)
          if (headAnglesDegrees && leftEye && rightEye) {
            nativeRead = nativeModel
              .predict({ headAnglesDegrees, leftEye, rightEye })
              .then(({ vector }) => nativeGazeSlopes(vector))
              .catch((error: unknown) => {
                directionError =
                  error instanceof Error ? error.message : String(error)
                return null
              })
          }
        }
        const [appearance, direction] = await Promise.all([
          appearanceRead,
          nativeRead,
        ])
        timing.appearanceMs = performance.now() - appearanceStart
        const guarded =
          appearance.point &&
          lidReadout.read(
            geometry,
            appearance.point,
            direction,
            timestamp,
            width,
            height
          )
        const basePoint = guarded?.point ?? null
        const feature = buildRgbFeatures(mode, geometry, basePoint)
        if (disposed) {
          return empty("processor-disposed")
        }
        if (!feature) {
          physicalHistory = null
          return empty("invalid-appearance-prediction")
        }
        physicalHistory = {
          model: {
            faceWidthCm: input.faceWidthCm,
            depth: input.faceOrigin[2],
          },
          width,
          height,
          timestamp,
        }
        return {
          timestamp,
          width,
          height,
          feature,
          quality: geometry.quality,
          reason: null,
          eyes: geometry.eyes,
          faceBox: geometry.faceBox,
          pose: geometry.pose,
          basePoint,
          baseModelVersion: RGB_BASE_MODEL_VERSION,
          webcamDirection: guarded?.direction ?? undefined,
          ...(guarded &&
            guarded.weight > 0 &&
            appearance.point && {
              lidAdjustment: {
                weight: guarded.weight,
                rawAppearanceX: appearance.point[0],
                rawDirectionX: direction?.[0],
                rawAppearanceY: appearance.point[1],
                rawDirectionY: direction?.[1],
              },
            }),
          webcamDirectionError: directionError,
          appearanceEmbedding: appearance.embedding ?? undefined,
          appearanceVersion: RGB_EMBEDDING_VERSION,
          irisRefinement,
          vectors,
          method,
          processingMs: performance.now() - start,
          timing,
        }
      } catch (error) {
        physicalHistory = null
        eyelidHistory.length = 0
        return empty(
          `RGB inference failed: ${error instanceof Error ? error.message : String(error)}`
        )
      } finally {
        busy = false
      }
    },
    dispose() {
      if (disposed) {
        return
      }
      disposed = true
      physicalHistory = null
      eyelidHistory.length = 0
      model.dispose()
      void nativeModel?.dispose().catch(() => undefined)
      landmarker.close()
      canvas.width = canvas.height = 0
      const gl = visionCanvas.getContext("webgl2")
      gl?.getExtension("WEBGL_lose_context")?.loseContext()
      visionCanvas.width = visionCanvas.height = 0
    },
  }
}
