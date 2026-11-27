/** Local-only benchmark: bun run scripts/benchmark-eye-tracker.ts /path/to/manifest.json */
import { basename } from "node:path"
import { TrackingEngine } from "../../frontend/apps/web/src/features/eye-tracking/engine"
import { loadOpenCv } from "../../frontend/apps/web/src/features/eye-tracking/opencv"
import { gradePupilSample, summarizePupilSamples, type PupilGrade, type PupilLabel } from "../src/vision/tracker-benchmark"

type TimedLabel = PupilLabel & { timeMs: number }
type Video = { path: string; labels: TimedLabel[]; roi?: { x: number; y: number; width: number; height: number } }
type Manifest = { width: number; height: number; fps: number; videos: Video[] }

function validateManifest(value: unknown): Manifest {
  const input = value as Partial<Manifest> | null
  if (!input || !Number.isInteger(input.width) || !Number.isInteger(input.height) || input.width! < 24 || input.height! < 24 ||
      !Number.isFinite(input.fps) || input.fps! <= 0 || input.fps! > 120 || !Array.isArray(input.videos) || !input.videos.length) {
    throw new Error("Manifest needs positive width, height, fps and at least one video.")
  }
  for (const video of input.videos) {
    if (typeof video.path !== "string" || !video.path || !Array.isArray(video.labels)) throw new Error("Each video needs a path and labels array.")
    for (const label of video.labels) {
      if (!Number.isFinite(label.timeMs) || label.timeMs < 0 || typeof label.visible !== "boolean" ||
          (label.visible && (![label.x, label.y, label.tolerancePx].every(Number.isFinite) || label.tolerancePx <= 0))) {
        throw new Error("Each label needs a nonnegative timeMs and visible flag; visible pupils also need x, y and tolerancePx.")
      }
    }
  }
  return input as Manifest
}

function percentile(sorted: number[], fraction: number): number | null {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))]! : null
}

async function main() {
  const path = process.argv[2]
  if (!path) throw new Error("Usage: bun run scripts/benchmark-eye-tracker.ts /path/to/manifest.json")
  const manifest = validateManifest(await Bun.file(path).json())
  const cv = (await loadOpenCv()).cv
  const reports = []
  const allGrades: PupilGrade[] = []
  for (const video of manifest.videos) {
    const { width, height, fps } = manifest
    const roi = video.roi ?? { x: 0, y: 0, width, height }
    const settings = { format: "spatial" as const, roi, threshold: 0, thresholdMode: "auto" as const, fov: 45, radiusMm: 12, corners: null, locked: false }
    const labels = new Map<number, TimedLabel[]>()
    for (const label of video.labels) {
      const index = Math.round(label.timeMs * fps / 1000)
      labels.set(index, [...(labels.get(index) ?? []), label])
    }
    const process = Bun.spawn(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", video.path, "-an", "-vf", `fps=${fps},scale=${width}:${height},format=rgba`, "-f", "rawvideo", "pipe:1"], { stdout: "pipe", stderr: "inherit" })
    const reader = process.stdout.getReader()
    const engine = new TrackingEngine(cv)
    const frame = new Uint8ClampedArray(width * height * 4)
    const timings: number[] = []
    const grades: PupilGrade[] = []
    const samples: Array<{ timeMs: number; grade: PupilGrade }> = []
    let filled = 0
    let index = 0
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        let offset = 0
        while (offset < chunk.value.length) {
          const count = Math.min(frame.length - filled, chunk.value.length - offset)
          frame.set(chunk.value.subarray(offset, offset + count), filled)
          filled += count
          offset += count
          if (filled !== frame.length) continue
          const result = engine.process(frame, width, height, settings, index + 1, index * 1000 / fps, false)
          timings.push(result.processingMs)
          const ellipse = result.detection.ellipse
          const pupil = ellipse ? { x: ellipse.center[0] + roi.x, y: ellipse.center[1] + roi.y } : null
          for (const label of labels.get(index) ?? []) {
            const grade = gradePupilSample(label, pupil)
            samples.push({ timeMs: label.timeMs, grade })
            grades.push(grade)
            allGrades.push(grade)
          }
          index++
          filled = 0
        }
      }
    } catch (error) {
      process.kill()
      throw error
    } finally {
      reader.releaseLock()
    }
    if (await process.exited !== 0 || filled !== 0) throw new Error(`Could not decode complete frames from ${basename(video.path)}.`)
    timings.sort((a, b) => a - b)
    reports.push({ video: basename(video.path), frames: index, processingMs: { median: percentile(timings, 0.5), p95: percentile(timings, 0.95) },
      ...summarizePupilSamples(grades), unmatchedLabels: video.labels.length - samples.length, samples })
  }
  console.log(JSON.stringify({ fps: manifest.fps, width: manifest.width, height: manifest.height, ...summarizePupilSamples(allGrades), videos: reports }, null, 2))
}

await main()
