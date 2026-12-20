import { useEffect } from "react"
import type { PreviewRuntime } from "./preview.types"
import type {
  RemoteObservation,
  CalibrationSample,
} from "./remote-eye-tracking.types"
let runtime: PreviewRuntime | undefined
export function configurePreview(value: PreviewRuntime | undefined) {
  runtime = value
}
export function preview() {
  return runtime
}

// Deliberately exclude pixels, face boxes, embeddings, recordings and diagnostic text.
export function measurement(input: RemoteObservation) {
  const {
    timestamp,
    width,
    height,
    quality,
    feature,
    featureVersion,
    basePoint,
    baseModelVersion,
    pose,
    singleRgbEye,
    webcamDirection,
    lidAdjustment,
    vectors,
  } = input
  return {
    timestamp,
    width,
    height,
    quality,
    feature,
    featureVersion,
    basePoint,
    baseModelVersion,
    pose,
    singleRgbEye,
    webcamDirection,
    lidAdjustment,
    vectors,
    unavailable: Boolean(input.reason),
  }
}
export function training(samples: CalibrationSample[]) {
  return samples.map(({ target, targetId, observation }) => ({
    target,
    targetId,
    observation: measurement(observation),
  }))
}
export class AuthorizationError extends Error {}

export async function trackingTicket(endpoint: string, key?: string) {
  const url = new URL("/api/tracking/ticket", endpoint)
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  ) {
    throw Error("Tracking requires HTTPS")
  }
  const response = await fetch(url, {
    method: "POST",
    credentials: key ? "omit" : "include",
    headers: key ? { Authorization: "Bearer " + key } : {},
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 401 || response.status === 403) {
    throw new AuthorizationError("Sign in again")
  }
  if (!response.ok) {
    throw Error("Unable to authorize tracking")
  }
  const { ticket } = await response.json()
  if (typeof ticket !== "string" || !ticket.trim()) {
    throw Error("Missing tracking ticket")
  }
  return ticket
}

export function usePreviewOutput(
  active: boolean,
  busy: boolean,
  sample: RemoteObservation | null,
  point: import("./remote-eye-tracking.types").Point | null
) {
  const x = point?.[0]
  const y = point?.[1]
  useEffect(() => {
    runtime?.busy?.(busy)
  }, [busy])
  useEffect(() => {
    if (!runtime?.publish) {
      return
    }
    const valid = active && sample && x !== undefined && y !== undefined
    runtime.publish({
      point: valid ? [x, y] : null,
      quality: valid ? sample.quality : 0,
      timestamp: sample?.timestamp ?? 0,
    })
  }, [active, sample, x, y])
}
