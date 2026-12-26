import { expect, test } from "bun:test"
import { WearerPinch } from "../../apps/web/src/features/scene-eye-tracking/rig-pinch"
import type { HandObservation } from "../../apps/web/src/features/scene-eye-tracking/scene.types"

function hand(
  timestamp: number,
  closed: boolean,
  generation = 1
): HandObservation {
  const joints = Array.from({ length: 21 }, () => ({ x: 0.3, y: 0.5, z: 0 }))
  joints[0]!.y = 0.7
  joints[8]!.x = closed ? 0.31 : 0.4
  return {
    landmarks: [joints],
    worldLandmarks: [],
    handedness: ["Right"],
    scene: { id: timestamp, timestamp, generation, width: 1280, height: 720 },
  }
}

test("a fresh open-to-closed pinch confirms once, never from a held hand or duplicate frame", () => {
  const gesture = new WearerPinch()
  expect(gesture.confirm(hand(100, true), 104)).toBe(false)
  expect(gesture.confirm(hand(180, true), 184)).toBe(false)
  expect(gesture.confirm(hand(250, false), 251)).toBe(false)
  expect(gesture.confirm(hand(300, true), 301)).toBe(false)
  expect(gesture.confirm(hand(300, true), 395)).toBe(false)
  expect(gesture.confirm(hand(390, true), 401)).toBe(true)
  expect(gesture.confirm(hand(480, true), 500)).toBe(false)
})

test("stale hand, dropped observations and scene changes break a pinch", () => {
  for (const interruption of [
    hand(220, true, 2),
    { ...hand(220, true), landmarks: [] },
    hand(220, true),
  ]) {
    const gesture = new WearerPinch()
    gesture.confirm(hand(100, false), 105)
    gesture.confirm(hand(150, true), 160)
    expect(
      gesture.confirm(
        interruption,
        225 +
          (interruption.scene.generation === 1 && interruption.landmarks.length
            ? 300
            : 0)
      )
    ).toBe(false)
    expect(gesture.confirm(hand(340, true), 345)).toBe(false)
  }
})
