import { configuredBackend } from "../../lib/configured-backend"
export const dynamic = "force-dynamic"

// The old Vite HTML was cached without an expiry. Its external config script
// still loads on every navigation, even when the HTML never hits this server.
const upgradeLegacyPage = `
if (location.pathname === "/") {
  location.replace("/dashboard?__gc_upgrade=1");
} else if (document.getElementById("root") && document.querySelector('script[type="module"][src="/runtime-config.js"]')) {
  document.getElementById("root").hidden = true;
  const target = new URL(location.href);
  if (!target.searchParams.has("__gc_upgrade")) {
    target.searchParams.set("__gc_upgrade", "1");
    location.replace(target.href);
  }
}
`

export function GET() {
  const backendBaseUrl = configuredBackend()
  if (!backendBaseUrl) {
    return new Response("Invalid public backend URL configuration", {
      status: 500,
    })
  }
  const configuration = { backendBaseUrl }
  const script = `window.__GAZECORE_CONFIG__ = ${JSON.stringify(configuration)};\n${upgradeLegacyPage}`
  return new Response(script, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
