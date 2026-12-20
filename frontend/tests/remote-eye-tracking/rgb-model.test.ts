import { describe, expect, spyOn, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import {
  createRgbProcessor,
  loadRgbAppearanceModel,
  runRgbAppearanceModel,
} from "../../apps/web/src/features/remote-eye-tracking/rgb-processor"
import { releaseUnusedRgbBackends } from "../../apps/web/src/features/remote-eye-tracking/rgb-backend-resources"
import * as appearance from "../../apps/web/src/features/remote-eye-tracking/rgb-processor"

import * as faceLandmarker from "../../apps/web/src/features/remote-eye-tracking/face-landmarker"
import { face } from "./face-fixture"

const assets = new URL(
  "../../apps/web/public/models/remote-eye-tracking/blazegaze/",
  import.meta.url
)

async function bundledRgbModelSource() {
  const manifest = JSON.parse(
    await readFile(new URL("model.json", assets), "utf8")
  )
  const weights = await readFile(new URL("group1-shard1of1.bin", assets))
  return {
    load: async () => ({
      modelTopology: manifest.modelTopology,
      weightSpecs: manifest.weightsManifest.flatMap(
        (group: { weights: unknown[] }) => group.weights
      ),
      weightData: weights.buffer.slice(
        weights.byteOffset,
        weights.byteOffset + weights.byteLength
      ),
    }),
  }
}

describe("bundled pretrained RGB appearance model", () => {
  test("loads actual weights and responds to eye-image appearance without leaking outputs", async () => {
    const tfPath = createRequire(
      new URL("../../apps/web/package.json", import.meta.url)
    ).resolve("@tensorflow/tfjs")
    const tf = await import(tfPath)
    await tf.setBackend("cpu")
    await tf.ready()
    const model = await loadRgbAppearanceModel(await bundledRgbModelSource())
    const initialTensors = tf.memory().numTensors
    try {
      expect(typeof appearance.createRgbAppearanceReadout).toBe("function")
      const readout = appearance.createRgbAppearanceReadout(model)
      const data = new Uint8ClampedArray(128 * 512 * 4)
      const dark = await runRgbAppearanceModel(
        model,
        { width: 512, height: 128, data },
        [0, 0, -1],
        [0, 0, 60]
      )
      for (let i = 0; i < data.length; i += 4) {
        data[i] = (i / 4) % 256
        data[i + 1] = 160
        data[i + 2] = 220
        data[i + 3] = 255
      }
      const bright = await runRgbAppearanceModel(
        model,
        { width: 512, height: 128, data },
        [0, 0, -1],
        [0, 0, 60]
      )
      const rich = await appearance.runRgbAppearanceReadout(
        readout,
        { width: 512, height: 128, data },
        [0, 0, -1],
        [0, 0, 60]
      )
      expect(rich.point).toEqual(bright)
      expect(rich.embedding).toHaveLength(16)
      expect(rich.embedding!.every(Number.isFinite)).toBe(true)
      for (let frame = 0; frame < 3; frame++) {
        const repeated = await appearance.runRgbAppearanceReadout(
          readout,
          { width: 512, height: 128, data },
          [0, 0, -1],
          [0, 0, 60]
        )
        expect(repeated).toEqual(rich)
      }
      expect(tf.memory().numTensors).toBe(initialTensors)
      expect(dark).not.toBeNull()
      expect(bright).not.toBeNull()
      expect(dark!.every(Number.isFinite)).toBe(true)
      expect(bright!.every(Number.isFinite)).toBe(true)
      expect(
        Math.hypot(bright![0] - dark![0], bright![1] - dark![1])
      ).toBeGreaterThan(1e-5)
    } finally {
      model.dispose()
    }
  })

  test("backend cleanup preserves model variables and leaves backends reusable", async () => {
    const tfPath = createRequire(
      new URL("../../apps/web/package.json", import.meta.url)
    ).resolve("@tensorflow/tfjs")
    const tf = await import(tfPath)
    await tf.setBackend("cpu")
    await tf.ready()
    const factory = tf.findBackendFactory("cpu")!
    const original = tf.findBackendFactory("wasm")
    if (original) {
      tf.removeBackend("wasm")
    }
    tf.registerBackend("wasm", factory)
    await tf.setBackend("wasm")
    const previousBackend = tf.findBackend("wasm")!
    const model = tf.sequential({
      layers: [tf.layers.dense({ units: 1, inputShape: [1] })],
    })
    const weights = [tf.tensor2d([2], [1, 1]), tf.tensor1d([3])]
    model.setWeights(weights)
    weights.forEach((weight) => weight.dispose())
    const before = tf.memory().numTensors
    const retained = tf.tensor1d([7])
    try {
      await tf.setBackend("cpu")
      releaseUnusedRgbBackends(model)
      expect(previousBackend.numDataIds()).toBe(1)
      expect(tf.findBackend("wasm")).toBe(previousBackend)
      expect(Array.from(await retained.data())).toEqual([7])
      retained.dispose()
      releaseUnusedRgbBackends(model)
      expect(previousBackend.numDataIds()).toBe(0)
      expect(tf.findBackendFactory("wasm")).toBe(factory)
      const input = tf.tensor2d([4], [1, 1])
      const output = model.predict(input) as InstanceType<typeof tf.Tensor>
      expect(Array.from(await output.data())).toEqual([11])
      input.dispose()
      output.dispose()
      expect(tf.memory().numTensors).toBe(before)
      await tf.setBackend("wasm")
      expect(tf.findBackend("wasm")).not.toBe(previousBackend)
    } finally {
      retained.dispose()
      model.dispose()
      await tf.setBackend("cpu")
      tf.removeBackend("wasm")
      if (original) {
        tf.registerBackend("wasm", original)
      }
    }
  })
})

test("the RGB processor abstains when the eye strip has no source pixels", async () => {
  const tfPath = createRequire(
    new URL("../../apps/web/package.json", import.meta.url)
  ).resolve("@tensorflow/tfjs")
  const tf = await import(tfPath)
  const setBackend = tf.setBackend
  await setBackend("cpu")
  const model = await loadRgbAppearanceModel(await bundledRgbModelSource())
  const encoder = model.getLayer("cnn_encoder") as typeof model
  const predict = spyOn(encoder, "predict")
  const loadModel = spyOn(tf, "loadLayersModel").mockResolvedValue(model)
  const backend = spyOn(tf, "setBackend").mockImplementation((name: string) =>
    name === "cpu" ? setBackend(name) : Promise.resolve(false)
  )
  let landmarks = face()
  const createLandmarker = spyOn(
    faceLandmarker,
    "createLandmarker"
  ).mockResolvedValue({
    canvas: {
      getContext: () => null,
      width: 1,
      height: 1,
    } as unknown as OffscreenCanvas,
    delegate: "CPU",
    landmarker: {
      detectForVideo: () => landmarks,
      close: () => {},
    } as unknown as Awaited<
      ReturnType<typeof faceLandmarker.createLandmarker>
    >["landmarker"],
  })
  const savedCanvas = Object.getOwnPropertyDescriptor(
    globalThis,
    "OffscreenCanvas"
  )
  Object.defineProperty(globalThis, "OffscreenCanvas", {
    configurable: true,
    value: class {
      getContext() {
        return {
          drawImage: () => {},
          getImageData(_x: number, _y: number, width: number, height: number) {
            const data = new Uint8ClampedArray(width * height * 4).fill(180)
            return { width, height, data }
          },
        }
      }
    },
  })
  let processor: Awaited<ReturnType<typeof createRgbProcessor>> | undefined
  try {
    processor = await createRgbProcessor("webcam")
    const frame = { width: 640, height: 480 } as ImageBitmap
    const settings = { roi: { x: 0, y: 0, width: 1, height: 1 }, threshold: 0 }
    const normal = await processor.process(frame, 100, settings)
    expect(normal.feature).toHaveLength(29)
    expect(normal.basePoint).not.toBeNull()

    // The padded left edge is outside the image but both eyes are in view.
    landmarks = face()
    for (const point of landmarks.faceLandmarks[0]) point.x -= 0.22
    const partial = await processor.process(frame, 140, settings)
    expect(partial.feature).toHaveLength(29)
    expect(partial.basePoint).not.toBeNull()

    // The eye landmarks stay valid as the separate crop quadrilateral moves
    // offscreen. At 516 px, only the readback margin intersects the frame.
    for (const [index, shift] of [1280, 516].entries()) {
      landmarks = face()
      for (const index of [4, 103, 150, 151, 195, 332, 379]) {
        landmarks.faceLandmarks[0][index].x -= shift / frame.width
      }
      predict.mockClear()
      const blank = await processor.process(frame, 180 + index * 40, settings)
      expect(blank.feature).toBeNull()
      expect(blank.basePoint).toBeNull()
      expect(blank.appearanceEmbedding).toBeUndefined()
      expect(blank.quality).toBe(0)
      expect(predict).not.toHaveBeenCalled()
    }
    landmarks = face(0.45)
    for (let index = 473; index < 478; index++) {
      landmarks.faceLandmarks[0][index].x += 0.06
    }
    const oneVisible = await processor.process(frame, 320, settings)
    expect(oneVisible).toMatchObject({
      singleRgbEye: "rightEye",
      reason: null,
      basePoint: null,
      feature: null,
      vectors: { leftEye: null, rightEye: { source: "iris-landmarks" } },
    })
    expect(predict).not.toHaveBeenCalled()
    landmarks = face()
    const recovered = await processor.process(frame, 360, settings)
    expect(recovered.singleRgbEye).toBeUndefined()
    expect(recovered.basePoint).not.toBeNull()
    const turn = face(0.4)
    for (const index of [158, 160, 144, 153, 385, 387, 373, 380])
      turn.faceLandmarks[0][index].y = 0.42
    landmarks = turn
    expect((await processor.process(frame, 1000, settings)).reason).toBe(
      "blink"
    )
    landmarks = face(0.4)
    for (const index of [385, 387, 373, 380])
      landmarks.faceLandmarks[0][index].y = 0.42
    for (const [i, index] of [158, 159, 160, 153, 145, 144].entries()) {
      landmarks.faceLandmarks[0][index] = {
        x: 0.39 + ((i % 3) - 1) * 0.02,
        y: i < 3 ? 0.405 : 0.435,
        z: 0,
      }
    }
    expect((await processor.process(frame, 1100, settings)).reason).toBe(
      "blink"
    )
    expect((await processor.process(frame, 2000, settings)).singleRgbEye).toBe(
      "rightEye"
    )
  } finally {
    processor?.dispose()
    createLandmarker.mockRestore()
    backend.mockRestore()
    loadModel.mockRestore()
    predict.mockRestore()
    if (savedCanvas)
      Object.defineProperty(globalThis, "OffscreenCanvas", savedCanvas)
    else Reflect.deleteProperty(globalThis, "OffscreenCanvas")
  }
})
