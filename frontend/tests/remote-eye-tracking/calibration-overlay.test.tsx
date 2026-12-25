import { serverCalibration } from "../../apps/web/src/features/remote-eye-tracking/server-calibration"
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import { act, createElement, Profiler } from "../../apps/web/node_modules/react"
import { createRoot } from "../../apps/web/node_modules/react-dom/client"
import { RemoteCalibrationOverlay } from "../../apps/web/src/features/remote-eye-tracking/calibration-overlay"
import { AdaptiveCalibrationOverlay } from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration-overlay"
import { finishAdaptiveCapture } from "../../../backend/src/tracking/algorithm/adaptive-calibration"
import type { CalibrationRequest } from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration-overlay.types"
import type { AdaptiveCalibrationOverlayProps } from "../../apps/web/src/features/remote-eye-tracking/adaptive-calibration-overlay.types"
import type { RemoteObservation } from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
import type {
  RemoteCalibrationOverlayProps,
  RemoteTargetEvent,
} from "../../apps/web/src/features/remote-eye-tracking/calibration-overlay.types"

if (typeof document === "undefined") GlobalRegistrator.register()
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let now = 0
let nextFrame = 0
const frames = new Map<number, FrameRequestCallback>()
const latest = { current: null as RemoteObservation | null }
const complete = mock<RemoteCalibrationOverlayProps["onComplete"]>(() => {})
const cancel = mock(() => {})
const host = document.createElement("div")
let root: ReturnType<typeof createRoot>
let restoreClock = () => {}
let deliverFit: (reply: () => void) => void
let lastFitRequest: CalibrationRequest | null = null
let declineFit = false
let failFit: () => void
const closeFit = mock(() => {})
let restoreService: () => void

function recordTargets() {
  // Happy DOM has no layout engine. Give the actual rendered dot a measurable
  // center, including a known offset from its CSS position.
  const rect = spyOn(
    HTMLElement.prototype,
    "getBoundingClientRect"
  ).mockImplementation(function (this: HTMLElement) {
    if (!this.classList.contains("remote-target")) return new DOMRect()
    const x = (parseFloat(this.style.left) / 100) * window.innerWidth
    const y = (parseFloat(this.style.top) / 100) * window.innerHeight
    return new DOMRect(x + 10 - 14, y + 5 - 14, 28, 28)
  })
  const events: RemoteTargetEvent[] = []
  const onTargetEvent = (event: RemoteTargetEvent) => events.push(event)
  return { events, onTargetEvent, restore: () => rect.mockRestore() }
}

beforeEach(() => {
  lastFitRequest = null
  declineFit = false
  deliverFit = (reply) => queueMicrotask(reply)
  closeFit.mockClear()
  const fitting = spyOn(serverCalibration, "fit").mockImplementation(
    (request, signal) => {
      const { state, samples, viewport, attempts } = request
      if (state.phase !== "head" || state.mode !== "webcam")
        return Promise.resolve(
          finishAdaptiveCapture(state, samples, viewport, attempts)
        )
      lastFitRequest = request
      signal.addEventListener("abort", () => closeFit(), { once: true })
      return new Promise((resolve, reject) => {
        failFit = () => reject(Error("Service unavailable"))
        deliverFit(() =>
          resolve(
            finishAdaptiveCapture(
              state,
              declineFit ? [] : samples,
              viewport,
              attempts
            )
          )
        )
      })
    }
  )
  restoreService = () => fitting.mockRestore()
  now = 0
  frames.clear()
  latest.current = null
  complete.mockClear()
  cancel.mockClear()
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  const request = spyOn(globalThis, "requestAnimationFrame").mockImplementation(
    (callback) => {
      frames.set(++nextFrame, callback)
      return nextFrame
    }
  )
  const cancelFrame = spyOn(
    globalThis,
    "cancelAnimationFrame"
  ).mockImplementation((id) => {
    frames.delete(id)
  })
  restoreClock = () => {
    clock.mockRestore()
    request.mockRestore()
    cancelFrame.mockRestore()
  }
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  restoreClock()
  restoreService()
})

async function render(props: Partial<RemoteCalibrationOverlayProps> = {}) {
  await act(async () =>
    root.render(
      createElement(RemoteCalibrationOverlay, {
        latest,
        calibration: null,
        onComplete: complete,
        onCancel: cancel,
        ...props,
      })
    )
  )
}

test("target events follow the committed dot, its pop, the next dot and cleanup", async () => {
  const capture = recordTargets()
  try {
    const rendered: string[] = []
    await render({
      onTargetEvent: (event) => {
        capture.onTargetEvent(event)
        rendered.push(
          host.querySelector<HTMLElement>(".remote-target")?.style.left ?? ""
        )
      },
    })
    expect(capture.events.at(-1)).toMatchObject({
      phase: "calibration",
      stageId: "calibration",
      status: "hidden",
      targetId: null,
      target: null,
    })
    expect(rendered.at(-1)).toBe("")
    now = 25
    await start()
    expect(capture.events.at(-1)).toEqual({
      atMs: 25,
      phase: "calibration",
      stageId: "calibration",
      status: "visible",
      targetId: 0,
      target: [0.5 + 10 / window.innerWidth, 0.5 + 5 / window.innerHeight],
      viewport: { width: window.innerWidth, height: window.innerHeight },
    })
    expect(rendered.at(-1)).toBe("50%")
    for (
      let i = 0;
      i < 40 && capture.events.at(-1)?.status !== "transition";
      i++
    ) {
      await tick(100)
    }
    expect(capture.events.at(-1)).toMatchObject({
      status: "transition",
      targetId: 0,
    })
    await tick(300)
    expect(capture.events.at(-1)).toMatchObject({
      status: "visible",
      targetId: 1,
      atMs: now,
    })
    expect(rendered.at(-1)).toBe("4%")
    await act(async () => root.render(null))
    expect(capture.events.at(-1)).toMatchObject({
      status: "hidden",
      targetId: null,
      target: null,
    })
  } finally {
    capture.restore()
  }
})

