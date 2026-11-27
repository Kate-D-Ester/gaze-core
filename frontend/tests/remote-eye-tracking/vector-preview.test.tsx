import { afterEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import { buildTrackingVectors } from "../../apps/web/src/features/remote-eye-tracking/tracking-vectors"
import { inspectRgbFace } from "../../apps/web/src/features/remote-eye-tracking/rgb-features"
import { face } from "./face-fixture"
import type {
  RemoteCalibration,
  RemoteObservation,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
if (typeof document === "undefined") GlobalRegistrator.register()
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement, createRef } =
  await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { RemoteCameraPreview } =
  await import("../../apps/web/src/features/remote-eye-tracking/components/remote-camera-preview")
const { RemoteVectorReadout } =
  await import("../../apps/web/src/features/remote-eye-tracking/components/remote-vector-readout")
let root: ReturnType<typeof createRoot> | null = null
let host: HTMLDivElement
const geometry = inspectRgbFace(face(0.3), 640, 480)
if (!geometry.valid) throw new Error(geometry.reason)
const vectors = buildTrackingVectors(
  geometry,
  [
    [255, 199],
    [386, 203],
  ],
  "ir-pupil"
)
const observation = {
  width: 640,
  height: 480,
  timestamp: 100,
  feature: [1],
  quality: 1,
  reason: null,
  eyes: geometry.eyes,
  faceBox: geometry.faceBox,
  pose: geometry.pose,
  basePoint: [0.5, 0.5] as [number, number],
  vectors,
  method: "Vector fixture",
  processingMs: 0,
}

async function render(
  element: Parameters<NonNullable<typeof root>["render"]>[0]
) {
  if (!root) {
    host = document.createElement("div")
    document.body.append(host)
    root = createRoot(host)
  }
  await act(async () => root!.render(element))
}
afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  host?.remove()
})

test.each(["webcam", "mobile", "ir"] as const)(
  "%s preview shows camera-frame vectors and clears them on signal loss",
  async (mode) => {
    const props = {
      mode,
      roi: { x: 0, y: 0, width: 1, height: 1 },
      status: "ready" as const,
      replaying: false,
      selecting: false,
      videoRef: createRef<HTMLVideoElement>(),
      onPointerDown: () => {},
      onPointerUp: () => {},
      showVectors: true,
    }
    await render(createElement(RemoteCameraPreview, { ...props, observation }))
    expect(host.querySelectorAll("[data-vector]")).toHaveLength(3)
    expect(
      host.querySelector(".remote-preview")!.classList.contains("mirrored")
    ).toBe(mode !== "ir")
    const rightLine = host.querySelector('[data-vector^="right"] line')!
    expect(Number(rightLine.getAttribute("x1"))).toBeCloseTo(249.6, 8)
    expect(Number(rightLine.getAttribute("x2"))).toBeCloseTo(
      249.6 + 4 * (255 - 249.6),
      8
    )
    await render(
      createElement(RemoteCameraPreview, { ...props, observation: null })
    )
    expect(host.querySelectorAll("[data-vector]")).toHaveLength(0)
  }
)

test("hiding vectors leaves existing eye detections visible", async () => {
  await render(
    createElement(RemoteCameraPreview, {
      observation,
      mode: "webcam",
      roi: { x: 0, y: 0, width: 1, height: 1 },
      status: "ready",
      replaying: false,
      selecting: false,
      showVectors: false,
      videoRef: createRef<HTMLVideoElement>(),
      onPointerDown: () => {},
      onPointerUp: () => {},
    })
  )
  expect(host.querySelectorAll("[data-vector]")).toHaveLength(0)
  expect(host.querySelectorAll("[data-eye-reticle]")).toHaveLength(2)
  expect(host.querySelectorAll("[data-eye-reticle] path")).toHaveLength(8)
  expect(host.querySelectorAll("[data-eye-reticle] circle")).toHaveLength(2)
})

