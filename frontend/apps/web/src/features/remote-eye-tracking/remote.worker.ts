import type {
  RemoteProcessor,
  RemoteRequest,
  RemoteResponse,
} from "./remote-eye-tracking.types"
import type {
  HeadFitRequest,
  HeadFitResponse,
} from "./adaptive-calibration-overlay.types"
let processor: RemoteProcessor | null = null
let processing = false
const respond = (response: RemoteResponse | HeadFitResponse) =>
  self.postMessage(response)
self.onmessage = async (
  event: MessageEvent<RemoteRequest | HeadFitRequest>
) => {
  const request = event.data
  if (request.type === "fit-head") {
    try {
      const { finishAdaptiveCapture } = await import("./adaptive-calibration")
      const { state, samples, viewport, attempts } = request
      const { result } = finishAdaptiveCapture(
        state,
        samples,
        viewport,
        attempts
      )
      if (!result) {
        respond({ type: "head-fit-error" })
        return
      }
      respond({
        type: "head-fit-result",
        result: {
          model: result.headCorrectionUpdated ? result.model : null,
          headCorrectionUpdated: result.headCorrectionUpdated,
          headMovementLearned: result.headMovementLearned,
          viewport: result.viewport,
          accuracyVerified: result.accuracyVerified,
          validation: result.validation,
          sphereDiagnostic: result.sphereDiagnostic,
        },
      })
    } catch {
      respond({ type: "head-fit-error" })
    }
    return
  }
  if (request.type === "init") {
    try {
      processor?.dispose()
      processor =
        request.mode === "ir"
          ? await (await import("./ir-processor")).createIrProcessor()
          : await (
              await import("./rgb-processor")
            ).createRgbProcessor(request.mode, request.preferCpu)
      respond({
        type: "ready",
        method:
          request.mode === "ir"
            ? "IR pupils + face pose / close-up reflection"
            : "Appearance gaze + face pose",
      })
    } catch (error) {
      respond({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Tracking model could not load.",
        fatal: true,
      })
    }
    return
  }
  if (!processor || processing) {
    request.frame.close()
    return
  }
  processing = true
  try {
    respond({
      type: "result",
      observation: {
        ...(await processor.process(
          request.frame,
          request.mediaTimestamp ?? request.timestamp,
          request.settings
        )),
        timestamp: request.timestamp,
      },
    })
  } catch (error) {
    respond({
      type: "error",
      message:
        error instanceof Error ? error.message : "Frame processing failed.",
      fatal: true,
    })
  } finally {
    request.frame.close()
    processing = false
  }
}