test("target events mark timeout, identify retries and report the resized viewport", async () => {
  const capture = recordTargets()
  const height = window.innerHeight
  const descriptor = Object.getOwnPropertyDescriptor(window, "innerHeight")
  try {
    await render({
      autoStart: true,
      captureViewport: { width: window.innerWidth, height },
      onTargetEvent: capture.onTargetEvent,
    })
    await tick(21000, "face-not-found")
    expect(capture.events.at(-1)).toMatchObject({
      status: "paused",
      targetId: 0,
    })
    const firstStage = capture.events.at(-1)!.stageId
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Retry capture"]')!
        .click()
    )
    expect(capture.events.at(-1)).toMatchObject({
      status: "visible",
      targetId: 0,
    })
    expect(capture.events.at(-1)?.stageId).not.toBe(firstStage)
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height - 60,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    expect(capture.events.at(-1)).toMatchObject({
      status: "paused",
      targetId: 0,
      viewport: { height: height - 60 },
    })
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    expect(capture.events.at(-1)).toMatchObject({
      status: "visible",
      targetId: 0,
      viewport: { height },
    })
  } finally {
    capture.restore()
    if (descriptor) Object.defineProperty(window, "innerHeight", descriptor)
    else Reflect.deleteProperty(window, "innerHeight")
  }
})

test("a new target event callback receives transitions without restarting the current hold", async () => {
  const capture = recordTargets()
  const targets: [number, number][] = [[0.5, 0.5]]
  try {
    await render({
      autoStart: true,
      trainingTargets: targets,
      onTargetEvent: capture.onTargetEvent,
    })
    await tick(700)
    for (let frame = 0; frame < 9; frame++) await tick(50)
    const firstReadingAt = latest.current!.timestamp
    const nextEvents: RemoteTargetEvent[] = []
    await render({
      autoStart: true,
      trainingTargets: targets,
      onTargetEvent: (event) => nextEvents.push(event),
    })
    for (let frame = 0; frame < 30 && !complete.mock.calls.length; frame++) {
      await tick(100)
    }
    expect(capture.events).toHaveLength(1)
    expect(nextEvents).toMatchObject([{ status: "transition", targetId: 0 }])
    const readings = complete.mock.calls[0]![0]
    expect(readings).toHaveLength(18)
    expect(readings[0]!.observation.timestamp).toBeLessThan(firstReadingAt)
    await act(async () => root.render(null))
    expect(nextEvents.at(-1)).toMatchObject({ status: "hidden" })
  } finally {
    capture.restore()
  }
})

async function start() {
  const button = host.querySelector<HTMLButtonElement>(".eye-calibration-start")
  expect(button).not.toBeNull()
  await act(async () => button!.click())
}

async function tick(
  elapsed: number,
  reason: string | null = null,
  networkReadings = false,
  moving = false,
  errorX = 0,
  spatialFeature: boolean | "full-face-ir" = false,
  missingBasePoint = false,
  delayMs = 0
) {
  now += elapsed
  const dot = host.querySelector<HTMLElement>(".remote-target")
  const target = [
    parseFloat(dot?.style.left ?? "50") / 100,
    parseFloat(dot?.style.top ?? "50") / 100,
  ]
  const turn = moving ? Math.sin(now / 350) : 0
  const tilt = moving ? Math.sin(now / 470) : 0
  const roll = moving ? Math.sin(now / 620) : 0
  const leanX = moving ? Math.sin(now / 800) : 0
  const leanY = moving ? Math.sin(now / 1100) : 0
  const depth = moving ? Math.sin(now / 1450) : 0
  latest.current = {
    timestamp: now - delayMs,
    width: 640,
    height: 480,
    // Deliberately unchanged at every target: remote capture must not add a direction gate.
    feature:
      networkReadings || spatialFeature
        ? [(target[0]! - 0.5) / 0.5, (target[1]! - 0.5) / 0.5, turn * 0.05]
        : [0.1, 0.2],
    quality: 0.9,
    reason,
    eyes: [],
    faceBox: null,
    basePoint:
      networkReadings && !missingBasePoint
        ? [
            (target[0]! - 0.03) / 1.1 + errorX + turn * 0.025 + leanX * 0.012,
            (target[1]! + 0.02) / 0.9 + tilt * 0.02 + leanY * 0.01,
          ]
        : spatialFeature && !networkReadings
          ? [target[0]!, target[1]!]
          : null,
    cameraOcularOffsets: spatialFeature
      ? [0.5 - target[0]!, target[1]! - 0.5, 0.5 - target[0]!, target[1]! - 0.5]
      : undefined,
    baseModelVersion: networkReadings ? "blazegaze-v1" : undefined,
    pose: {
      kind: "face",
      yaw: turn * 0.05,
      pitch: tilt * 0.05,
      roll: roll * 0.05,
      x: 0.5 + leanX * 0.015,
      y: 0.5 + leanY * 0.015,
      scale: 0.2 * Math.exp(depth * 0.05),
    },
    method: "Synthetic eye frames",
    processingMs: 1,
  }
  if (spatialFeature === "full-face-ir") {
    const observation = latest.current
    const offsets = observation.cameraOcularOffsets!
    const pose = observation.pose!
    observation.feature = [
      ...offsets,
      ...offsets,
      pose.yaw ?? 0,
      pose.pitch ?? 0,
      pose.roll ?? 0,
      pose.x - 0.5,
      pose.y - 0.5,
      Math.log(pose.scale),
    ]
  }
  const queued = [...frames.values()]
  frames.clear()
  await act(async () => {
    for (const callback of queued) callback(now)
  })
}

