import { cameraFrameGeometry } from "../../../frontend/apps/web/src/features/eye-tracking/camera-transform"
import type { CameraTransform } from "../../../frontend/apps/web/src/features/eye-tracking/camera-transform.types"
import type { FrameSettings } from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void }
    gazeCoreWorkerSource?: string
    gazeCoreTracker?: { message(value: TrackerRequest): void }
  }
}

type FrameRequest = {
  type: "frame"
  jpegBase64: string
  timestampNs: number
  frameId: number
}

type TrackerRequest =
  | { type: "configure"; settings: FrameSettings & { lens?: unknown }; transform: CameraTransform }
  | { type: "reset" }
  | FrameRequest

type WorkerRequest = {
  type: "frame"
  generation: number
  data: Uint8ClampedArray
  width: number
  height: number
  settings: FrameSettings
  frameId: number
  timestampNs: number
}

type WorkerMessage =
  | { type: "ready" }
  | { type: "error"; message: string; generation?: number; frameId?: number }
  | (Record<string, unknown> & { type: "frame"; frameId: number; generation: number })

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
let worker: Worker | null = null
let workerReady = false
let workerBusy = false
let latestFrame: FrameRequest | null = null
let workerSourceUrl: string | null = null
let engineConfiguration = ""
let previousFrameId = 0
let processedFrameId = 0
let generation = 0
const canvas = document.createElement("canvas")

function post(value: Record<string, unknown>) {
  window.ReactNativeWebView?.postMessage(JSON.stringify(value))
}

function startWorker() {
  if (worker) return worker
  const source = window.gazeCoreWorkerSource
  if (!source) throw new Error("The bundled eye-tracking worker is missing.")

  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }))
  workerSourceUrl = url
  const instance = new Worker(url)
  instance.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data
    if (message.type === "ready") {
      workerReady = true
      if (workerSourceUrl) {
        URL.revokeObjectURL(workerSourceUrl)
        workerSourceUrl = null
      }
      post({ type: "ready" })
      scheduleLatestFrame()
      return
    }
    if (message.type === "error") {
      workerBusy = false
      if (message.frameId !== undefined) post({ type: "frame-complete", frameId: message.frameId })
      if (message.generation === undefined || message.generation === generation) {
        post({ type: "error", message: message.message })
      }
      scheduleLatestFrame()
      return
    }
    workerBusy = false
    if (message.generation === generation) {
      processedFrameId = message.frameId
      post(message)
    } else {
      post({ type: "frame-complete", frameId: message.frameId })
    }
    scheduleLatestFrame()
  }
  instance.onerror = (event) => {
    workerBusy = false
    workerReady = false
    post({ type: "error", message: event.message || "The eye-tracking worker stopped unexpectedly." })
  }
  worker = instance
  return instance
}

function scheduleLatestFrame() {
  if (!workerReady || workerBusy || !latestFrame) return
  processLatestFrame()
}

