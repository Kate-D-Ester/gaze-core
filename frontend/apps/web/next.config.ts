import type { NextConfig } from "next"
import path from "node:path"

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: { cpus: 1, webpackMemoryOptimizations: true },
  agentRules: false,
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    ...(process.env.GAZE_DEV_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  ],
  output: "standalone",
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  reactStrictMode: true,
  transpilePackages: ["@workspace/ui"],
  env: {
    // Migrate the existing local frontend setting without exposing server secrets.
    NEXT_PUBLIC_GAZECORE_BACKEND_URL:
      process.env.NEXT_PUBLIC_GAZECORE_BACKEND_URL ??
      process.env.VITE_GAZECORE_BACKEND_URL ??
      "http://localhost:4000",
  },
  async redirects() {
    return [
      {
        source: "/blog/:path*",
        destination: "https://gaze-core.vercel.app/blog/:path*",
        permanent: false,
      },
      {
        source: "/download",
        destination: "https://gaze-core.vercel.app/download",
        permanent: false,
      },
      {
        source: "/v2",
        destination: "/trial/screen-eye-tracking",
        permanent: true,
      },
      {
        source: "/trial",
        destination: "/trial/screen-eye-tracking",
        permanent: true,
      },
      {
        source: "/trials",
        destination: "/trial/screen-eye-tracking",
        permanent: true,
      },
      {
        source: "/trials/remote-eye-tracking",
        destination: "/trial/remote-eye-tracking",
        permanent: true,
      },
    ]
  },
  webpack(config, { isServer, webpack }) {
    if (!isServer) {
      // Webpack inlines the build machine's file URL for ONNX import.meta.url.
      // Keep the file URL semantics and the app's explicit WASM asset path.
      config.plugins.push({
        apply(
          compiler: import("next/dist/compiled/webpack/webpack").webpack.Compiler
        ) {
          compiler.hooks.compilation.tap("PrivateBuildPaths", (compilation) => {
            compilation.hooks.processAssets.tap(
              {
                name: "PrivateBuildPaths",
                stage:
                  webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE + 1,
              },
              (assets) => {
                for (const name of Object.keys(assets)) {
                  if (!name.endsWith(".js")) {
                    continue
                  }
                  const source = assets[name].source().toString()
                  if (!source.includes("file:///")) {
                    continue
                  }
                  const clean = source.replace(
                    /file:\/\/\/[^"'`\s]+\/onnxruntime-web\/dist\/ort\.wasm\.bundle\.min\.mjs/g,
                    "file:///onnxruntime-web/dist/ort.wasm.bundle.min.mjs"
                  )
                  if (clean !== source) {
                    compilation.updateAsset(
                      name,
                      new webpack.sources.RawSource(clean)
                    )
                  }
                }
              }
            )
          })
        },
      })
    }
    config.resolve.fallback = {
      ...config.resolve.fallback,
      fs: false,
      path: false,
      crypto: false,
    }
    return config
  },
}

export default nextConfig