test("unchanged capture progress does not rerender at display refresh rate", async () => {
  const commits = mock(() => {})
  await act(async () => {
    root.render(
      createElement(
        Profiler,
        { id: "capture", onRender: commits },
        createElement(RemoteCalibrationOverlay, {
          latest,
          calibration: null,
          onComplete: complete,
          onCancel: cancel,
        })
      )
    )
  })
  await start()
  await tick(700, "face-not-found")
  commits.mockClear()
  for (let frame = 0; frame < 30; frame++) {
    await tick(16, "face-not-found")
  }
  expect(commits.mock.calls.length).toBeLessThanOrEqual(1)
  expect(
    host.querySelector(".eye-calibration-feedback")?.textContent
  ).toContain("Face the camera")
  await tick(21000, "face-not-found")
  expect(
    host.querySelector(".eye-calibration-feedback")?.textContent
  ).toContain("Not enough samples")
})

test("remote capture waits for its start instruction and can be cancelled before sampling", async () => {
  await render()
  await tick(5000)
  expect(host.querySelector("h2")?.textContent).toContain("until it pops")
  expect(host.querySelector(".remote-target")).toBeNull()
  expect(complete).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(
    host.querySelector(".eye-calibration-start")
  )
  await act(async () =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    )
  )
  expect(cancel).toHaveBeenCalledTimes(1)
})

test.each(["complete", "timeout"] as const)(
  "finished capture ignores late resize events: %s",
  async (outcome) => {
    const timeout = mock<RemoteCalibrationOverlayProps["onComplete"]>(() => {})
    const height = window.innerHeight
    const descriptor = Object.getOwnPropertyDescriptor(window, "innerHeight")
    try {
      await act(async () =>
        root.render(
          createElement(RemoteCalibrationOverlay, {
            latest,
            trainingTargets: [[0.5, 0.5]],
            autoStart: true,
            onComplete: complete,
            onTargetTimeout: timeout,
            onCancel: cancel,
          })
        )
      )
      if (outcome === "complete") {
        for (let frame = 0; frame < 40; frame++) {
          await tick(100)
        }
        expect(complete).toHaveBeenCalledTimes(1)
      } else {
        await tick(21000, "face-not-found")
        expect(timeout).toHaveBeenCalledTimes(1)
      }
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: height - 50,
      })
      await act(async () => window.dispatchEvent(new Event("resize")))
      expect(host.textContent).not.toContain("Window size changed")
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        value: height,
      })
      await act(async () => window.dispatchEvent(new Event("resize")))
      await tick(21000, "face-not-found")
      expect(complete.mock.calls.length + timeout.mock.calls.length).toBe(1)
      expect(cancel).not.toHaveBeenCalled()
    } finally {
      if (descriptor) {
        Object.defineProperty(window, "innerHeight", descriptor)
      } else {
        Reflect.deleteProperty(window, "innerHeight")
      }
    }
  }
)

test("the pill advances only with accepted frames, shows blink guidance by the dot, and pops before moving", async () => {
  await render()
  await start()
  await tick(700)
  const pill = () => host.querySelector<HTMLElement>(".eye-calibration-pill")!
  const before = pill().style.backgroundColor
  await tick(100, "blink")
  expect(pill().style.backgroundColor).toBe(before)
  const feedback = host.querySelector<HTMLElement>(".eye-calibration-feedback")!
  expect(feedback.textContent).toContain("Eyes closed or partly covered")
  expect(feedback.style.top).toContain("50%")
  for (let i = 0; i < 17; i++) await tick(50)
  expect(pill().style.backgroundColor).not.toBe(before)
  expect(host.querySelector(".is-bursting")).not.toBeNull()
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "50%"
  )
  await tick(200)
  expect(host.querySelector(".is-bursting")).not.toBeNull()
  await tick(60)
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "4%"
  )
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.top).toBe(
    "4%"
  )
  expect(host.querySelector(".is-bursting") !== null).toBe(false)
  expect(complete).not.toHaveBeenCalled()
})

test("remote capture keeps the nine-target order and 18 accepted samples per dot", async () => {
  await render()
  await start()
  for (let frame = 0; frame < 350 && !complete.mock.calls.length; frame++)
    await tick(100)
  expect(complete).toHaveBeenCalledTimes(1)
  const samples = complete.mock.calls[0][0]
  expect(samples).toHaveLength(162)
  const expected = [
    [0.5, 0.5],
    [0.04, 0.04],
    [0.96, 0.04],
    [0.5, 0.96],
    [0.04, 0.96],
    [0.5, 0.04],
    [0.96, 0.96],
    [0.04, 0.5],
    [0.96, 0.5],
  ]
  for (let index = 0; index < samples.length; index++) {
    expect(samples[index].target).toEqual(expected[Math.floor(index / 18)])
    expect(samples[index].targetId).toBe(Math.floor(index / 18))
  }
  await tick(1000)
  expect(complete).toHaveBeenCalledTimes(1)
})

test("timeout keeps retry guidance by the target and restarts sampling cleanly", async () => {
  await render()
  await start()
  await tick(21000, "face-not-found")
  const feedback = host.querySelector(".eye-calibration-feedback")!
  expect(feedback.textContent).toContain("Not enough samples")
  const retry = feedback.querySelector<HTMLButtonElement>(
    '[aria-label="Retry capture"]'
  )!
  expect(retry).not.toBeNull()
  await act(async () => retry.click())
  expect(
    host.querySelector(".eye-calibration-feedback")?.textContent
  ).not.toContain("Not enough samples")
  await tick(700)
  expect(host.querySelector(".eye-calibration-pill")).not.toBeNull()
  expect(complete).not.toHaveBeenCalled()
})

test("retry retains completed targets and records rejected attempts", async () => {
  await render()
  await start()
  await tick(700)
  for (let frame = 0; frame < 17; frame++) await tick(50)
  await tick(260)
  await tick(21000, "face-not-found")
  const retry = host.querySelector<HTMLButtonElement>(
    '[aria-label="Retry capture"]'
  )!
  await act(async () => retry.click())
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "4%"
  )
  for (let frame = 0; frame < 400 && complete.mock.calls.length === 0; frame++)
    await tick(100)
  expect(complete).toHaveBeenCalledTimes(1)
  expect(complete.mock.calls[0][0]).toHaveLength(162)
  expect(
    complete.mock.calls[0][2]?.some(
      (sample) => sample.observation.reason === "face-not-found"
    )
  ).toBe(true)
})