function processLatestFrame() {
  const activeWorker = worker
  const request = latestFrame
  if (!activeWorker || !workerReady || workerBusy || !request) return
  latestFrame = null
  if (request.frameId <= processedFrameId) {
    post({ type: "frame-complete", frameId: request.frameId })
    scheduleLatestFrame()
    return
  }

  const activeSettings = {
    ...settings,
    roi: { ...settings.roi },
  }
  const activeTransform = { ...transform }
  const activeGeneration = generation
  workerBusy = true

  const image = new Image()
  image.onload = () => {
    if (activeGeneration !== generation) {
      workerBusy = false
      post({ type: "frame-complete", frameId: request.frameId })
      scheduleLatestFrame()
      return
    }
    try {
      const width = image.naturalWidth
      const height = image.naturalHeight
      const outputWidth = activeTransform.rotation % 180 === 0 ? width : height
      const outputHeight = activeTransform.rotation % 180 === 0 ? height : width
      if (canvas.width !== outputWidth || canvas.height !== outputHeight) {
        canvas.width = outputWidth
        canvas.height = outputHeight
      }
      const context = canvas.getContext("2d", { willReadFrequently: true })
      if (!context) throw new Error("Could not initialize the eye tracker image buffer.")
      const geometry = cameraFrameGeometry(width, height, activeTransform, {
        width: outputWidth,
        height: outputHeight,
      })
      context.setTransform(...geometry.matrix)
      context.drawImage(image, 0, 0, width, height)

      const roi = {
        x: Math.max(0, Math.min(outputWidth - 24, Math.round(activeSettings.roi.x))),
        y: Math.max(0, Math.min(outputHeight - 24, Math.round(activeSettings.roi.y))),
        width: 0,
        height: 0,
      }
      roi.width = Math.max(24, Math.min(outputWidth - roi.x, Math.round(activeSettings.roi.width)))
      roi.height = Math.max(24, Math.min(outputHeight - roi.y, Math.round(activeSettings.roi.height)))
      const frameSettings = { ...activeSettings, roi }
      const pixels = context.getImageData(0, 0, outputWidth, outputHeight).data
      const workerRequest: WorkerRequest = {
        type: "frame",
        generation: activeGeneration,
        data: pixels,
        width: outputWidth,
        height: outputHeight,
        settings: frameSettings,
        frameId: request.frameId,
        timestampNs: request.timestampNs,
      }
      activeWorker.postMessage(workerRequest, [pixels.buffer])
    } catch (error) {
      workerBusy = false
      post({ type: "frame-complete", frameId: request.frameId })
      post({
        type: "error",
        message: error instanceof Error ? error.message : "Eye tracking failed.",
      })
      scheduleLatestFrame()
    }
  }
  image.onerror = () => {
    workerBusy = false
    post({ type: "frame-complete", frameId: request.frameId })
    if (activeGeneration === generation) {
      post({ type: "error", message: "Could not decode an eye camera frame." })
    }
    scheduleLatestFrame()
  }
  image.src = `data:image/jpeg;base64,${request.jpegBase64}`
}

function resetTracking() {
  generation++
  if (latestFrame) post({ type: "frame-complete", frameId: latestFrame.frameId })
  latestFrame = null
  previousFrameId = processedFrameId = 0
  // Keep the in-flight slot occupied until the old decode/result finishes.
  // Its generation prevents it from entering the new model or publishing gaze.
  worker?.postMessage({ type: "reset" })
}

window.gazeCoreTracker = {
  message(request) {
    if (request.type === "reset") {
      resetTracking()
    } else if (request.type === "configure") {
      // Mobile exposes a cutoff only in Manual. Auto uses the shared neutral bias.
      const nextSettings = {
        ...request.settings,
        threshold: request.settings.thresholdMode === "auto" ? 0 : request.settings.threshold,
      }
      const nextConfiguration = JSON.stringify([
        nextSettings.format,
        nextSettings.roi,
        nextSettings.threshold,
        nextSettings.thresholdMode,
        nextSettings.fov,
        nextSettings.radiusMm,
        request.settings.lens,
        nextSettings.corners,
        request.transform,
      ])
      if (engineConfiguration && engineConfiguration !== nextConfiguration) {
        resetTracking()
      } else if (settings.locked !== request.settings.locked) {
        // Invalidate old decode/results without erasing the fitted eye model.
        // The queued latest frame will use the new lock state.
        generation++
      }
      engineConfiguration = nextConfiguration
      Object.assign(settings, nextSettings)
      transform = request.transform
    } else {
      if (request.frameId <= previousFrameId) return
      previousFrameId = request.frameId
      latestFrame = request
      scheduleLatestFrame()
    }
  },
}

try {
  startWorker()
} catch (error) {
  post({
    type: "error",
    message: error instanceof Error ? error.message : "Could not start the eye-tracking worker.",
  })
}
