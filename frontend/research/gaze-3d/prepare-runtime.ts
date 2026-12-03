import { cp, mkdir } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const researchRoot = import.meta.dirname
export async function prepareNativeGazeRuntime(
  destination: string
): Promise<void> {
  const modulePath = fileURLToPath(import.meta.resolve("onnxruntime-web/wasm"))
  const distribution = path.dirname(modulePath)
  await mkdir(destination, { recursive: true })
  await Promise.all([
    ...["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"].map(
      (file) => cp(path.join(distribution, file), path.join(destination, file))
    ),
    cp(
      path.join(researchRoot, "models/RUNTIME-LICENSE"),
      path.join(destination, "LICENSE")
    ),
  ])
}

if (import.meta.main) {
  await prepareNativeGazeRuntime(path.join(researchRoot, "models/runtime"))
  console.log("Prepared the pinned gaze-direction WASM runtime.")
}
