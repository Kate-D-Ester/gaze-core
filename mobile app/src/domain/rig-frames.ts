import type { EyeObservation, SceneObservation } from "../cameras/types"
import type {
  EyeSide,
  SceneFrame,
  SceneHold,
  SceneMode,
  SceneRig,
} from "./scene-client"

export function sides(mode: SceneMode): EyeSide[] {
  return mode === "both" ? ["left", "right"] : [mode]
}

function stamps(frame: SceneFrame) {
  const times = [frame.scene.time]
  if (frame.left) times.push(frame.left.time)
  if (frame.right) times.push(frame.right.time)
  return times
}

export function nextFrame(
  rig: SceneRig,
  observation: SceneObservation,
  eyes: Partial<Record<EyeSide, EyeObservation>>,
  previous?: SceneFrame,
): SceneFrame | undefined {
  const { width, height, timestampNs } = observation
  if (width !== rig.lenses.scene.width || height !== rig.lenses.scene.height)
    return
  const time = timestampNs / 1e6
  if (previous && time <= previous.scene.time) return
  const frame: SceneFrame = {
    seq: (previous?.seq ?? 0) + 1,
    now: time,
    scene: { time, width, height },
  }
  for (const side of sides(rig.mode)) {
    const eye = eyes[side]
    const lens = rig.lenses[side]
    if (
      !eye?.gazeRay ||
      !eye.pupil ||
      eye.pupil.confidence < 0.7 ||
      lens?.width !== eye.width ||
      lens.height !== eye.height
    )
      return
    const stamp = eye.timestampNs / 1e6
    if (stamp <= (previous?.[side]?.time ?? -1)) return
    const { origin, direction, resolutionDegrees } = eye.gazeRay
    frame[side] = {
      time: stamp,
      origin,
      direction,
      confidence: eye.pupil.confidence,
      resolutionDegrees,
    }
  }
  const times = stamps(frame)
  frame.now = Math.max(...times)
  if (frame.now - Math.min(...times) > 100) return
  return frame
}

export function collect(hold: SceneHold, frame: SceneFrame) {
  const previous = hold.frames.at(-1)
  if (previous) {
    const prior = stamps(previous)
    if (stamps(frame).some((time, index) => time - prior[index]! > 350))
      hold.frames = []
  }
  hold.frames.push(frame)
  return (
    hold.frames.length >= 8 &&
    Math.min(...stamps(frame)) - Math.max(...stamps(hold.frames[0]!)) >= 720
  )
}

export type Card = { jpeg: string; time: number }
export function synchronized(cards: Card[]) {
  const times = cards.map((card) => card.time)
  if (Math.max(...times) - Math.min(...times) > 100)
    throw Error(
      "Camera frames were more than 100 ms apart. Hold steady and retry.",
    )
}
