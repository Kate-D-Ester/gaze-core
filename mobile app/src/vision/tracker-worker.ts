/// <reference lib="webworker" />
import { TrackingEngine } from "../../../frontend/apps/web/src/features/eye-tracking/engine"
import { loadOpenCv } from "../../../frontend/apps/web/src/features/eye-tracking/opencv"
import { createEyeRayReader } from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-wearer"
import type { RigLens } from "../../../frontend/apps/web/src/features/scene-eye-tracking/rig-vision.types"
import { getTrackerModelLockStatus } from "../../../frontend/apps/web/src/features/eye-tracking/eye-model"
import type { Ellipse, FrameSettings } from "../../../frontend/apps/web/src/features/eye-tracking/eye-tracking.types"
import type { EyeObservation, EyePupil } from "../cameras/types"

type FrameRequest = {
  type: "frame"
  generation: number
  data: Uint8ClampedArray
  width: number
  height: number
  settings: FrameSettings & { lens?: RigLens }
  frameId: number
  timestampNs: number
}

type WorkerRequest = FrameRequest | { type: "reset" }
type FrameObservation = EyeObservation & { type: "frame"; generation: number; confidence: number }

const worker = self as DedicatedWorkerGlobalScope
let engine: TrackingEngine | null = null
let readRay = createEyeRayReader()

function cameraPupil(ellipse: Ellipse, roi: FrameSettings["roi"]): EyePupil {
  return {
    x: ellipse.center[0] + roi.x,
    y: ellipse.center[1] + roi.y,
    major: ellipse.major,
    minor: ellipse.minor,
    angle: ellipse.angle,
    confidence: ellipse.confidence,
  }
}

function observationFor(request: FrameRequest): FrameObservation | undefined {
  const activeEngine = engine
  if (!activeEngine) return

  const frame = activeEngine.process(
    request.data,
    request.width,
    request.height,
    request.settings.lens ? { ...request.settings, sceneRig: true } : request.settings,
    request.frameId,
    request.timestampNs / 1_000_000,
    false
  )
  const lockStatus = getTrackerModelLockStatus(
    request.settings,
    { width: request.width, height: request.height },
    frame.model
  )
  const ellipse = frame.detection.ellipse
  const candidate = frame.detection.candidate
  const { lens, radiusMm, locked } = request.settings
  const gazeRay = lens && locked ? readRay(frame, radiusMm, lens, false) : null
  const { roi, previewEllipse } = frame

  return {
    type: "frame",
    generation: request.generation,
    frameId: request.frameId,
    timestampNs: request.timestampNs,
    width: request.width,
    height: request.height,
    status: frame.detection.tracking ?? "lost",
    lossReason: frame.detection.reason,
    confidence: ellipse?.confidence ?? candidate?.confidence ?? 0,
    processingMs: frame.processingMs,
    pupil: ellipse ? cameraPupil(ellipse, roi) : null,
    ...(previewEllipse && { previewPupil: cameraPupil(previewEllipse, roi) }),
    candidate: candidate ? cameraPupil(candidate, roi) : null,
    gazeFeature: null,
    gazeRay,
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
  }
}

void loadOpenCv()
  .then(({ cv }) => {
    engine = new TrackingEngine(cv)
    worker.postMessage({ type: "ready" })
  })
  .catch((error) => {
    worker.postMessage({
      type: "error",
      message: error instanceof Error ? error.message : "Could not load vision engine.",
    })
  })

worker.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  if (!engine) return

  if (request.type === "reset") {
    engine.reset()
    readRay = createEyeRayReader()
    return
  }

  try {
    const observation = observationFor(request)
    if (observation) worker.postMessage(observation)
  } catch (error) {
    worker.postMessage({
      type: "error",
      generation: request.generation,
      frameId: request.frameId,
      message: error instanceof Error ? error.message : "Eye tracking failed.",
    })
  }
}