test("continuation stages start without another click and capture only requested targets", async () => {
  await act(async () =>
    root.render(
      createElement(RemoteCalibrationOverlay, {
        latest,
        calibration: null,
        autoStart: true,
        trainingTargets: [[0.5, 0.5]],
        onComplete: complete,
        onCancel: cancel,
      })
    )
  )
  expect(host.querySelector(".eye-calibration-start")).toBeNull()
  for (let frame = 0; frame < 40 && !complete.mock.calls.length; frame++) {
    await tick(100)
  }
  expect(complete.mock.calls[0]?.[0]).toHaveLength(18)
})

test("startup viewport changes settle before collecting at the new geometry", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "innerHeight")
  const height = window.innerHeight
  try {
    await render()
    await start()
    await tick(100)
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height - 60,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    expect(cancel).not.toHaveBeenCalled()
    for (let frame = 0; frame < 400 && !complete.mock.calls.length; frame++) {
      await tick(100)
    }
    expect(complete.mock.calls[0]?.[0]).toHaveLength(162)
    expect(complete.mock.calls[0]?.[1].height).toBe(height - 60)
  } finally {
    if (descriptor) Object.defineProperty(window, "innerHeight", descriptor)
    else Reflect.deleteProperty(window, "innerHeight")
  }
})

test("a mid-capture viewport change pauses sampling and resumes without losing completed dots", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "innerHeight")
  const height = window.innerHeight
  try {
    await render()
    await start()
    await tick(700)
    for (let frame = 0; frame < 17; frame++) await tick(50)
    await tick(260)
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height - 60,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    expect(cancel).not.toHaveBeenCalled()
    expect(host.textContent).toContain("Window size changed")
    for (let frame = 0; frame < 240; frame++) await tick(100)
    expect(complete).not.toHaveBeenCalled()
    expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
      "4%"
    )
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    for (let frame = 0; frame < 400 && !complete.mock.calls.length; frame++)
      await tick(100)
    expect(complete.mock.calls[0]?.[0]).toHaveLength(162)
    expect(complete.mock.calls[0]?.[1].height).toBe(height)
    expect(cancel).not.toHaveBeenCalled()
  } finally {
    if (descriptor) Object.defineProperty(window, "innerHeight", descriptor)
    else Reflect.deleteProperty(window, "innerHeight")
  }
})

test("restarting at a new size explicitly clears old-coordinate holds", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "innerHeight")
  const height = window.innerHeight
  try {
    await render()
    await start()
    await tick(700)
    for (let frame = 0; frame < 17; frame++) await tick(50)
    await tick(260)
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height - 60,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    const restartedAt = now
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="Restart calibration at this size"]'
        )!
        .click()
    )
    expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
      "50%"
    )
    for (let frame = 0; frame < 400 && !complete.mock.calls.length; frame++)
      await tick(100)
    expect(complete.mock.calls[0]?.[0]).toHaveLength(162)
    expect(
      complete.mock.calls[0]?.[0][0]?.observation.timestamp
    ).toBeGreaterThan(restartedAt)
    expect(complete.mock.calls[0]?.[1].height).toBe(height - 60)
    expect(cancel).not.toHaveBeenCalled()
  } finally {
    if (descriptor) Object.defineProperty(window, "innerHeight", descriptor)
    else Reflect.deleteProperty(window, "innerHeight")
  }
})

async function renderUnified(
  onComplete: AdaptiveCalibrationOverlayProps["onComplete"],
  headMovement = false,
  mode: AdaptiveCalibrationOverlayProps["mode"] = "webcam",
  onTargetEvent?: AdaptiveCalibrationOverlayProps["onTargetEvent"]
) {
  await act(async () =>
    root.render(
      createElement(AdaptiveCalibrationOverlay, {
        latest,
        mode,
        headMovement,
        onComplete,
        onCancel: cancel,
        onTargetEvent,
      })
    )
  )
}

test("five-dot setup gives live framing advice and explains a rejected fit", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  async function show(faceClipped: boolean) {
    await act(async () =>
      root.render(
        createElement(AdaptiveCalibrationOverlay, {
          latest,
          mode: "webcam",
          headMovement: false,
          quickWebcam: true,
          faceClipped,
          onComplete: accepted,
          onCancel: cancel,
        })
      )
    )
  }
  await show(true)
  expect(host.textContent).toContain("Move back slightly")
  await start()
  for (
    let i = 0;
    i < 200 && !host.textContent?.includes("Retry 5 setup dots");
    i++
  ) {
    const dot = host.querySelector<HTMLElement>(".remote-target")
    const x = parseFloat(dot?.style.left ?? "50") / 100
    await tick(100, null, true, false, 0.5 - (x - 0.03) / 1.1, true)
  }
  expect(host.textContent).toContain("Couldn’t map your gaze to the dots")
  expect(host.textContent).toContain("Move back slightly")
  expect(accepted).not.toHaveBeenCalled()
  await show(false)
  expect(host.textContent).not.toContain("Move back slightly")
  await start()
  for (let i = 0; i < 200 && !accepted.mock.calls.length; i++) {
    await tick(100, null, true, false, 0, true)
  }
  expect(accepted.mock.calls[0]?.[0].model.targetCount).toBe(5)
})