test("numeric readout distinguishes eye movement from 3D rays and displays actual head correction", async () => {
  const props = {
    vectors,
    beforeHeadCorrection: [0.4, 0.6] as [number, number],
    afterHeadCorrection: [0.5, 0.5] as [number, number],
    headCorrectionActive: true,
  }
  await render(createElement(RemoteVectorReadout, props))
  expect(
    host.querySelector('[aria-label="Face direction vector"]')!.textContent
  ).toBe("0.296, 0.000, 0.955")
  expect(host.textContent).toContain("pupil offsets (2D ×4)")
  expect(host.textContent).toContain("not calibrated 3D gaze rays")
  expect(
    host.querySelector('[aria-label="Gaze before and after head correction"]')!
      .textContent
  ).toBe("0.400, 0.600 → 0.500, 0.500")
  await render(
    createElement(RemoteVectorReadout, {
      ...props,
      vectors: null,
      beforeHeadCorrection: null,
      afterHeadCorrection: null,
    })
  )
  for (const label of [
    "Face direction vector",
    "Right eye movement vector",
    "Left eye movement vector",
  ]) {
    expect(host.querySelector(`[aria-label="${label}"]`)!.textContent).toBe("—")
  }
})

test("joint motion readout describes a single fitted gaze instead of inventing a before/after correction", async () => {
  await render(
    createElement(RemoteVectorReadout, {
      vectors,
      beforeHeadCorrection: null,
      afterHeadCorrection: [0.5, 0.5],
      headCorrectionActive: true,
      jointMotion: true,
    })
  )
  expect(
    host.querySelector('[aria-label="Gaze with joint head compensation"]')
      ?.textContent
  ).toBe("0.500, 0.500")
  expect(host.textContent).toContain("fitted together using the motion hold")
})

test("IR preview exposes model readiness and draws calibrated head-anchored spheres", async () => {
  const calibration: RemoteCalibration = {
    mode: "ir",
    inputKind: "binocular-perspective",
    representationVersion: "binocular-perspective-v2",
    featureMean: Array(10).fill(0),
    featureScale: Array(10).fill(1),
    coefficients: [Array(11).fill(0), Array(11).fill(0)],
    regularization: 1,
    crossValidationError: 0.01,
    poseKind: "face",
    poseSamples: [Array(6).fill(0)],
    poseBounds: { min: Array(6).fill(0), max: Array(6).fill(0) },
    targetCount: 9,
    sampleCount: 162,
    motionFit: {
      version: "joint-motion-v1",
      spatialRms: 0.01,
      motionRms: 0.01,
      baselineMotionRms: 0.05,
      observedAxes: [0, 1],
      sampleCount: 90,
      durationMs: 9000,
    },
    sphereModel: {
      version: "ir-rigid-spheres-v2",
      center: [0, 2.62, 2.6],
      separation: 6.3,
      radii: [1.2, 1.2],
      visualOffsets: [
        [0, 0],
        [0, 0],
      ],
      screenCenter: [0, 0, 0],
      screenRotation: [0, 0, 0],
      screenWidth: 40,
      screenAspect: 16 / 9,
    },
  }
  const current: RemoteObservation = {
    ...observation,
    binocularGeometry: {
      version: "ir-rigid-head-v2",
      headConfidence: 0.94,
      frame: {
        rotation: [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
        translation: [0, 0, -40],
        intrinsics: { fx: 400, fy: 400, cx: 320, cy: 240 },
      },
      pupils: [
        { center: [285, 210], confidence: 0.9 },
        { center: [355, 210], confidence: 0.9 },
      ],
    },
  }
  const props = {
    mode: "ir" as const,
    roi: { x: 0, y: 0, width: 1, height: 1 },
    status: "ready" as const,
    replaying: false,
    selecting: false,
    showVectors: true,
    videoRef: createRef<HTMLVideoElement>(),
    onPointerDown: () => {},
    onPointerUp: () => {},
  }
  await render(
    createElement(RemoteCameraPreview, { ...props, observation: current })
  )
  expect(
    host.querySelector('[aria-label="IR gaze model status"]')?.textContent ?? ""
  ).toContain("3D model pending")
  expect(host.querySelectorAll("[data-eye-sphere]")).toHaveLength(0)
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: current,
      calibration,
    })
  )
  expect(
    host.querySelector('[aria-label="IR gaze model status"]')?.textContent
  ).toContain("3D spheres active")
  expect(host.querySelectorAll("[data-eye-sphere]")).toHaveLength(2)
  const baseline = host.querySelector("[data-eye-baseline]")!
  expect(Number(baseline.getAttribute("x1"))).toBeCloseTo(
    320 - (400 * 3.15) / 37.4,
    8
  )
  expect(Number(baseline.getAttribute("x2"))).toBeCloseTo(
    320 + (400 * 3.15) / 37.4,
    8
  )
  const outline = host
    .querySelector('[data-eye-sphere="right"] path')!
    .getAttribute("d")
  const changed = structuredClone(current)
  changed.eyes.forEach((eye) => {
    eye.radius *= 2
    eye.center[0] += 10
  })
  changed.binocularGeometry!.pupils[0]!.center[1] += 10
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: changed,
      calibration,
    })
  )
  expect(
    host.querySelector('[data-eye-sphere="right"] path')!.getAttribute("d")
  ).toBe(outline)
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: { ...current, binocularGeometry: undefined },
      calibration,
    })
  )
  expect(host.querySelectorAll("[data-eye-sphere]")).toHaveLength(0)
  expect(
    host.querySelector('[aria-label="IR gaze model status"]')?.textContent
  ).toContain("3D head reference unavailable")
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: current,
      calibration: { ...calibration, sphereModel: undefined },
    })
  )
  expect(host.querySelectorAll("[data-eye-sphere]")).toHaveLength(0)
  expect(
    host.querySelector('[aria-label="IR gaze model status"]')?.textContent
  ).toContain("2D calibration active")
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: current,
      calibration: { ...calibration, sphereModel: undefined },
      sphereDiagnostic: {
        status: "pupil-mismatch",
        spatialPupilRms: 3.2,
        motionPupilRms: 3.8,
      },
    })
  )
  expect(host.querySelectorAll("[data-eye-sphere]")).toHaveLength(0)
  expect(
    host.querySelector('[aria-label="IR gaze model status"]')?.textContent
  ).toContain("3D fit rejected")
  expect(host.textContent).toContain("pupil/head mismatch")
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: current,
      calibration,
      replaying: true,
    })
  )
  expect(host.querySelectorAll("[data-eye-sphere]")).toHaveLength(0)
})

