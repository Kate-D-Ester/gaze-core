import { expect, test } from "bun:test"
import { binocularGazeCsv, binocularEyeCsv } from "../src/domain/binocular/export"

test("exports gaze coordinates with both eye and scene timestamps", () => {
  const csv = binocularGazeCsv([{ elapsedMs: 40, eyeTimestampNs: 100, sceneTimestampNs: 120, confidence: 0.9, eyes: { first: [0.1, 0.2], second: [0.3, 0.4], timestampsNs: [100, 105] }, gaze: [0.4, 0.5], scenePixels: [256, 240], valid: true, reason: "ok" }])
  expect(csv).toContain("eye1_timestamp_ns,eye2_timestamp_ns,scene_timestamp_ns")
  expect(csv).toContain("100,105,120")
  expect(csv).toContain("0.1,0.2,0.3,0.4,0.4,0.5")
})

test("exports the raw pupil for each eye and safely quotes CSV values", () => {
  const csv = binocularEyeCsv([{ role: "eye2", frameId: 5, timestampNs: 10, status: "tracking", pupil: { x: 4, y: 5, major: 2, minor: 1, angle: 0, confidence: 0.9 }, lossReason: '=unsafe,"value"' }])
  expect(csv).toContain("eye2,5,10,tracking,4,5,2,1,0,0.9")
  expect(csv).toContain("\"'=unsafe,\"\"value\"\"\"")
})

test("renders heatmaps in the same rotated and mirrored coordinates as the scene", async () => {
  const { binocularHeatmapSvg } = await import("../src/domain/binocular/export")
  const svg = binocularHeatmapSvg([{ elapsedMs: 0, valid: true, gaze: [0.25, 0.75] }, { elapsedMs: 100, valid: true, gaze: [0.25, 0.75] }], { width: 640, height: 480 }, { rotation: 90, mirrorX: true, mirrorY: false }, "abc")
  expect(svg).toContain('viewBox="0 0 480 640"')
  expect(svg).toContain('translate(240 320) scale(-1 1) rotate(90)')
  expect(svg).toContain('data-heatmap-cell="30,120"')
})
