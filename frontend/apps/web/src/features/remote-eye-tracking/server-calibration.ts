import type { HeadCheckAxis } from "./head-motion-calibration.types"
import type { MovementResult } from "./server-calibration.types"
import type {
  RemoteCalibration,
  RemoteObservation,
  Point,
} from "./remote-eye-tracking.types"
import { preview, training, AuthorizationError } from "./preview"
import type { AdaptiveCalibrationState } from "./adaptive-calibration.types"
import type { CalibrationSample } from "./remote-eye-tracking.types"
import type { CalibrationRequest } from "./adaptive-calibration-overlay.types"

function payload({ state, samples, attempts, viewport }: CalibrationRequest) {
  // A full IR head sweep can span thousands of frames. The fitter uses
  // only the retained interval boundaries and the original attempts.
  const sweep = state.phase === "head" && state.mode === "ir"
  const edges = new Map<number, CalibrationSample>()
  if (sweep) {
    for (const sample of samples) {
      const id = sample.targetId * 2
      if (!edges.has(id)) {
        edges.set(id, sample)
      }
      edges.set(id + 1, sample)
    }
  }
  return {
    type: "calibrate",
    mode: state.mode,
    phase: state.phase,
    headMovement: state.headMovement,
    quickWebcam: !!state.quickWebcam,
    refineAfterHead: !!state.refineAfterHead,
    training: training(state.training),
    candidate: state.candidate,
    refinementSamples:
      state.refinementSamples && training(state.refinementSamples),
    samples: training(sweep ? [...edges.values()] : samples),
    attemptCount: sweep ? attempts.length : 0,
    viewport: { width: viewport.width, height: viewport.height },
  }
}

// Match response IDs to the original observations so recordings retain local diagnostics.
function restoreSamples(
  request: CalibrationRequest,
  next: AdaptiveCalibrationState
) {
  const { state, samples, attempts } = request
  const frames = new Map(
    [
      ...state.training,
      ...(state.refinementSamples ?? []),
      ...attempts,
      ...samples,
    ].map((s) => [s.observation.timestamp, s])
  )
  function restore(ids: unknown): CalibrationSample[] {
    if (!Array.isArray(ids)) {
      throw Error("Invalid capture")
    }
    return ids.map(([time, targetId]) => {
      const item = frames.get(time)
      if (!item) {
        throw Error("Unknown frame")
      }
      return item.targetId === targetId ? item : { ...item, targetId }
    })
  }
  next.training = restore(next.training)
  if (next.refinementSamples) {
    next.refinementSamples = restore(next.refinementSamples)
  }
  if (next.refinementHeadCapture) {
    next.refinementHeadCapture.samples = restore(
      next.refinementHeadCapture.samples
    )
  }
  if (next.result) {
    next.result.samples = restore(next.result.samples)
    next.result.headSamples =
      state.refinementHeadCapture?.samples ?? restore(next.result.headSamples)
    if (state.refinementHeadCapture) {
      next.result.sphereDiagnostic =
        state.refinementHeadCapture.sphereDiagnostic
    }
    if (next.result.refinement) {
      next.result.refinement.samples = restore(next.result.refinement.samples)
    }
  }
  return next
}

async function requestCalibration<T>(
  message: unknown,
  signal: AbortSignal,
  parse: (response: Record<string, unknown>) => T,
  sweep: CalibrationSample[] = []
): Promise<T> {
  const runtime = preview()
  if (!runtime?.ticket || !runtime.endpoint) {
    throw Error("Sign in to calibrate")
  }
  const ticket = await runtime.ticket().catch((error) => {
    if (error instanceof AuthorizationError) {
      runtime.unauthorized?.()
    }
    throw error
  })
  signal.throwIfAborted()
  const url = new URL("/api/tracking/stream", runtime.endpoint)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return new Promise((resolve, reject) => {
    let sent = 0
    const ws = new WebSocket(url)
    const timeout = setTimeout(fail, 30000)
    function close() {
      clearTimeout(timeout)
      signal.removeEventListener("abort", fail)
      ws.onclose = ws.onerror = ws.onmessage = ws.onopen = null
      ws.close()
    }
    function fail() {
      close()
      reject(Error("Calibration service unavailable"))
    }
    signal.addEventListener("abort", fail, { once: true })
    ws.onerror = ws.onclose = fail
    ws.onopen = () => ws.send(JSON.stringify({ ticket }))
    ws.onmessage = ({ data }) => {
      try {
        const response = JSON.parse(data)
        if (response.type === "authorized" || response.type === "received") {
          if (sent < sweep.length) {
            const batch = sweep.slice(sent, sent + 200)
            sent += batch.length
            ws.send(
              JSON.stringify({ type: "sweep", attempts: training(batch) })
            )
            return
          }
          ws.send(JSON.stringify(message))
          return
        }
        resolve(parse(response))
        close()
      } catch {
        fail()
      }
    }
  })
}
export const serverCalibration = {
  fit(request: CalibrationRequest, signal: AbortSignal) {
    return requestCalibration(
      payload(request),
      signal,
      (response) => {
        const next = response.state as AdaptiveCalibrationState
        if (
          response.type !== "calibrated" ||
          next?.mode !== request.state.mode
        ) {
          throw Error()
        }
        return restoreSamples(request, next)
      },
      request.state.phase === "head" && request.state.mode === "ir"
        ? request.attempts
        : []
    )
  },
  movement<T extends HeadCheckAxis | RemoteCalibration["poseBounds"]>(
    task: T,
    samples: CalibrationSample[],
    viewport: CalibrationRequest["viewport"],
    project: (o: RemoteObservation) => Point | null,
    signal: AbortSignal
  ) {
    const readings = samples.map(({ target, targetId, observation: o }) => ({
      target,
      targetId,
      timestamp: o.timestamp,
      pose: o.pose,
      singleRgbEye: o.singleRgbEye,
      projected: o.reason || o.source === "video" ? null : project(o),
    }))
    return requestCalibration(
      {
        type: "movement",
        task,
        readings,
        viewport: { width: viewport.width, height: viewport.height },
      },
      signal,
      (response) => {
        if (response.type !== "movement" || response.result === undefined) {
          throw Error()
        }
        return response.result as MovementResult<T>
      }
    )
  },
}
