import type { NextConfig } from "next"
import path from "node:path"

const appOrigin = "https://gaze-core.nodehq.in"

const config: NextConfig = {
  poweredByHeader: false,
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  transpilePackages: ["@workspace/ui"],
  async redirects() {
    return ["trial", "dashboard", "download", "auth", "verify-email"].map(
      (route) => ({
        source: `/${route}/:path*`,
        destination: `${appOrigin}/${route}/:path*`,
        permanent: false,
      })
    )
  },
}

export default config
