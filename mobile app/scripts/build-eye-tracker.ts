import { mkdir, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"

const appRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)))
const entrypoint = path.join(appRoot, "src/vision/tracker-page.ts")
const result = await Bun.build({
  entrypoints: [entrypoint],
  target: "browser",
  format: "iife",
  minify: true,
  sourcemap: "none",
})

if (!result.success) {
  throw new AggregateError(result.logs, "Could not bundle the shared web eye tracker.")
}

const bundle = await result.outputs[0]!.text()
const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta name="color-scheme" content="dark"></head>
<body style="margin:0;background:#080b0e"><script>${bundle}</script></body></html>`
const assetDirectory = path.join(appRoot, "assets")
await mkdir(assetDirectory, { recursive: true })
await writeFile(path.join(assetDirectory, "eye-tracker.html"), html)
console.log(`Bundled shared web tracker (${(Buffer.byteLength(html) / 1_048_576).toFixed(1)} MiB).`)
