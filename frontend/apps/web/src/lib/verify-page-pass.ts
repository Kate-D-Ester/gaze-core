import { configuredBackend } from "./configured-backend"

export async function verifyPagePass(pass: string) {
  if (!/^[0-9a-f-]{36}$/.test(pass)) {
    return false
  }
  const base = configuredBackend()
  if (!base) {
    throw new Error("Invalid backend configuration")
  }
  const response = await fetch(base + "/api/page-access/check", {
    headers: { "x-gazecore-page": pass },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  })
  if (response.status === 401 || response.status === 403) {
    return false
  }
  if (!response.ok) {
    throw new Error("Session check unavailable")
  }
  return (await response.json())?.verified === true
}