test("target labels distinguish adaptive setup, head hold and independent validation", async () => {
  const capture = recordTargets()
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  try {
    await renderUnified(accepted, true, "webcam", capture.onTargetEvent)
    await start()
    for (let i = 0; i < 350 && capture.events.at(-1)?.phase !== "head"; i++) {
      await tick(100, null, true)
    }
    const visible = capture.events.filter(({ status }) => status === "visible")
    expect(
      visible
        .filter(({ phase }) => phase === "calibration")
        .map(({ targetId }) => targetId)
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    const head = visible.at(-1)!
    expect(head).toMatchObject({
      phase: "head",
      status: "visible",
      targetId: 0,
    })
    expect(head.stageId).not.toBe(visible[0]!.stageId)
    for (let i = 0; i < 800 && !accepted.mock.calls.length; i++) {
      await tick(100, null, true, true)
    }
    await render({
      calibration: accepted.mock.calls[0]![0].model,
      targets: [[0.5, 0.15]],
      autoStart: true,
      onTargetEvent: capture.onTargetEvent,
    })
    expect(capture.events.slice(-2)).toMatchObject([
      { phase: "head", status: "hidden", target: null },
      {
        phase: "validation",
        stageId: "validation",
        status: "visible",
        targetId: 0,
      },
    ])
    expect(capture.events.at(-1)?.target?.[1]).toBeCloseTo(
      0.15 + 5 / window.innerHeight
    )
  } finally {
    capture.restore()
  }
})

test.each(["webcam", "mobile", "ir"] as const)(
  "unified %s capture fits all nine spatial targets before optional validation",
  async (mode) => {
    const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(
      () => {}
    )
    await renderUnified(accepted, false, mode)
    await start()
    for (let frame = 0; frame < 350 && !accepted.mock.calls.length; frame++) {
      await tick(100, null, mode !== "ir", false, 0, true)
      expect(host.textContent).not.toContain("Check accuracy")
    }
    expect(accepted).toHaveBeenCalledTimes(1)
    const result = accepted.mock.calls[0][0]
    const targets = result.samples.filter((_, index) => index % 18 === 0)
    expect(targets.map((sample) => sample.target)).toEqual([
      [0.5, 0.5],
      [0.04, 0.04],
      [0.96, 0.04],
      [0.5, 0.96],
      [0.04, 0.96],
      [0.5, 0.04],
      [0.96, 0.96],
      [0.04, 0.5],
      [0.96, 0.5],
    ])
    expect(result.samples).toHaveLength(162)
    expect(result.model.targetCount).toBe(9)
    expect(result.model.sampleCount).toBe(162)
    expect(result.model.inputKind).toBe(
      mode === "ir" ? undefined : "base-point"
    )
    if (mode !== "ir") expect(result.model.spatialBasis).toBe("affine")
    expect(result.validation).toBeNull()
    expect(result.accuracyVerified).toBe(false)
    expect(result.headMovementLearned).toBe(false)
    await tick(1000, null, mode !== "ir", false, 0, true)
    expect(accepted).toHaveBeenCalledTimes(1)
  }
)

test.each(["webcam", "mobile"] as const)(
  "%s head compensation learns five motion fixations after the spatial targets without claiming accuracy",
  async (mode) => {
    const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(
      () => {}
    )
    await renderUnified(accepted, true, mode)
    await start()
    for (
      let frame = 0;
      frame < 350 && !host.textContent?.includes("Head compensation");
      frame++
    ) {
      await tick(100, null, true)
    }
    expect(host.textContent).toContain("Head compensation")
    expect(host.textContent).toContain(
      "Keep looking at each dot. Gently turn, nod, tilt, slide sideways and lean in/out."
    )
    const headStartedAt = now
    await tick(700, null, true, true)
    for (let frame = 0; frame < 48; frame++) await tick(16, null, true, true)
    expect(accepted).not.toHaveBeenCalled()
    expect(host.querySelector(".is-bursting")).toBeNull()
    while (now - headStartedAt < 5900) await tick(100, null, true, true)
    expect(accepted).not.toHaveBeenCalled()
    expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
      "50%"
    )
    expect(host.querySelector<HTMLElement>(".remote-target")?.style.top).toBe(
      "50%"
    )
    for (let frame = 0; frame < 800 && !accepted.mock.calls.length; frame++)
      await tick(100, null, true, true)
    expect(accepted).toHaveBeenCalledTimes(1)
    const result = accepted.mock.calls[0][0]
    expect(result.model.sampleCount).toBe(162)
    expect(result.model.targetCount).toBe(9)
    expect(result.headMovementLearned).toBe(true)
    expect(result.headCorrectionUpdated).toBe(true)
    expect(result.headSamples.length).toBeGreaterThanOrEqual(5 * 48)
    expect(
      new Set(result.headSamples.map((sample) => sample.target.join(","))).size
    ).toBe(5)
    expect(result.model.headCorrection).toBeDefined()
    expect(result.validation).toBeNull()
    expect(result.accuracyVerified).toBe(false)
    await tick(21000, null, true, true)
    expect(accepted).toHaveBeenCalledTimes(1)
  }
)

test.each([
  "cancel",
  "resize",
  "unmount",
  "service-error",
  "completed",
  "unchanged",
] as const)(
  "a pending webcam head fit handles %s and discards stale replies",
  async (action) => {
    const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(
      () => {}
    )
    let reply: (() => void) | undefined
    declineFit = action === "unchanged"
    deliverFit = (deliver) => {
      reply = deliver
    }
    await renderUnified(accepted, true)
    await start()
    for (
      let n = 0;
      n < 350 && !host.textContent?.includes("Head compensation");
      n++
    )
      await tick(100, null, true)
    for (let n = 0; n < 800 && !reply; n++) await tick(100, null, true, true)
    expect(host.textContent).toContain("Fitting head compensation")
    expect(accepted).not.toHaveBeenCalled()
    expect(reply).toBeDefined()
    const nextAccepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(
      () => {}
    )
    const originalHeight = Object.getOwnPropertyDescriptor(
      window,
      "innerHeight"
    )
    try {
      if (action === "cancel") {
        await act(() =>
          host
            .querySelector<HTMLButtonElement>('[aria-label="Cancel capture"]')!
            .click()
        )
        expect(cancel).toHaveBeenCalledTimes(1)
      } else if (action === "resize") {
        Object.defineProperty(window, "innerHeight", {
          configurable: true,
          value: window.innerHeight + 40,
        })
        await act(() => window.dispatchEvent(new Event("resize")))
        expect(host.textContent).toContain("Viewport changed")
      } else if (action === "unmount") {
        await act(() => root.render(null))
      } else if (action === "service-error") {
        await act(() => failFit())
        expect(host.textContent).toContain(
          "Could not complete server calibration"
        )
      } else {
        await renderUnified(nextAccepted, true)
      }
      await act(() => reply!())
      expect(accepted).not.toHaveBeenCalled()
      expect(nextAccepted).toHaveBeenCalledTimes(
        action === "completed" || action === "unchanged" ? 1 : 0
      )
      if (action === "unchanged") {
        const result = nextAccepted.mock.calls[0]![0]
        expect(result.headCorrectionUpdated).toBe(false)
        expect(result.model).toBe(lastFitRequest!.state.candidate!)
      }
      expect(closeFit).toHaveBeenCalledTimes(1)
    } finally {
      if (originalHeight)
        Object.defineProperty(window, "innerHeight", originalHeight)
      else Reflect.deleteProperty(window, "innerHeight")
    }
  }
)

