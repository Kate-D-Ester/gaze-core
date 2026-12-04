import { expect, test } from "bun:test"
import { LatestEyeFrame } from "../src/vision/latest-eye-frame"

test("keeps only the newest waiting camera frame until the worker finishes", () => {
  const sent: number[] = []
  const pump = new LatestEyeFrame<{ frameId: number }>((frame) => sent.push(frame.frameId))
  pump.setReady(true)
  pump.offer({ frameId: 1 })
  pump.offer({ frameId: 2 })
  pump.offer({ frameId: 3 })
  expect(sent).toEqual([1])
  pump.complete(1)
  expect(sent).toEqual([1, 3])
  pump.complete(1)
  pump.offer({ frameId: 4 })
  expect(sent).toEqual([1, 3])
  pump.complete(3)
  expect(sent).toEqual([1, 3, 4])
})

test("drops pending and stale completions after reset", () => {
  const sent: number[] = []
  const pump = new LatestEyeFrame<{ frameId: number }>((frame) => sent.push(frame.frameId))
  pump.setReady(true)
  pump.offer({ frameId: 1 })
  pump.offer({ frameId: 2 })
  pump.reset()
  pump.offer({ frameId: 3 })
  pump.complete(1)
  pump.offer({ frameId: 4 })
  expect(sent).toEqual([1, 3])
  pump.complete(3)
  expect(sent).toEqual([1, 3, 4])
})
