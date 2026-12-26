import { expect } from "bun:test"
import {
  nextFrame,
  collect,
} from "../../../../mobile app/src/domain/rig-frames"
import type { EyeObservation } from "../../../../mobile app/src/cameras/types"
import type {
  SceneFrame,
  SceneRig,
  EyeSide,
  SceneHold,
} from "../../../apps/web/src/features/scene-rig/scene.types"
import type { Hardware } from "../../../../backend/src/scene/solve"

// Repackage tracker output as native observations. nextFrame only reads pupil confidence.
export function mobileFrames(
  hardware: Hardware,
  frames: SceneFrame[],
  calibrating: boolean
) {
  const rig: SceneRig = {
    ...hardware,
    name: "fixture",
    id: "fixture",
    ready: true,
    active: true,
    revision: 1,
    worstDegrees: null,
    depth: false,
  }
  const hold: SceneHold = { pixel: [0, 0], frames: [] }
  let complete = false
  for (const frame of frames) {
    const eyes: Partial<Record<EyeSide, EyeObservation>> = {}
    for (const side of ["left", "right"] as const) {
      const eye = frame[side]
      if (!eye) {
        continue
      }
      const { width, height } = hardware.lenses[side]!
      eyes[side] = {
        width,
        height,
        frameId: frame.seq,
        timestampNs: eye.time * 1e6,
        status: "tracking",
        gazeFeature: null,
        gazeRay: {
          origin: eye.origin,
          direction: eye.direction,
          resolutionDegrees: eye.resolutionDegrees,
        },
        pupil: {
          x: width / 2,
          y: height / 2,
          major: 10,
          minor: 6,
          angle: 0,
          confidence: eye.confidence,
        },
      }
    }
    const { width, height, time } = frame.scene
    const next = nextFrame(
      rig,
      {
        width,
        height,
        timestampNs: time * 1e6,
        frameId: frame.seq,
        hands: [],
        marker: null,
      },
      eyes,
      hold.frames.at(-1)
    )
    if (!next) {
      continue
    }
    if (calibrating) {
      complete = collect(hold, next)
    } else {
      hold.frames.push(next)
    }
  }
  if (calibrating) {
    expect(complete).toBe(true)
    expect(hold.frames.length).toBe(frames.length)
  }
  return hold.frames
}
