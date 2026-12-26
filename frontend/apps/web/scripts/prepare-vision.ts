import { prepareRigAssembly } from "./rig-assembly/build"
import { cp, mkdir } from "node:fs/promises"
import { prepareCalibrationCards } from "./prepare-calibration-cards"
import path from "node:path"
import { prepareNativeGazeRuntime } from "../../../research/gaze-3d/prepare-runtime"
const root = path.resolve(import.meta.dir, "..")
await prepareCalibrationCards(path.join(root, "public/calibration"))
await prepareRigAssembly(path.join(root, "public/calibration"))
const destination = path.join(root, "public/vision-runtime")
const packageRoot = path.dirname(
  require.resolve("@mediapipe/tasks-vision/package.json")
)
await mkdir(destination, { recursive: true })
await cp(path.join(packageRoot, "wasm"), path.join(destination, "wasm"), {
  recursive: true,
})
await cp(
  path.join(root, "public/models/LICENSE"),
  path.join(destination, "LICENSE")
)
const result = await Bun.build({
  entrypoints: [
    path.join(root, "src/features/scene-eye-tracking/hand.worker.ts"),
  ],
  target: "browser",
  format: "iife",
  minify: true,
  outdir: destination,
  naming: "scene-hand.worker.js",
})
if (!result.success) {
  throw new Error(result.logs.map(String).join("\n"))
}
const directionDestination = path.join(destination, "gaze-direction")
const directionSource = path.resolve(root, "../../research/gaze-3d/models")
await prepareNativeGazeRuntime(path.join(directionDestination, "runtime"))
await Promise.all(
  ["model.onnx", "LICENSE", "NOTICE.md"].map((asset) =>
    cp(
      path.join(directionSource, asset),
      path.join(directionDestination, asset)
    )
  )
)
console.log("Prepared pinned MediaPipe and webcam gaze-direction assets.")
