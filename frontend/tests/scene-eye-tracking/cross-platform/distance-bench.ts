// Slow image-to-scene benchmark. Run from frontend with bun run test:distances.
import assert from "node:assert/strict"
import { loadOpenCv } from "../../../apps/web/src/features/eye-tracking/opencv"
import { measureDistances } from "./distance-measures"
import { scenarios, type Scenario } from "./fixtures"

const standard = scenarios[0]
const high = { ...standard, width: 640, sceneWidth: 1280 }
const binary = { binary: true }
const soft = { blur: 1.3 }
const cases: Scenario[] = [
  standard,
  { ...high, name: "640 px" },
  { ...high, name: "640 px soft", lighting: { left: soft, right: soft } },
  { ...standard, name: "scene left", sceneX: -33 },
  { ...standard, name: "scene right", sceneX: 33 },
  { ...standard, name: "bottom", mounts: ["bottom", "bottom"] },
  { ...standard, name: "nose", mounts: ["nose", "nose"] },
  {
    ...standard,
    name: "mixed",
    mounts: ["bottom", "outer"],
    eyeWidths: { left: 256 },
  },
  ...scenarios.filter((s) =>
    [
      "left blur",
      "right blur",
      "both eyes blurred",
      "dim noisy 5fps",
      "clear 5fps",
    ].includes(s.name)
  ),
  {
    ...standard,
    name: "1-bit 192 px",
    width: 192,
    sceneWidth: 320,
    lighting: { left: binary, right: binary },
  },
  { ...standard, name: "left only", mode: "left" },
  { ...standard, name: "right only", mode: "right" },
]
const { cv } = await loadOpenCv()
const selected = process.argv.slice(2)
const failures: string[] = []
let completed = 0
for (const setup of cases) {
  if (selected.length && !selected.includes(setup.name)) continue
  try {
    const results = await measureDistances(cv, setup)
    console.log(JSON.stringify({ name: setup.name, mode: setup.mode, results }))
    completed++
    for (const { z, total, angle, depth } of results) {
      const label = setup.name + " at " + z + " mm"
      assert.ok((angle.worst ?? Infinity) <= 0.5, label + " angular error")
      assert.ok((depth.worst ?? 0) <= 0.2, label + " depth error")
      if (z >= 250 && z <= 5000) {
        assert.ok(angle.shown >= total / 2, label + " low gaze coverage")
        if (setup.mode === "both" && z <= 1000) {
          assert.ok(depth.shown >= total / 2, label + " low depth coverage")
        }
      }
    }
  } catch (error) {
    failures.push(setup.name + " — " + String(error))
  }
}
assert.ok(completed || failures.length, "Select an existing distance case.")
assert.deepEqual(failures, [])
console.info("Passed", completed, "distance scenarios.")