test("head capture waits for movement, not just enough frames of a stationary face", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted, true, "webcam")
  await start()
  for (
    let frame = 0;
    frame < 350 && !host.textContent?.includes("Head compensation");
    frame++
  ) {
    await tick(100, null, true)
  }
  for (let frame = 0; frame < 150; frame++) await tick(100, null, true)
  expect(accepted).not.toHaveBeenCalled()
  const dot = host.querySelector<HTMLElement>(".remote-target")!
  expect([dot.style.left, dot.style.top]).toEqual(["50%", "50%"])
  expect(host.querySelector(".is-bursting")).toBeNull()
})

test("a later motion-target timeout cannot accept the completed center hold alone", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted, true, "webcam")
  await start()
  for (
    let frame = 0;
    frame < 350 && !host.textContent?.includes("Head compensation");
    frame++
  ) {
    await tick(100, null, true)
  }
  for (
    let frame = 0;
    frame < 160 &&
    host.querySelector<HTMLElement>(".remote-target")?.style.left === "50%";
    frame++
  ) {
    await tick(100, null, true, true)
  }
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "25%"
  )
  await tick(21000, "face-not-found", true)
  expect(accepted).toHaveBeenCalledTimes(1)
  expect(accepted.mock.calls[0]![0].headMovementLearned).toBe(false)
  expect(accepted.mock.calls[0]![0].headSamples.length).toBeGreaterThan(48)
})

test("head compensation keeps all accepted spatial dots and the original viewport across a resize pause", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(window, "innerHeight")
  const height = window.innerHeight
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  try {
    await renderUnified(accepted, true)
    await start()
    for (
      let frame = 0;
      frame < 350 && !host.textContent?.includes("Head compensation");
      frame++
    )
      await tick(100, null, true)
    expect(host.textContent).toContain("Head compensation")
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height - 60,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    for (let frame = 0; frame < 30; frame++) await tick(100, null, true, true)
    expect(host.textContent).toContain("Window size changed")
    expect(accepted).not.toHaveBeenCalled()
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: height,
    })
    await act(async () => window.dispatchEvent(new Event("resize")))
    for (let frame = 0; frame < 800 && !accepted.mock.calls.length; frame++)
      await tick(100, null, true, true)
    expect(accepted).toHaveBeenCalledTimes(1)
    expect(accepted.mock.calls[0][0].viewport.height).toBe(height)
    expect(accepted.mock.calls[0][0].model.sampleCount).toBe(162)
    expect(accepted.mock.calls[0][0].headMovementLearned).toBe(true)
    expect(cancel).not.toHaveBeenCalled()
  } finally {
    if (descriptor) Object.defineProperty(window, "innerHeight", descriptor)
    else Reflect.deleteProperty(window, "innerHeight")
  }
})

test("remote IR follows the same five motion holds and retains the grid when motion cannot be learned", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted, true, "ir")
  await start()
  for (
    let frame = 0;
    frame < 350 && !host.textContent?.includes("Head compensation");
    frame++
  ) {
    await tick(100, null, false, false, 0, true)
  }
  expect(host.textContent).toContain("Head compensation")
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "50%"
  )
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.top).toBe(
    "50%"
  )
  for (let frame = 0; frame < 800 && !accepted.mock.calls.length; frame++) {
    await tick(100, null, false, false, 0, true)
  }
  expect(accepted).toHaveBeenCalledTimes(1)
  const result = accepted.mock.calls[0][0]
  expect(result.model.mode).toBe("ir")
  expect(result.samples).toHaveLength(162)
  expect(result.headSamples.length).toBeGreaterThanOrEqual(48)
  expect(result.headMovementLearned).toBe(false)
  expect(result.validation).toBeNull()
})

test("full-face IR captures five post-head refinement dots before completing setup", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  const capture = recordTargets()
  const refine = () =>
    capture.events.filter(
      (event) =>
        event.stageId.startsWith("refinement:") && event.status === "visible"
    )
  try {
    await renderUnified(accepted, true, "ir", capture.onTargetEvent)
    await start()
    for (
      let frame = 0;
      frame < 350 && !host.textContent?.includes("Head compensation");
      frame++
    ) {
      await tick(100, null, false, false, 0, "full-face-ir")
    }
    expect(host.textContent).toContain("Head compensation")
    for (let frame = 0; frame < 800 && !refine().length; frame++) {
      await tick(100, null, false, true, 0, "full-face-ir")
    }
    expect(host.textContent).toContain("Refine gaze")
    expect(host.textContent).toContain(
      "Follow these dots once more after moving your head."
    )
    expect(accepted).not.toHaveBeenCalled()
    for (let frame = 0; frame < 200 && refine().length < 5; frame++) {
      await tick(100, null, false, false, 0, "full-face-ir")
    }
    const dots = refine()
    expect(dots.map((event) => event.targetId)).toEqual([0, 1, 2, 3, 4])
    expect(dots.every((event) => event.phase === "calibration")).toBe(true)
    expect(new Set(dots.map((event) => event.stageId)).size).toBe(1)
    expect(accepted).not.toHaveBeenCalled()
    for (let frame = 0; frame < 35 && !accepted.mock.calls.length; frame++) {
      await tick(100, null, false, false, 0, "full-face-ir")
    }
    expect(accepted).toHaveBeenCalledTimes(1)
    const result = accepted.mock.calls[0]![0]
    expect(result).toMatchObject({
      model: { inputKind: "binocular-perspective" },
      validation: null,
      accuracyVerified: false,
    })
    await render({
      calibration: result.model,
      autoStart: true,
      onTargetEvent: capture.onTargetEvent,
    })
    expect(capture.events.at(-1)).toMatchObject({
      phase: "validation",
      stageId: "validation",
      status: "visible",
      targetId: 0,
    })
  } finally {
    capture.restore()
  }
})

