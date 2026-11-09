import type { EyeObservation, SceneObservation } from "../../cameras/types"
import { transformCameraPoint, type CameraTransform } from "../../vision/camera-transform"
import { BinocularObservationPairer } from "./observation"
import { SceneSession, type BinocularReading, type SceneFrame } from "./web-scene-core"

/** Feeds native camera observations to the unchanged web binocular scene session. */
export class MobileBinocularSession {
  readonly engine = new SceneSession("hand")
  private readonly pairer = new BinocularObservationPairer()
  private sequence = 0
  private previousPair: number | null = null
  private readonly evidence = new Map<number, BinocularReading>()
  private readonly eyeEvidence = new Map<number, [EyeObservation, EyeObservation]>()
  private latestEyes: Partial<Record<"eye" | "eye2", EyeObservation>> = {}
  private lastScene: SceneFrame | null = null

  constructor() { this.engine.setBinocular(true) }

  addEye(role: "eye" | "eye2", observation: EyeObservation, locked: boolean, nowMs: number): BinocularReading | null {
    if (locked) this.latestEyes[role] = observation
    else delete this.latestEyes[role]
    const pair = this.pairer.update(role, observation, locked, nowMs)
    const valid = !!pair && pair.confidence >= 0.7 && !!pair.rays
    const id = valid ? pair.id : null
    if (id !== this.previousPair || (!valid && this.sequence === 0)) {
      this.previousPair = id
      const sequence = ++this.sequence
      if (valid) {
        this.evidence.set(sequence, pair)
        if (this.latestEyes.eye && this.latestEyes.eye2) this.eyeEvidence.set(sequence, [this.latestEyes.eye, this.latestEyes.eye2])
        while (this.evidence.size > 180) {
          const oldest = this.evidence.keys().next().value!
          this.evidence.delete(oldest); this.eyeEvidence.delete(oldest)
        }
      }
      this.engine.addEye({ id: sequence, timestamp: valid ? pair.timestamp : nowMs,
        feature: valid ? pair.feature : null, ...(valid ? { secondEye: pair.secondEye, rays: pair.rays } : {}),
        confidence: valid ? pair.confidence : 0, valid,
        ...(!valid ? { reason: "Waiting for fresh, synchronized readings from both eyes." } : {}),
      }, nowMs)
    }
    return valid ? pair : null
  }

  getEyePair(id: number): BinocularReading | null { return this.evidence.get(id) ?? null }
  getEyeEvidence(id: number): [EyeObservation, EyeObservation] | null { return this.eyeEvidence.get(id) ?? null }

  addScene(observation: SceneObservation, nowMs: number, transform: CameraTransform): void {
    const rotated = transform.rotation % 180 !== 0
    const scene: SceneFrame = { id: observation.frameId, timestamp: observation.timestampNs / 1_000_000,
      width: rotated ? observation.height : observation.width, height: rotated ? observation.width : observation.height, generation: 1 }
    this.lastScene = scene
    const method = this.engine.getSnapshot().method
    if (method === "marker") {
      const center = observation.marker?.center
      const position = center ? transformCameraPoint([center.x, center.y], transform) : null
      this.engine.observeReference({ scene, position, kind: "marker" }, nowMs)
    } else {
      const landmarks = observation.hands.map((hand) => hand.landmarks.map((point) => {
        const [x, y] = transformCameraPoint([point.x, point.y], transform)
        return { x, y, z: point.z }
      }))
      this.engine.observeHand({ scene, landmarks, worldLandmarks: [], handedness: observation.hands.map((hand) => hand.handedness) }, nowMs)
    }
    this.engine.measure(scene, nowMs)
    this.engine.checkCaptureFreshness(nowMs)
  }

  checkFreshness(nowMs: number): void {
    this.engine.measure(this.lastScene, nowMs)
    this.engine.checkCaptureFreshness(nowMs)
  }

  reset(): void {
    this.pairer.reset()
    this.previousPair = null
    this.evidence.clear()
    this.eyeEvidence.clear()
    this.latestEyes = {}
    this.lastScene = null
    this.engine.invalidate()
  }
}
