import { TrackingEngine } from "../../../frontend/apps/web/src/features/eye-tracking/engine"
import { loadOpenCv } from "../../../frontend/apps/web/src/features/eye-tracking/opencv"
import { getTrackerModelLockStatus } from "../../../frontend/apps/web/src/features/eye-tracking/eye-model"
import { gazeFeature } from "../../../frontend/apps/web/src/features/eye-tracking/calibration"
import { cameraFrameGeometry } from "../../../frontend/apps/web/src/features/eye-tracking/camera-transform"
import type { CameraTransform } from "../../../frontend/apps/web/src/features/eye-tracking/camera-transform.types"
import type { FrameSettings } from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void }
    gazeCoreTracker?: { message(value: TrackerRequest): void }
  }
}

type TrackerRequest =
  | { type: "configure"; settings: FrameSettings; transform: CameraTransform }
  | { type: "reset" }
  | {
      type: "frame"
      jpegBase64: string
      timestampNs: number
      frameId: number
    }

const settings: FrameSettings = {
  format: "spatial",
  roi: { x: 48, y: 36, width: 544, height: 408 },
  threshold: 0,
  thresholdMode: "auto",
  fov: 45,
  radiusMm: 12,
  corners: null,
  locked: false,
}
let transform: CameraTransform = { rotation: 0, mirrorX: false, mirrorY: false }
let engine: TrackingEngine | null = null
let framePending = false
let previousFrameId = 0
let engineConfiguration = ""

function post(value: Record<string, unknown>) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(value))
}

function processFrame(request: Extract<TrackerRequest, { type: "frame" }>) {
  const activeEngine = engine
  if (!activeEngine || framePending || request.frameId <= previousFrameId) return
  framePending = true
  previousFrameId = request.frameId
  const image = new Image()
  image.onload = () => {
    try {
      const width = image.naturalWidth
      const height = image.naturalHeight
      const outputWidth = transform.rotation % 180 === 0 ? width : height
      const outputHeight = transform.rotation % 180 === 0 ? height : width
      const canvas = document.createElement("canvas")
      canvas.width = outputWidth
      canvas.height = outputHeight
      const context = canvas.getContext("2d", { willReadFrequently: true })
      if (!context) throw new Error("Could not initialize the eye tracker image buffer.")
      const geometry = cameraFrameGeometry(width, height, transform, {
        width: outputWidth,
        height: outputHeight,
      })
      context.setTransform(...geometry.matrix)
      context.drawImage(image, 0, 0, width, height)
      const rgba = context.getImageData(0, 0, outputWidth, outputHeight).data
      const roi = {
        x: Math.max(0, Math.min(outputWidth - 24, Math.round(settings.roi.x))),
        y: Math.max(0, Math.min(outputHeight - 24, Math.round(settings.roi.y))),
        width: 0,
        height: 0,
      }
      roi.width = Math.max(24, Math.min(outputWidth - roi.x, Math.round(settings.roi.width)))
      roi.height = Math.max(24, Math.min(outputHeight - roi.y, Math.round(settings.roi.height)))
      const frameSettings = { ...settings, roi }
      const frame = activeEngine.process(
        rgba,
        outputWidth,
        outputHeight,
        frameSettings,
        request.frameId,
        request.timestampNs / 1_000_000,
        false
      )
      const lockStatus = getTrackerModelLockStatus(
        frameSettings,
        { width: outputWidth, height: outputHeight },
        frame.model
      )
      const ellipse = frame.detection.ellipse
      const candidate = frame.detection.candidate
      const feature = frame.gaze ? gazeFeature(frame.gaze.direction) : null
      post({
        type: "frame",
        frameId: request.frameId,
        timestampNs: request.timestampNs,
        width: outputWidth,
        height: outputHeight,
        status: frame.detection.tracking ?? "lost",
        lossReason: frame.detection.reason,
        confidence: ellipse?.confidence ?? candidate?.confidence ?? 0,
        pupil: ellipse
          ? {
              x: ellipse.center[0] + roi.x,
              y: ellipse.center[1] + roi.y,
              major: ellipse.major,
              minor: ellipse.minor,
              angle: ellipse.angle,
              confidence: ellipse.confidence,
            }
          : null,
        candidate: candidate
          ? {
              x: candidate.center[0] + roi.x,
              y: candidate.center[1] + roi.y,
              major: candidate.major,
              minor: candidate.minor,
              angle: candidate.angle,
              confidence: candidate.confidence,
            }
          : null,
        gazeFeature: feature ? { x: feature[0], y: feature[1] } : null,
        roi,
        model: frame.model
          ? {
              x: frame.model.center[0],
              y: frame.model.center[1],
              radius: frame.model.radius,
              samples: frame.model.samples,
              coverage: frame.model.coverage,
              ready: lockStatus.ready,
              progress: lockStatus.progress,
            }
          : null,
      })
    } catch (error) {
      post({
        type: "error",
        message: error instanceof Error ? error.message : "Eye tracking failed.",
      })
    } finally {
      framePending = false
    }
  }
  image.onerror = () => {
    framePending = false
    post({ type: "error", message: "Could not decode an eye camera frame." })
  }
  image.src = `data:image/jpeg;base64,${request.jpegBase64}`
}

window.gazeCoreTracker = {
  message(request) {
    if (request.type === "reset") {
      engine?.reset()
    } else if (request.type === "configure") {
      const nextConfiguration = JSON.stringify([
        request.settings.format,
        request.settings.roi,
        request.settings.threshold,
        request.settings.thresholdMode,
        request.settings.fov,
        request.settings.radiusMm,
        request.settings.corners,
        request.transform,
      ])
      const changed = engineConfiguration !== "" && engineConfiguration !== nextConfiguration
      Object.assign(settings, request.settings)
      transform = request.transform
      engineConfiguration = nextConfiguration
      if (changed && engine) engine.reset()
    } else {
      processFrame(request)
    }
  },
}

void loadOpenCv()
  .then(({ cv }) => {
    engine = new TrackingEngine(cv)
    post({ type: "ready" })
  })
  .catch((error) => {
    post({
      type: "error",
      message: error instanceof Error ? error.message : "Could not load the web eye tracker.",
    })
  })
