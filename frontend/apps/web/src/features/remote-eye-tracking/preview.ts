import { useEffect } from "react"
import type { PreviewAccount, PreviewRuntime } from "./preview.types"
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

async function trackingRequest(
  endpoint: string,
  route: "account" | "ticket",
  key?: string
) {
  const url = new URL("/api/tracking/" + route, endpoint)
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  ) {
    throw Error("Tracking requires HTTPS")
  }
  const response = await fetch(url, {
    method: route === "ticket" ? "POST" : "GET",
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
  return response
}
export async function trackingAccount(
  endpoint: string,
  key: string
): Promise<PreviewAccount> {
  const response = await trackingRequest(endpoint, "account", key)
  const { account } = await response.json()
  if (
    typeof account?.id !== "string" ||
    !account.id.trim() ||
    typeof account.label !== "string" ||
    !account.label.trim()
  ) {
    throw Error("Could not verify the signed-in account.")
  }
  return { id: account.id, label: account.label }
}
export async function trackingTicket(endpoint: string, key?: string) {
  const response = await trackingRequest(endpoint, "ticket", key)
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
    const valid =
      active &&
      sample &&
      performance.now() - sample.timestamp <= 350 &&
      x !== undefined &&
      y !== undefined
    runtime.publish({
      point: valid ? [x, y] : null,
      quality: valid ? sample.quality : 0,
      timestamp: sample?.timestamp ?? 0,
    })
  }, [active, sample, x, y])
}