test("remote reticle follows the tracked iris with a size based on the eye corners", async () => {
  const eye = {
    center: [150, 120] as [number, number],
    radius: 8,
    reticleRadius: 30,
  }
  const props = {
    mode: "webcam" as const,
    roi: { x: 0, y: 0, width: 1, height: 1 },
    status: "ready" as const,
    replaying: false,
    selecting: false,
    videoRef: createRef<HTMLVideoElement>(),
    onPointerDown: () => {},
    onPointerUp: () => {},
  }
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: { ...observation, eyes: [eye] },
    })
  )
  let circle = host.querySelector("[data-eye-reticle] circle")!
  expect(Number(circle.getAttribute("cx"))).toBe(150)
  expect(Number(circle.getAttribute("cy"))).toBe(120)
  expect(Number(circle.getAttribute("r"))).toBe(42)
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: { ...observation, eyes: [{ ...eye, center: [160, 126] }] },
    })
  )
  circle = host.querySelector("[data-eye-reticle] circle")!
  expect(Number(circle.getAttribute("cx"))).toBe(160)
  expect(Number(circle.getAttribute("cy"))).toBe(126)
  expect(Number(circle.getAttribute("r"))).toBe(42)
  await render(
    createElement(RemoteCameraPreview, {
      ...props,
      observation: { ...observation, eyes: [] },
    })
  )
  expect(host.querySelector("[data-eye-reticle]")).toBeNull()
})

test("remote eye size uses the distance between the two eye corners", () => {
  const corners = [geometry.landmarks[33]!, geometry.landmarks[133]!]
  expect(geometry.eyes[0]!.reticleRadius).toBeCloseTo(
    Math.hypot(
      corners[0]![0] - corners[1]![0],
      corners[0]![1] - corners[1]![1]
    ) / 2
  )
})