test.each([null, "face-not-found"])(
  "unsuccessful head learning completes with the spatial model and no repeat or retry trap: %p",
  async (reason) => {
    const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(
      () => {}
    )
    await renderUnified(accepted, true, "mobile")
    await start()
    for (
      let frame = 0;
      frame < 350 && !host.textContent?.includes("Head compensation");
      frame++
    )
      await tick(100, null, true)
    expect(host.textContent).toContain("Head compensation")
    for (let frame = 0; frame < 800 && !accepted.mock.calls.length; frame++)
      await tick(100, reason, true)
    expect(accepted).toHaveBeenCalledTimes(1)
    const result = accepted.mock.calls[0][0]
    expect(result.headMovementLearned).toBe(false)
    expect(result.model.headCorrection).toBeUndefined()
    expect(result.model.sampleCount).toBe(162)
    expect(result.model.targetCount).toBe(9)
    expect(result.validation).toBeNull()
    expect(result.accuracyVerified).toBe(false)
    expect(host.querySelector('[aria-label="Retry capture"]')).toBeNull()
    await tick(30000, reason, true)
    expect(accepted).toHaveBeenCalledTimes(1)
  }
)

test("legacy RGB features remain usable through the unified nine-point capture", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted)
  await start()
  for (let frame = 0; frame < 350 && !accepted.mock.calls.length; frame++)
    await tick(100, null, false, false, 0, true)
  expect(accepted).toHaveBeenCalledTimes(1)
  expect(accepted.mock.calls[0][0].model.inputKind).toBeUndefined()
  expect(accepted.mock.calls[0][0].model.targetCount).toBe(9)
  expect(accepted.mock.calls[0][0].validation).toBeNull()
})

test("an unchanged eye axis pauses the current dot before it can contaminate the mapping", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted)
  await start()
  for (
    let frame = 0;
    frame < 350 && host.querySelector(".remote-target");
    frame++
  ) {
    const dot = host.querySelector<HTMLElement>(".remote-target")!
    const x = parseFloat(dot.style.left) / 100
    await tick(100, null, true, false, 0.5 - (x - 0.03) / 1.1)
  }
  expect(accepted).not.toHaveBeenCalled()
  expect(host.textContent).toContain("Not enough samples")
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "4%"
  )
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.top).toBe(
    "4%"
  )
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Retry capture"]')!
      .click()
  )
  expect(host.querySelector(".remote-target")).not.toBeNull()
  expect(host.querySelector(".eye-calibration-start")).toBeNull()
  for (let frame = 0; frame < 350 && !accepted.mock.calls.length; frame++)
    await tick(100, null, true)
  expect(accepted).toHaveBeenCalledTimes(1)
  expect(accepted.mock.calls[0][0].model.sampleCount).toBe(162)
  expect(accepted.mock.calls[0][0].validation).toBeNull()
})

test("fast cameras cannot finish a spatial hold from 18 rushed frames", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted)
  await start()
  await tick(700, null, true)
  for (let frame = 0; frame < 18; frame++) await tick(16, null, true)
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "50%"
  )
  expect(host.querySelector(".is-bursting")).toBeNull()
  for (let frame = 0; frame < 22; frame++) await tick(16, null, true)
  await tick(300, null, true)
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "4%"
  )
  expect(accepted).not.toHaveBeenCalled()
})

test("a missing spatial location retries its hold without repeating previously accepted dots", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted)
  await start()
  for (
    let frame = 0;
    frame < 1000 && !host.querySelector('[aria-label="Retry capture"]');
    frame++
  ) {
    const dot = host.querySelector<HTMLElement>(".remote-target")!
    const missing = dot.style.left === "96%" && dot.style.top === "4%"
    await tick(100, null, true, false, 0, false, missing)
  }
  expect(host.querySelector('[aria-label="Retry capture"]')).not.toBeNull()
  expect(accepted).not.toHaveBeenCalled()
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Retry capture"]')!
      .click()
  )
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.left).toBe(
    "96%"
  )
  expect(host.querySelector<HTMLElement>(".remote-target")?.style.top).toBe(
    "4%"
  )
  for (let frame = 0; frame < 350 && !accepted.mock.calls.length; frame++)
    await tick(100, null, true)
  expect(accepted).toHaveBeenCalledTimes(1)
  expect(accepted.mock.calls[0][0].model.sampleCount).toBe(162)
  expect(accepted.mock.calls[0][0].validation).toBeNull()
})

test.each([
  { mode: "webcam", fps: 3 },
  { mode: "webcam", fps: 7 },
  { mode: "mobile", fps: 3 },
  { mode: "mobile", fps: 7 },
  { mode: "ir", fps: 3 },
  { mode: "ir", fps: 7 },
] as const)(
  "nine-point %p capture completes with unique slow-camera frames",
  async ({ mode, fps }) => {
    const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(
      () => {}
    )
    await renderUnified(accepted, false, mode)
    await start()
    for (let frame = 0; frame < 450 && !accepted.mock.calls.length; frame++)
      await tick(1000 / fps, null, mode !== "ir", false, 0, mode === "ir")
    expect(accepted).toHaveBeenCalledTimes(1)
    expect(accepted.mock.calls[0][0].model.sampleCount).toBe(162)
    expect(accepted.mock.calls[0][0].validation).toBeNull()
  }
)

