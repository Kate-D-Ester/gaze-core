import { configuredBackend } from "../../lib/configured-backend"
export const dynamic = "force-dynamic"

/** Only this public service URL may cross the server-to-browser boundary. */
export function GET() {
  const backendBaseUrl = configuredBackend()
  if (!backendBaseUrl) {
    return new Response("Invalid public backend URL configuration", {
      status: 500,
    })
  }
  const configuration = { backendBaseUrl }
  const script = `window.__GAZECORE_CONFIG__ = ${JSON.stringify(configuration)};`
  return new Response(script, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
