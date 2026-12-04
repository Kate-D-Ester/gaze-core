import type { EyeObservation, SceneObservation, VideoArtifact } from "../../cameras/types"
import type { EyeRay, Point, SceneMeasurement } from "./web-scene-core"

type RecordingRuntime = {
  startRecording(id: string, metadata: string): Promise<{ sessionId: string; mimeType: string; startedAtNs?: number; startedAtWallMs?: number }>
  appendRecordingBatch(id: string, batch: string): Promise<void>
  stopRecording(reason?: string): Promise<VideoArtifact[]>
  loadRecordingSession(id: string): Promise<string | null>
}
type RecordingMetadata = { id: string; startedAt: number; [key: string]: unknown }
type DualEyeFeatures = { first: Point; second: Point; rays?: { first: EyeRay; second: EyeRay }; timestampsNs?: [number, number]; frameIds?: [number, number]; pupils?: [unknown, unknown] }

/** Persists bounded batches before finalizing the three native camera videos. */
export class BinocularRecorder {
  private metadata: RecordingMetadata | null = null
  private pending: Record<string, unknown>[] = []
  private gaps: Record<string, unknown>[] = []
  private eyes: Record<string, unknown>[] = []
  private hands: Record<string, unknown>[] = []
  private eyeCount = 0
  private handCount = 0
  private lastEyeTimestampNs: Partial<Record<"eye" | "eye2", number>> = {}
  private writeQueue: Promise<void> = Promise.resolve()
  private count = 0
  private seenEyeId: number | null = null
  private onError: (error: unknown) => void

  setErrorHandler(onError: (error: unknown) => void): void {
    this.onError = onError
  }

  constructor(private readonly runtime: RecordingRuntime, onError: (error: unknown) => void = () => undefined) { this.onError = onError }

  async start(metadata: RecordingMetadata): Promise<{ startedAtWallMs: number }> {
    if (this.metadata) throw new Error("A binocular recording is already active.")
    const result = await this.runtime.startRecording(metadata.id, JSON.stringify(metadata))
    const startedAtWallMs = result.startedAtWallMs ?? Date.now()
    this.metadata = { ...metadata, recordingStartedAtNs: result.startedAtNs ?? null, recordingStartedAtWallMs: startedAtWallMs }
    this.pending = []; this.gaps = []; this.eyes = []; this.hands = []; this.count = 0; this.eyeCount = 0; this.handCount = 0; this.lastEyeTimestampNs = typeof result.startedAtNs === "number" ? { eye: result.startedAtNs, eye2: result.startedAtNs } : {}; this.seenEyeId = null; this.writeQueue = Promise.resolve()
    return { startedAtWallMs }
  }

  attach(metadata: RecordingMetadata, existingRows: number): void {
    if (this.metadata) throw new Error("A binocular recording is already active.")
    this.metadata = metadata
    this.pending = []
    this.gaps = []
    this.eyes = []; this.hands = []
    this.lastEyeTimestampNs = typeof metadata.recordingStartedAtNs === "number" ? { eye: metadata.recordingStartedAtNs, eye2: metadata.recordingStartedAtNs } : {}
    if (Array.isArray(metadata.eyeObservations)) {
      for (const value of metadata.eyeObservations) {
        const item: unknown = value
        if (!item || typeof item !== "object" || !("role" in item) || !("timestampNs" in item)) continue
        if ((item.role === "eye" || item.role === "eye2") && typeof item.timestampNs === "number") this.lastEyeTimestampNs[item.role] = item.timestampNs
      }
    }
    this.eyeCount = Array.isArray(metadata.eyeObservations) ? metadata.eyeObservations.length : 0
    this.handCount = Array.isArray(metadata.handObservations) ? metadata.handObservations.length : 0
    this.count = Math.max(0, existingRows)
    this.seenEyeId = null
    this.writeQueue = Promise.resolve()
  }

  append(measurement: SceneMeasurement, eyes: DualEyeFeatures | null): void {
    if (!this.metadata || measurement.eyeId === null || measurement.eyeId === this.seenEyeId) return
    const startedNs = this.metadata.recordingStartedAtNs
    const sceneTime = measurement.sceneTimestamp ?? measurement.timestamp
    if (typeof startedNs === "number" && (measurement.timestamp * 1_000_000 < startedNs || sceneTime * 1_000_000 < startedNs)) return
    this.seenEyeId = measurement.eyeId
    if (this.count >= 18_000 || Date.now() - this.metadata.startedAt >= 600_000) {
      this.onError(new Error("The recording reached its time or sample limit.")); return
    }
    const elapsedMs = typeof startedNs === "number" ? Math.max(0, sceneTime - startedNs / 1_000_000) : Math.max(0, Date.now() - this.metadata.startedAt)
    this.pending.push({ timestamp: measurement.timestamp, elapsedMs, eyeFrameId: measurement.eyeId, sceneFrameId: measurement.sceneId,
      eyeTimestampNs: measurement.eyeTimestamp == null ? null : measurement.eyeTimestamp * 1_000_000,
      sceneTimestampNs: measurement.sceneTimestamp == null ? null : measurement.sceneTimestamp * 1_000_000,
      confidence: measurement.confidence, eyes, gaze: measurement.position, scenePixels: measurement.pixels,
      valid: measurement.valid, reason: measurement.reason, extrapolated: measurement.extrapolated,
      ...(measurement.geometry3D ? { geometry3D: measurement.geometry3D } : {}) })
    this.count++
    if (this.pending.length >= 24) void this.flush().catch(this.onError)
  }

