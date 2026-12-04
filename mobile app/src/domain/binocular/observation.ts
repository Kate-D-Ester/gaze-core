import type { EyeObservation } from "../../cameras/types"
import { BinocularFrameSynchronizer, type BinocularReading, type TrackingFrame } from "./web-scene-core"

type EyeRole = "eye" | "eye2"

/** Adapts the native tracker output to the web app's synchronized eye-pair rules. */
export class BinocularObservationPairer {
  private synchronizer = new BinocularFrameSynchronizer()
  private frames: Record<EyeRole, TrackingFrame | null> = { eye: null, eye2: null }

  update(role: EyeRole, eye: EyeObservation, locked: boolean, nowMs: number): BinocularReading | null {
    this.frames[role] = locked && eye.gazeRay ? {
      id: eye.frameId,
      timestamp: eye.timestampNs / 1_000_000,
      gaze: eye.gazeRay,
      detection: { ellipse: eye.pupil ? { confidence: eye.pupil.confidence } : null, tracking: eye.status },
    } : null
    return this.read(nowMs)
  }

  read(nowMs: number): BinocularReading | null {
    return this.synchronizer.read(this.frames.eye, this.frames.eye2, nowMs)
  }

  reset(): void {
    this.frames = { eye: null, eye2: null }
    this.synchronizer = new BinocularFrameSynchronizer()
  }
}
