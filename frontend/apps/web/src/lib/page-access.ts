import { getBackendBaseUrl } from "./backend-base-url"

export const pageCookie = "gazecore.page"

// Only needed when the API session cookie is scoped to a separate host.
export async function preparePageAccess(signal: AbortSignal) {
  const base = getBackendBaseUrl()
  if (new URL(base).hostname === location.hostname) {
    return
  }
  const response = await fetch(base + "/api/page-access/issue", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    signal,
  })
  if (!response.ok) {
    throw new Error("Unable to verify this session")
  }
  const { pass } = await response.json()
  const saved = await fetch("/api/page-access", {
    method: "POST",
    headers: { "x-gazecore-page": pass },
    signal,
  })
  if (!saved.ok) {
    throw new Error("Unable to confirm page access")
  }
}