  appendEye(role: "eye" | "eye2", eye: EyeObservation): void {
    if (!this.metadata) return
    const startedNs = this.metadata.recordingStartedAtNs
    if (typeof startedNs === "number" && eye.timestampNs < startedNs) return
    const previous = this.lastEyeTimestampNs[role]
    if (previous !== undefined && eye.timestampNs > previous && eye.timestampNs - previous > 500_000_000) {
      this.appendGap({ id: `eye-gap-${role}-${eye.frameId}`, mode: "eye-tracking", kind: "eye-observation-gap", eyeRole: role,
        startedAt: previous / 1_000_000, resumedAt: eye.timestampNs / 1_000_000, durationMs: (eye.timestampNs - previous) / 1_000_000 })
    }
    if (previous === undefined || eye.timestampNs > previous) this.lastEyeTimestampNs[role] = eye.timestampNs
    if (this.eyeCount >= 36_000) { this.onError(new Error("The recording reached its eye-observation limit.")); return }
    this.eyes.push({ role, frameId: eye.frameId, timestampNs: eye.timestampNs, width: eye.width, height: eye.height, status: eye.status, lossReason: eye.lossReason ?? null, pupil: eye.pupil, candidate: eye.candidate ?? null, gazeFeature: eye.gazeFeature, gazeRay: eye.gazeRay ?? null, roi: eye.roi ?? null })
    this.eyeCount++
    if (this.eyes.length + this.pending.length + this.hands.length >= 48) void this.flush().catch(this.onError)
  }

  closeEyeGaps(nowNs: number): void {
    if (!this.metadata || !Number.isFinite(nowNs)) return
    for (const role of ["eye", "eye2"] as const) {
      const previous = this.lastEyeTimestampNs[role]
      if (previous !== undefined && nowNs - previous > 500_000_000) {
        this.appendGap({ id: `eye-gap-${role}-end`, mode: "eye-tracking", kind: "eye-observation-gap", eyeRole: role,
          startedAt: previous / 1_000_000, resumedAt: null, durationMs: (nowNs - previous) / 1_000_000 })
        this.lastEyeTimestampNs[role] = nowNs
      }
    }
  }

  appendHands(scene: SceneObservation): void {
    if (!this.metadata) return
    const startedNs = this.metadata.recordingStartedAtNs
    if (typeof startedNs === "number" && scene.timestampNs < startedNs) return
    for (const hand of scene.hands) {
      if (this.handCount >= 18_000) { this.onError(new Error("The recording reached its hand-observation limit.")); return }
      this.hands.push({ frameId: scene.frameId, timestampNs: scene.timestampNs, ...hand })
      this.handCount++
    }
    if (this.eyes.length + this.pending.length + this.hands.length >= 48) void this.flush().catch(this.onError)
  }

  appendGap(gap: { id: string; mode: "eye-tracking"; startedAt: number; resumedAt: number | null; durationMs: number | null; kind?: string; eyeRole?: "eye" | "eye2" }): void {
    if (this.metadata) this.gaps.push(gap)
  }

  async flush(): Promise<void> {
    const metadata = this.metadata
    if (!metadata || (!this.pending.length && !this.gaps.length && !this.eyes.length && !this.hands.length)) { await this.writeQueue; return }
    const records = this.pending.splice(0)
    const captureGaps = this.gaps.splice(0)
    const eyeObservations = this.eyes.splice(0)
    const handObservations = this.hands.splice(0)
    this.writeQueue = this.writeQueue.then(() => this.runtime.appendRecordingBatch(metadata.id, JSON.stringify({ records, captureGaps, eyeObservations, handObservations })))
    await this.writeQueue
  }

  async stop(reason = "user"): Promise<{ id: string; videos: VideoArtifact[]; [key: string]: unknown }> {
    const metadata = this.metadata
    if (!metadata) throw new Error("No binocular recording is active.")
    let saveError: unknown
    try { await this.flush() } catch (error) { saveError = error }
    const videos = await this.runtime.stopRecording(saveError ? "storage-error" : reason)
    this.metadata = null
    if (saveError) throw saveError
    return this.finish(metadata, videos)
  }

  async snapshot(): Promise<Record<string, unknown>> {
    const metadata = this.metadata
    if (!metadata) throw new Error("No binocular recording is active.")
    await this.flush()
    const savedJson = await this.runtime.loadRecordingSession(metadata.id)
    return savedJson ? JSON.parse(savedJson) as Record<string, unknown> : metadata
  }

  async finishExternal(videos: VideoArtifact[]): Promise<{ id: string; videos: VideoArtifact[]; [key: string]: unknown }> {
    const metadata = this.metadata
    if (!metadata) throw new Error("No binocular recording is active.")
    await this.flush()
    this.metadata = null
    return this.finish(metadata, videos)
  }

  private async finish(metadata: RecordingMetadata, videos: VideoArtifact[]) {
    const savedJson = await this.runtime.loadRecordingSession(metadata.id)
    const saved: Record<string, unknown> = savedJson ? JSON.parse(savedJson) : metadata
    return { ...saved, id: metadata.id, stoppedAt: saved.stoppedAt ?? Date.now(), videos }
  }
}
