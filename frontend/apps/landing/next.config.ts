import type { NextConfig } from "next"

function appOrigin() {
  const url = new URL(
    process.env.GAZECORE_APP_URL?.trim() || "https://gaze-core.nodehq.in"
  )
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    [
      "gaze-core.vercel.app",
      process.env.VERCEL_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ].includes(url.host)
  ) {
    throw new Error(
      "GAZECORE_APP_URL must be the tracker origin, such as https://app.example.com"
    )
  }
  return url.origin
}

const config: NextConfig = {
  poweredByHeader: false,
  async redirects() {
    const origin = appOrigin()
    return ["trial", "dashboard", "auth", "verify-email"].flatMap((route) =>
      ["/" + route, "/" + route + "/:path+"].map((source) => ({
        source,
        destination: origin + source,
        permanent: false,
      }))
    )
  },
}

export default config