test("independent checks finish with missing readings instead of trapping the user on a dot", async () => {
  const accepted = mock<AdaptiveCalibrationOverlayProps["onComplete"]>(() => {})
  await renderUnified(accepted)
  await start()
  for (let frame = 0; frame < 350 && !accepted.mock.calls.length; frame++) {
    await tick(100, null, true)
  }
  expect(accepted).toHaveBeenCalledTimes(1)
  latest.current = null
  await act(async () =>
    root.render(
      createElement(RemoteCalibrationOverlay, {
        latest,
        calibration: accepted.mock.calls[0][0].model,
        targets: [
          [0.5, 0.15],
          [0.85, 0.5],
        ],
        autoStart: true,
        onComplete: complete,
        onCancel: cancel,
      })
    )
  )
  for (let frame = 0; frame < 220 && !complete.mock.calls.length; frame++) {
    now += 100
    const queued = [...frames.values()]
    frames.clear()
    await act(async () => queued.forEach((callback) => callback(now)))
  }
  expect(complete).toHaveBeenCalledTimes(1)
  expect(complete.mock.calls[0][0]).toHaveLength(0)
  const attempts = complete.mock.calls[0][2]!
  expect(new Set(attempts.map((sample) => sample.targetId)).size).toBe(2)
  expect(attempts.every((sample) => sample.observation.feature === null)).toBe(
    true
  )
  expect(host.querySelector('[aria-label="Retry capture"]')).toBeNull()
})

test("screen and remote setup sample near the perimeter instead of leaving a large border unmeasured", async () => {
  const screen =
    await import("../../apps/web/src/features/eye-tracking/calibration")
  const remote =
    await import("../../../backend/src/tracking/algorithm/calibration")
  for (const targets of [
    screen.CALIBRATION_TARGETS,
    remote.CALIBRATION_TARGETS,
  ]) {
    expect(targets).toHaveLength(9)
    expect(targets[0]).toEqual([0.5, 0.5])
    for (const axis of [0, 1]) {
      const values = targets.map((target) => target[axis]!)
      expect(Math.min(...values)).toBeLessThanOrEqual(0.04)
      expect(Math.max(...values)).toBeGreaterThanOrEqual(0.96)
    }
  }
})

test("delayed validation frames are not mistaken for missing camera readings", async () => {
  await render({
    autoStart: true,
    calibration: { mode: "webcam" } as NonNullable<
      RemoteCalibrationOverlayProps["calibration"]
    >,
    targets: [[0.5, 0.5]],
  })
  for (let frame = 0; frame < 70 && !complete.mock.calls.length; frame++) {
    await tick(50, null, true, false, 0, false, false, 380)
    for (let i = 0; i < 3; i++) {
      now += 50
      const queued = [...frames.values()]
      frames.clear()
      await act(async () => queued.forEach((callback) => callback(now)))
    }
  }
  const [samples, , attempts] = complete.mock.calls[0]!
  expect(samples).toHaveLength(18)
  expect(attempts).toEqual(samples)
})

test("a disconnected required validation retries just the interrupted dot", async () => {
  await render({
    autoStart: true,
    requiredValidation: true,
    waitingMessage: "Tracking disconnected · reconnecting",
    calibration: { mode: "webcam" } as NonNullable<
      RemoteCalibrationOverlayProps["calibration"]
    >,
    targets: [
      [0.2, 0.5],
      [0.8, 0.5],
    ],
  })
  for (let i = 0; i < 29; i++) await tick(100)
  latest.current = null
  for (const delay of [1000, 9000]) {
    now += delay
    const queued = [...frames.values()]
    frames.clear()
    await act(async () => queued.forEach((callback) => callback(now)))
    if (delay === 1000)
      expect(host.textContent).toContain("Tracking disconnected")
  }
  expect(complete).not.toHaveBeenCalled()
  const retry = host.querySelector<HTMLButtonElement>(
    '[aria-label="Retry capture"]'
  )
  expect(retry).not.toBeNull()
  await act(async () => retry!.click())
  for (let i = 0; i < 40 && !complete.mock.calls.length; i++) await tick(100)
  const [samples, , attempts] = complete.mock.calls[0]!
  expect(samples).toHaveLength(36)
  expect(attempts).toEqual(samples)
})

test("required webcam validation can collect a slow but continuous stream of delayed replies", async () => {
  await render({
    autoStart: true,
    requiredValidation: true,
    calibration: { mode: "webcam" } as NonNullable<
      RemoteCalibrationOverlayProps["calibration"]
    >,
    targets: [[0.5, 0.5]],
  })
  for (let frame = 0; frame < 28 && !complete.mock.calls.length; frame++) {
    await tick(460, null, true, false, 0, false, false, 640)
  }
  expect(complete).toHaveBeenCalledTimes(1)
  const samples = complete.mock.calls[0][0]
  expect(samples).toHaveLength(18)
  expect(new Set(samples.map((s) => s.observation.timestamp)).size).toBe(18)
})

test("required validation resumes the same dot after a connection outage", async () => {
  await render({
    autoStart: true,
    requiredValidation: true,
    calibration: { mode: "webcam" } as NonNullable<
      RemoteCalibrationOverlayProps["calibration"]
    >,
    targets: [[0.5, 0.5]],
  })
  await tick(9200, "face-not-found")
  expect(host.querySelector('[aria-label="Retry capture"]')).not.toBeNull()
  for (let i = 0; i < 32 && !complete.mock.calls.length; i++) await tick(100)
  expect(complete).toHaveBeenCalledTimes(1)
  expect(complete.mock.calls[0][0]).toHaveLength(18)
})
