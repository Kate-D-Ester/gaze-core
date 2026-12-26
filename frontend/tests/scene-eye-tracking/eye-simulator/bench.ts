// Opt-in matrix. Keep diagnostic images out of the repository and test the
// detector on full camera pixels before downsampling any replay thumbnails.
import assert from "node:assert/strict"
import { join } from "node:path"
import { loadOpenCv } from "../../../apps/web/src/features/eye-tracking/opencv"
import { cases, type Case } from "./cases"
import { simulate, type Observation } from "./run"

const sharp = require(
  require.resolve("sharp", {
    paths: [
      require.resolve("../../../apps/web/node_modules/next/package.json"),
    ],
  })
)
async function thumbnail(eye: Observation["left"], width: number) {
  const bytes = await sharp(Buffer.from(eye.data), {
    raw: { width, height: (width * 3) / 4, channels: 4 },
  })
    .resize(208)
    .webp({ quality: 78 })
    .toBuffer()
  return {
    image: bytes.toString("base64"),
    ellipse: eye.ellipse,
    vector: eye.vector,
  }
}
async function pack(frame: Observation, width: number) {
  const { reference, gaze, event } = frame
  const left = await thumbnail(frame.left, width)
  const right = await thumbnail(frame.right, width)
  return { reference, gaze, event, left, right }
}

type Result = ReturnType<typeof simulate>
function check(setup: Case, result: Result) {
  // Each adverse input must reach its expected gate. A crash, an arbitrary
  // rejection, or silently accepting a missed calibration are all regressions.
  const expected = [
    [
      /^(160 px wide|Dim, 160 px|Severe defocus|Clipped 1-bit|Read noise only|Darkness)$/,
      /^Insufficient eye sweep/,
    ],
    [/^(Soft focus|256 px wide|2 FPS)$/, /^Insufficient synchronized/],
    [/^Partial lid$/, /^Unstable left eye correction/],
    [
      /^(Dim, soft, noisy|Noise repeat [1-4]|Slow \+ dim|Moderate blur|Glare|240 px wide)$/,
      /^Missed 0\.5°/,
    ],
  ].find(([name]) => name.test(setup.name))
  if (expected) {
    assert.match(result.reason ?? "", expected[1], setup.name)
    assert.equal(result.shown, undefined)
    return
  }
  assert.equal(
    result.reason,
    undefined,
    setup.name + " failed: " + result.reason
  )
  assert.equal(
    result.unsafe,
    0,
    setup.name + " projected a cursor on a lost eye"
  )
  assert.ok(
    result.recovered && result.recovered >= 3,
    setup.name + " did not recover"
  )
  assert.ok(result.shown && result.shown >= 24, setup.name + " low coverage")
  assert.ok(
    result.degrees != null &&
      result.degrees <= 0.5 &&
      result.max != null &&
      result.max <= 0.5,
    setup.name + " excessive error"
  )
}
const { cv } = await loadOpenCv()
const results = []
for (const setup of cases) {
  const frames: Observation[] = []
  const result = simulate(cv, setup, (frame) => frames.push(frame))
  console.log(JSON.stringify({ name: setup.name, ...result }))
  results.push({
    setup,
    result,
    frames: await Promise.all(frames.map((frame) => pack(frame, setup.width))),
  })
}
const template = await Bun.file(
  join(import.meta.dir, "replay.template.html")
).text()
const json = JSON.stringify(results, (_, v) =>
  typeof v === "number" ? Number(v.toFixed(5)) : v
).replaceAll("<", "\\u003c")
await Bun.write(
  "reports/eye-simulation.html",
  template.replace("EYE_REPLAY_SAMPLES", () => json)
)
console.log("Replay saved in reports/eye-simulation.html")
for (const { setup, result } of results) check(setup, result)
