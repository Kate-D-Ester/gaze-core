import { expect, test } from "bun:test"
import { BinocularObservationPairer } from "../src/domain/binocular/observation"
import type { EyeObservation } from "../src/cameras/types"

function eye(frameId: number, timestampNs: number): EyeObservation {
  return { frameId, timestampNs, width: 640, height: 480, status: "tracking",
    pupil: { x: 2, y: 3, major: 2, minor: 1, angle: 0, confidence: 0.9 },
    gazeFeature: { x: 0.1, y: 0.2 }, gazeRay: { origin: [0, 0, 60], direction: [0.1, 0.2, -1] } }
}

test("requires two locked, fresh eye observations for a new pair", () => {
  const pairer = new BinocularObservationPairer()
  expect(pairer.update("eye", eye(1, 1_000_000_000), true, 1000)).toBeNull()
  expect(pairer.update("eye2", eye(1, 1_020_000_000), false, 1020)).toBeNull()
  const pair = pairer.update("eye2", eye(2, 1_030_000_000), true, 1030)
  expect(pair?.secondEye).toEqual([0.1, 0.2])
  expect(pair?.rays?.second.origin).toEqual([0, 0, 60])
  expect(pairer.read(1300)).toBeNull()
})
