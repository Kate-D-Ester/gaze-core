import type { NextConfig } from "next"

const config: NextConfig = {
  poweredByHeader: false,
  async redirects() {
    return ["trial", "dashboard", "auth", "verify-email"].map((route) => ({
      source: `/${route}/:path*`,
      destination: `https://gaze-core.nodehq.in/${route}/:path*`,
      permanent: false,
    }))
  },
}

export default config
