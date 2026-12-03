import { expect, test } from "bun:test"
import {
  nativeEyeTensor,
  nativeGazeSlopes,
  nativeHeadAngles,
  sampleNativeEye,
  validateNativeGazeInput,
} from "../../research/gaze-3d/browser/native-gaze-input"

test("direction input samples a square in full-frame coordinates with bilinear downsampling", () => {
  const width = 120
  const data = new Uint8ClampedArray(width * width * 4)
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      data[(y * width + x) * 4 + 2] = x + y
    }
  }
  const frame = { width, height: width, data }
  const crop = { x: 20, y: 30, width, height: width }
  const tensor = sampleNativeEye(frame, [20, 30], crop)!
  expect([tensor[0], tensor[1], tensor[60], tensor[3599]]).toEqual([
    1, 3, 3, 237,
  ])
  expect(sampleNativeEye(frame, [20, 30], { ...crop, x: 18 })).toBeNull()
})

test("direction conversion uses the measured yaw/pitch signs and rejects a ray away from camera", () => {
  const base = {
    kind: "face" as const,
    yaw: 0,
    pitch: 0,
    roll: 0,
    x: 0.5,
    y: 0.5,
    scale: 0.2,
  }
  expect(nativeHeadAngles({ ...base, yaw: Math.PI / 6 })?.[0]).toBeCloseTo(30)
  expect(nativeHeadAngles({ ...base, pitch: Math.PI / 6 })?.[1]).toBeCloseTo(30)
  expect(nativeHeadAngles({ ...base, roll: Math.PI / 6 })?.[2]).toBeCloseTo(-30)
  expect(nativeGazeSlopes([0.4, -0.2, -0.8])).toEqual([0.5, 0.25])
  expect(nativeGazeSlopes([0.4, -0.2, 0.8])).toBeNull()
})

test("model eye pixels preserve raw BGR channel-first order without BlazeGaze scaling", () => {
  const data = new Uint8ClampedArray(60 * 60 * 4)
  data.set([11, 22, 33, 255], 0)
  data.set([44, 55, 66, 255], 4)
  const tensor = nativeEyeTensor({ width: 60, height: 60, data })
  expect(tensor.length).toBe(10800)
  expect([...tensor.slice(0, 2)]).toEqual([33, 66])
  expect([...tensor.slice(3600, 3602)]).toEqual([22, 55])
  expect([...tensor.slice(7200, 7202)]).toEqual([11, 44])
})

test("incorrect patch shape and invalid tensor values fail before inference", () => {
  expect(() =>
    nativeEyeTensor({
      width: 61,
      height: 60,
      data: new Uint8ClampedArray(61 * 60 * 4),
    })
  ).toThrow()
  const input = {
    leftEye: new Float32Array(10800),
    rightEye: new Float32Array(10800),
    headAnglesDegrees: [20, -10, 5] as [number, number, number],
  }
  expect(validateNativeGazeInput(input)).toBe(true)
  expect(
    validateNativeGazeInput({ ...input, leftEye: new Float32Array(3) })
  ).toBe(false)
  expect(
    validateNativeGazeInput({
      ...input,
      rightEye: new Float32Array(10800).fill(Infinity),
    })
  ).toBe(false)
  expect(
    validateNativeGazeInput({
      ...input,
      leftEye: new Float32Array(10800).fill(256),
    })
  ).toBe(false)
  expect(
    validateNativeGazeInput({ ...input, headAnglesDegrees: [NaN, 0, 0] })
  ).toBe(false)
})
