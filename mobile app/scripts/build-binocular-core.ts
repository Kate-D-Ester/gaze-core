import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import path from "node:path"

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)))
const result = await Bun.build({ entrypoints: [path.join(root, "scripts/binocular-web-entry.ts")], target: "browser", format: "cjs", sourcemap: "none" })
if (!result.success) throw new AggregateError(result.logs, "Could not bundle the web binocular scene engine.")
const source = await result.outputs[0]!.text()
const original = "structuredClone(profile.calibration)"
if (!source.includes(original)) throw new Error("The web calibration clone changed; review mobile compatibility before rebuilding.")
// Calibration profiles contain JSON data only. Hermes does not always expose structuredClone.
const compatible = source.replace(original, "JSON.parse(JSON.stringify(profile.calibration))")
await writeFile(path.join(root, "src/domain/binocular/web-scene-core.js"), compatible)
console.log("Bundled the web binocular scene engine for mobile.")
