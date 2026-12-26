import { mkdir, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"

const appRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)))
const [pageResult, workerResult] = await Promise.all([
  Bun.build({
    entrypoints: [path.join(appRoot, "src/vision/tracker-page.ts")],
    target: "browser",
    format: "iife",
    minify: true,
    sourcemap: "none",
  }),
  Bun.build({
    entrypoints: [path.join(appRoot, "src/vision/tracker-worker.ts")],
    target: "browser",
    format: "iife",
    minify: true,
    sourcemap: "none",
  }),
])

if (!pageResult.success || !workerResult.success) {
  const logs = [...pageResult.logs, ...workerResult.logs]
  throw new AggregateError(logs, "Could not bundle the shared web eye tracker.")
}

const pageBundle = await pageResult.outputs[0]!.text()
const workerBundle = await workerResult.outputs[0]!.text()
const safeWorkerBundle = JSON.stringify(workerBundle).replace(/</g, "\\u003c")
const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta name="color-scheme" content="dark"></head>
<body style="margin:0;background:#080b0e"><script>window.gazeCoreWorkerSource=${safeWorkerBundle};</script><script>${pageBundle}</script></body></html>`
const assetDirectory = path.join(appRoot, "assets")
await mkdir(assetDirectory, { recursive: true })
await writeFile(path.join(assetDirectory, "eye-tracker.html"), html)
console.log(`Bundled shared web tracker worker (${(Buffer.byteLength(html) / 1_048_576).toFixed(1)} MiB).`)

const client = await Bun.build({
  entrypoints: [path.join(appRoot, "scripts/scene-client-entry.ts")],
  target: "browser",
  format: "cjs",
})
if (!client.success) throw new AggregateError(client.logs, "Could not bundle the scene client.")
await writeFile(path.join(appRoot, "src/domain/scene-client.js"), await client.outputs[0]!.text())
