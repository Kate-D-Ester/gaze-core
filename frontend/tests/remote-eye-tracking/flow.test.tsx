import { serverCalibration } from "../../apps/web/src/features/remote-eye-tracking/server-calibration"
import * as live from "../../apps/web/src/features/remote-eye-tracking/use-server-point"
import {
  remoteTrackingPoint,
  WebcamPrediction,
  predictRemoteGazeWithoutHeadCorrection,
} from "../../../backend/src/tracking/algorithm/calibration"
import { expect, spyOn, test } from "bun:test"
import {
  buildRgbFeatures,
  inspectRgbFace,
} from "../../apps/web/src/features/remote-eye-tracking/rgb-features"
import {
  finishAdaptiveCapture,
  REMOTE_HEAD_HOLD,
} from "../../../backend/src/tracking/algorithm/adaptive-calibration"
import {
  REMOTE_HEAD_TARGETS,
  scoreHeadMovementCheck,
  scoreFreeMotion,
  fitWebcamTurn,
} from "../../../backend/src/tracking/algorithm/head-motion-calibration"
import {
  SCREEN_CAPTURE_SETTLE_MS,
  SCREEN_TARGET_POP_MS,
  SCREEN_TARGET_TIMEOUT_MS,
} from "../../apps/web/src/features/tracking-calibration/screen-calibration-protocol"
import { face } from "./face-fixture"
import { RemoteCaptureRecorder } from "../../apps/web/src/features/remote-eye-tracking/live-trace"
import type { RemoteCaptureSnapshot } from "../../apps/web/src/features/remote-eye-tracking/live-trace.types"
import {
  readCalibrationProfiles,
  saveCalibrationProfile,
} from "../../apps/web/src/features/tracking-calibration/calibration-profiles"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import type {
  CalibrationSample,
  RemoteObservation,
  RemoteRequest,
} from "../../apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types"
if (typeof document === "undefined") GlobalRegistrator.register()
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const React = await import("../../apps/web/node_modules/react")
const { act, createElement } = React
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { configurePreview, preview } =
  await import("../../apps/web/src/features/remote-eye-tracking/preview")
const { webExperiences } =
  await import("../../apps/web/src/features/web-experiences")
const { RemoteEyeTrackingPage } =
  await import("../../apps/web/src/screens/remote-eye-tracking-page")

const TICK_MS = 100
const HEAD_MOTION_FRAMES =
  REMOTE_HEAD_TARGETS.length *
    Math.ceil(
      (SCREEN_CAPTURE_SETTLE_MS +
        REMOTE_HEAD_HOLD.minimumDurationMs +
        SCREEN_TARGET_POP_MS) /
        TICK_MS
    ) +
  20
const STATIONARY_HEAD_FRAMES = Math.ceil(SCREEN_TARGET_TIMEOUT_MS / TICK_MS) + 2

function captureBoundary() {
  // The browser recorder and archive have separate tests. Drive the same
  // subscription API here without a real camera encoder in Happy DOM.
  function publish(
    recorder: RemoteCaptureRecorder,
    patch: Partial<RemoteCaptureSnapshot>
  ) {
    Reflect.apply(Reflect.get(recorder, "publish"), recorder, [patch])
  }
  const prototype = RemoteCaptureRecorder.prototype
  const stops: Parameters<RemoteCaptureRecorder["stop"]>[] = []
  const targets: Parameters<RemoteCaptureRecorder["target"]>[0][] = []
  let observations = 0
  const start = spyOn(prototype, "start").mockImplementation(function (
    this: RemoteCaptureRecorder
  ) {
    publish(this, { status: "recording" })
  })
  const stop = spyOn(prototype, "stop").mockImplementation(async function (
    this: RemoteCaptureRecorder,
    ...args
  ) {
    if (this.getSnapshot().status !== "recording") return
    stops.push(args)
    publish(this, { status: "finalizing" })
    await Promise.resolve()
    publish(this, { status: "ready", frameCount: 123, byteSize: 456 })
  })
  const target = spyOn(prototype, "target").mockImplementation(function (
    this: RemoteCaptureRecorder,
    event
  ) {
    if (this.getSnapshot().status === "recording") targets.push(event)
  })
  const observe = spyOn(prototype, "observe").mockImplementation(function (
    this: RemoteCaptureRecorder
  ) {
    if (this.getSnapshot().status === "recording") observations++
  })
  const archive = spyOn(prototype, "archive").mockResolvedValue(
    new Blob(["test bundle"], { type: "application/zip" })
  )
  const clear = spyOn(prototype, "clear")
  return {
    start,
    stops,
    targets,
    get observationCount() {
      return observations
    },
    archive,
    clear,
    restore: () => {
      for (const method of [start, stop, target, observe, archive, clear]) {
        method.mockRestore()
      }
    },
  }
}

test.each([
  [false, "fixture-webcam", "Webcam-based eye tracker"],
  [true, "fixture-desktop", "Webcam-based eye tracker"],
  [true, "fixture-webcam", "Webcam-based eye tracker"],
  [false, "", "Webcam-based eye tracker"],
  [true, "", "Webcam-based eye tracker"],
  [false, "fixture-ir", "IR webcam-based eye tracker"],
  [true, "fixture-mobile", "Mobile eye tracker"],
  [true, "fixture-mobile-profile", "Mobile eye tracker"],
  [true, "fixture-webcam-recording", "Webcam-based eye tracker"],
  [false, "fixture-ir-partial", "IR webcam-based eye tracker", false, true],
  [false, "fixture-ir-refinement", "IR webcam-based eye tracker", true],
] as const)(
  "unified capture, independent accuracy, and resize recovery (network readings: %p, camera identity: %p)",
  async (
    networkReadings,
    cameraId,
    modeTitle,
    includeHeadMovement = false,
    partialIrPupils = false
  ) => {
    const desktop = cameraId === "fixture-desktop"
    const previousPreview = preview()
    const mobile = modeTitle === "Mobile eye tracker"
    const fiveDotSetup = mobile || modeTitle === "Webcam-based eye tracker"
    const cameraPosition = mobile ? "left-center" : "top-center"
    const reloadProfile =
      networkReadings &&
      (cameraId === "fixture-webcam" || cameraId === "fixture-mobile-profile")
    const cancelValidationPrompt = cameraId === "fixture-ir"
    const irRefinement = cameraId === "fixture-ir-refinement"
    const recordingMode =
      cameraId === "fixture-ir"
        ? "ir"
        : cameraId === "fixture-mobile"
          ? "mobile"
          : cameraId === "fixture-webcam-recording"
            ? "webcam"
            : null
    // Deterministic test double for the authenticated service. Production clients
    // never import the reference predictor or fit a model.
    const fit = spyOn(serverCalibration, "fit").mockImplementation(
      async ({ state, samples, viewport, attempts }) =>
        finishAdaptiveCapture(state, samples, viewport, attempts)
    )
    const movement = spyOn(serverCalibration, "movement").mockImplementation(
      async (task, readings, viewport, project) =>
        typeof task === "string"
          ? scoreHeadMovementCheck(task, readings, viewport, project)
          : fitWebcamTurn(
              scoreFreeMotion(readings, viewport, (o) =>
                o ? project(o) : null
              ),
              task
            )
    )
    const connection = spyOn(live, "useServerPoint").mockImplementation(
      (model, observation, epoch, display) => {
        const predictor = React.useMemo(
          () => model && new WebcamPrediction(model),
          [model]
        )
        return React.useMemo(() => {
          const point = predictor?.predict(observation, epoch) ?? null
          return {
            status: "Connected",
            reading:
              model && observation
                ? {
                    model,
                    maxAgeMs: 350,
                    epoch,
                    point,
                    display,
                    calibrated: display
                      ? remoteTrackingPoint(
                          point,
                          display.alignment,
                          display.offset,
                          model,
                          observation
                        )
                      : point,
                    observation: Object.assign(
                      { ...observation },
                      { servicePoint: point }
                    ),
                    before: predictRemoteGazeWithoutHeadCorrection(
                      model,
                      observation
                    ),
                  }
                : null,
          }
        }, [model, predictor, observation, epoch, display])
      }
    )
    const recorder = captureBoundary()
    const originalBounds = HTMLElement.prototype.getBoundingClientRect
    const targetBounds = recordingMode
      ? spyOn(
          HTMLElement.prototype,
          "getBoundingClientRect"
        ).mockImplementation(function (this: HTMLElement) {
          if (!this.classList.contains("remote-target")) {
            return originalBounds.call(this)
          }
          const x = (parseFloat(this.style.left) / 100) * window.innerWidth
          const y = (parseFloat(this.style.top) / 100) * window.innerHeight
          return new DOMRect(x - 14, y - 14, 28, 28)
        })
      : null
    const orientationDescriptor = Object.getOwnPropertyDescriptor(
      window.screen,
      "orientation"
    )
    const rotation = Object.assign(new EventTarget(), { angle: 90 })
    if (mobile) {
      Object.defineProperty(window.screen, "orientation", {
        configurable: true,
        value: rotation,
      })
    }
    window.localStorage.clear()
    let clock = 100,
      id = 0,
      stopped = 0,
      ended: (() => void) | undefined
    let missingBasePoint = false
    let restingYaw = 0
    let movedOutsideCheckedPose = false
    let outsideTrainingPose = false
    const quarterBias = [
      [0, 0],
      [0, 0],
    ]
    let noisyCenter = false
    let centerBias = 0
    let centerSteadiesAt = 0
    let areaSteadiesAt = 0
    let lookAsideWhenCenterFinishes = false
    let verticalDrift = 0
    let gazeError = 0
    let missingEyes = false
    let eyeLossReason = "face-not-found"
    let collectHeadMotion = true
    let observedFrames = 0
    let injectPartialPupils = partialIrPupils
    let irPosture = 0
    const frames = new Map<number, FrameRequestCallback>()
    const originalNow = performance.now
    const originalRequest = globalThis.requestAnimationFrame,
      originalCancel = globalThis.cancelAnimationFrame
    const originalWorker = globalThis.Worker,
      originalCapture = globalThis.createImageBitmap
    const mediaDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "mediaDevices"
    )
    const secureDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "isSecureContext"
    )
    const originalPlay = HTMLVideoElement.prototype.play,
      originalPause = HTMLVideoElement.prototype.pause
    const sourceDescriptor = Object.getOwnPropertyDescriptor(
      HTMLVideoElement.prototype,
      "srcObject"
    )
    const timeDescriptor = Object.getOwnPropertyDescriptor(
      HTMLVideoElement.prototype,
      "currentTime"
    )
    const widthDescriptor = Object.getOwnPropertyDescriptor(
      HTMLVideoElement.prototype,
      "videoWidth"
    )
    const readyDescriptor = Object.getOwnPropertyDescriptor(
      HTMLVideoElement.prototype,
      "readyState"
    )
    const host = document.createElement("div")
    document.body.append(host)
    const root = createRoot(host)
    const buttons = () => [...host.querySelectorAll("button")]
    const click = async (text: string) =>
      act(async () => {
        const capture = host.querySelector(".remote-calibration")
        const availableButtons = capture
          ? [...capture.querySelectorAll("button")]
          : buttons()
        const button = availableButtons.find((b) =>
          (b.getAttribute("aria-label") ?? b.textContent)?.includes(text)
        )
        expect(button).toBeDefined()
        expect(button!.disabled).toBe(false)
        button!.click()
      })
    const chooseResult = async (name: string) =>
      act(async () => {
        const tab = buttons().find(
          (b) =>
            b.closest('[aria-label="Results view"]') && b.textContent === name
        )
        expect(tab).toBeDefined()
        tab!.click()
      })
    const exportResult = async () => {
      const exported: Blob[] = []
      const download = spyOn(URL, "createObjectURL").mockImplementation(
        (blob) => {
          exported.push(blob as Blob)
          return "blob:head-calibration-diagnostic"
        }
      )
      const anchorClick = spyOn(
        HTMLAnchorElement.prototype,
        "click"
      ).mockImplementation(() => {})
      try {
        await click("Export results")
        return JSON.parse(await exported[0]!.text())
      } finally {
        download.mockRestore()
        anchorClick.mockRestore()
      }
    }
    const correctGazeAt = async (clientX: number) => {
      const rectangle = spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect"
      ).mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        bottom: window.innerHeight,
        right: window.innerWidth,
        width: window.innerWidth,
        height: window.innerHeight,
        toJSON() {},
      })
      try {
        await act(async () =>
          host
            .querySelector('[aria-label="Click the target to correct gaze"]')!
            .dispatchEvent(
              new PointerEvent("pointerdown", {
                bubbles: true,
                button: 0,
                clientX,
                clientY: window.innerHeight / 2,
              })
            )
        )
      } finally {
        rectangle.mockRestore()
      }
    }
    try {
      performance.now = () => clock
      globalThis.requestAnimationFrame = (callback) => {
        frames.set(++id, callback)
        return id
      }
      globalThis.cancelAnimationFrame = (value) => {
        frames.delete(value)
      }
      Object.defineProperty(globalThis, "isSecureContext", {
        configurable: true,
        value: true,
      })
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => ({
            getTracks: () => [{ stop: () => stopped++ }],
            getVideoTracks: () => [
              {
                getSettings: () => ({ deviceId: cameraId }),
                addEventListener: (_event: string, cb: () => void) => {
                  ended = cb
                },
              },
            ],
          }),
          enumerateDevices: async () => [],
        },
      })
      Object.defineProperty(HTMLVideoElement.prototype, "srcObject", {
        configurable: true,
        writable: true,
        value: null,
      })
      HTMLVideoElement.prototype.play = async () => {}
      HTMLVideoElement.prototype.pause = () => {}
      Object.defineProperty(HTMLVideoElement.prototype, "currentTime", {
        configurable: true,
        get: () => clock / 1000,
      })
      Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", {
        configurable: true,
        get: () => 640,
      })
      Object.defineProperty(HTMLVideoElement.prototype, "readyState", {
        configurable: true,
        get: () => 4,
      })
      globalThis.createImageBitmap = (async () => ({
        close: () => {},
      })) as typeof createImageBitmap
      const makeObservation = (): RemoteObservation => {
        observedFrames++
        const dot = host.querySelector<HTMLDivElement>(".remote-target")
        const target = dot
          ? [parseFloat(dot.style.left) / 100, parseFloat(dot.style.top) / 100]
          : [0.5, 0.5]
        if (target[0] === 0.5 && target[1] === 0.5) {
          target[1] += centerBias
        }
        const areaBias =
          target[0] === 0.5 || target[1] === 0.5
            ? 0
            : quarterBias[Number(target[1]! > 0.5)]![Number(target[0]! > 0.5)]!
        if (
          (noisyCenter || clock < centerSteadiesAt) &&
          dot &&
          target[0] === 0.5 &&
          target[1] === 0.5
        )
          target[1] += observedFrames % 2 ? 0.1 : -0.1
        if (dot && clock < areaSteadiesAt && target[0] !== 0.5)
          target[1] += observedFrames % 2 ? 0.14 : -0.14
        if (
          lookAsideWhenCenterFinishes &&
          (!dot || dot.querySelector(".eye-calibration-stimulus.is-bursting"))
        ) {
          target[0] = 0.75
        }
        target[1] = target[1]! + verticalDrift
        const movingHead =
          !irRefinement &&
          collectHeadMotion &&
          host
            .querySelector(".remote-calibration")
            ?.textContent?.includes("Head compensation")
        const phase = clock / 500
        const head = movingHead
          ? Math.sin(phase) * 0.08
          : movedOutsideCheckedPose
            ? 0.045
            : 0
        const pose = {
          kind: "face" as const,
          yaw: outsideTrainingPose ? 0.3 : head + restingYaw,
          pitch: movingHead ? 0.05 * Math.cos(phase) : 0,
          roll: movingHead ? 0.05 * Math.sin(2 * phase) : 0,
          x: 0.5 + (movingHead ? 0.055 * Math.cos(2 * phase) : head),
          y: 0.5 + (movingHead ? 0.035 * Math.sin(3 * phase) : 0),
          scale: 0.2 * Math.exp(movingHead ? 0.07 * Math.cos(3 * phase) : 0),
        }
        const basePoint: [number, number] | null =
          networkReadings && !missingBasePoint
            ? [
                (target[0]! + gazeError + areaBias - 0.03 - 0.25 * head) / 1.1,
                (target[1]! + 0.02) / 0.9,
              ]
            : !networkReadings
              ? [target[0]! + gazeError + areaBias - 0.25 * head, target[1]!]
              : null
        let feature = [
          (target[0]! + gazeError + areaBias - 0.5 - 0.25 * head) / 0.5,
          (target[1]! - 0.5) / 0.5,
          head,
        ]
        if (networkReadings) {
          const geometry = inspectRgbFace(face(), 640, 480)
          if (!geometry.valid) throw new Error(geometry.reason)
          geometry.pose = pose
          geometry.irisOffsets = [
            (target[0]! + gazeError + areaBias - 0.5 - 0.25 * head) * 0.1,
            (target[1]! - 0.5) * 0.1,
            (target[0]! + gazeError + areaBias - 0.5 - 0.25 * head) * 0.1,
            (target[1]! - 0.5) * 0.1,
          ]
          feature =
            buildRgbFeatures(
              modeTitle.includes("Mobile") ? "mobile" : "webcam",
              geometry,
              basePoint
            ) ?? []
        }
        const observation: RemoteObservation = {
          timestamp: clock,
          width: 640,
          height: 480,
          quality: missingEyes ? 0 : 0.9,
          reason: missingEyes ? eyeLossReason : null,
          feature: missingEyes && reloadProfile ? [] : feature,
          pose,
          eyes: [],
          faceBox: null,
          basePoint,
          cameraOcularOffsets: modeTitle.includes("IR")
            ? [
                0.5 - target[0]!,
                target[1]! - 0.5,
                0.5 - target[0]!,
                target[1]! - 0.5,
              ]
            : undefined,
          baseModelVersion:
            networkReadings || fiveDotSetup ? "blazegaze-v1" : undefined,
          method: "Simulated processor boundary",
          webcamDirectionError:
            recordingMode === "webcam" || recordingMode === "mobile"
              ? "Fixture model unavailable"
              : undefined,
          processingMs: 1,
        }
        if (irRefinement) {
          if (irPosture === 0 && host.textContent?.includes("Refine gaze")) {
            irPosture = 1
          }
          const poseX = irPosture === 1 ? 0.04 : 0
          const poseY = irPosture === 2 ? 0.04 : 0
          const x = (target[0]! + gazeError + areaBias - 0.5) * 0.2 + poseX
          const y = (target[1]! - 0.5) * 0.2 + poseY
          observation.pose = { ...pose, x: 0.5 + poseX, y: 0.5 + poseY }
          observation.cameraOcularOffsets = [x, y, x, y]
          observation.featureVersion = "ir-camera-axes-v2"
          observation.feature = [
            x,
            y,
            x,
            y,
            x,
            y,
            x,
            y,
            0,
            0,
            0,
            poseX,
            poseY,
            Math.log(pose.scale),
          ]
        }
        if (injectPartialPupils && dot && observedFrames % 5 === 0) {
          observation.feature = null
          observation.quality = 0
          observation.reason =
            "Pupil not clear. Move closer or adjust IR lighting."
          observation.eyes = [{ center: [100, 100], radius: 6 }]
          observation.eyeRegions = [
            { x: 70, y: 80, width: 60, height: 40 },
            { x: 170, y: 80, width: 60, height: 40 },
          ]
          observation.vectors = {
            coordinateSpace: "camera-image-x-right-y-down-z-toward-camera",
            face: null,
            leftEye: null,
            rightEye: {
              side: "right",
              source: "ir-pupil",
              origin: [100, 100],
              center: [100, 100],
              eyeWidth: 50,
              local: [0, 0],
              camera: [0, 0],
            },
          }
        }
        return observation
      }
      class TestWorker {
        onmessage: ((event: MessageEvent) => void) | null = null
        onerror = null
        postMessage(request: RemoteRequest) {
          queueMicrotask(() =>
            this.onmessage?.({
              data:
                request.type === "init"
                  ? { type: "ready", method: "test" }
                  : { type: "result", observation: makeObservation() },
            } as MessageEvent)
          )
        }
        terminate() {
          this.onmessage = null
        }
      }
      globalThis.Worker = TestWorker as unknown as typeof Worker
      const advanceFrame = async () => {
        clock += TICK_MS
        const queued = [...frames]
        frames.clear()
        for (const [, cb] of queued) cb(clock)
        await Promise.resolve()
      }
      const tick = () => act(advanceFrame)
      if (desktop) {
        configurePreview({
          desktop: true,
          endpoint: "http://localhost:4000",
          ticket: async () => "fixture",
        })
      }
      await act(async () =>
        root.render(
          createElement(RemoteEyeTrackingPage, { experiences: webExperiences })
        )
      )
      if (!desktop) {
        await click(modeTitle as string)
        await click("Start camera")
        await tick()
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Calibration"
        )
        expect(host.querySelector(".remote-steps")?.textContent).not.toContain(
          "Position"
        )
        const cameraStep = host.querySelector<HTMLButtonElement>(
          '.remote-steps button[aria-label="2. Camera"]'
        )
        expect(cameraStep).not.toBeNull()
        await act(async () => cameraStep!.click())
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Camera"
        )
        await click("Continue to calibration")
        await act(async () => {
          host
            .querySelector<HTMLButtonElement>(
              '.remote-page-heading button[aria-label="Previous step"]'
            )!
            .click()
        })
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Camera"
        )
        expect(stopped).toBe(0)
        await click("Back to camera choices")
        expect(host.querySelectorAll(".remote-mode-card")).toHaveLength(3)
        expect(stopped).toBe(1)
        await click(modeTitle as string)
      }
      await click("Start camera")
      await tick()
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Calibration"
      )
      const headMovementOption = host.querySelector<HTMLInputElement>(
        'input[aria-label="Include head movement"]'
      )
      if (fiveDotSetup) {
        expect(host.textContent).not.toContain("Full 9-dot setup")
        expect(headMovementOption).toBeNull()
        const placement = host.querySelector<HTMLSelectElement>(
          `[aria-label="${mobile ? "Selfie camera position" : "Webcam position"}"]`
        )
        expect(placement?.value).toBe("unspecified")
        if (recordingMode === "webcam" || recordingMode === "mobile") {
          expect(host.textContent).toContain("Gaze-direction model unavailable")
          placement!.value = cameraPosition
          await act(async () =>
            placement!.dispatchEvent(new Event("change", { bubbles: true }))
          )
          const tilt = host.querySelector<HTMLSelectElement>(
            `[aria-label="${mobile ? "Phone tilt" : "Webcam tilt"}"]`
          )!
          tilt.value = "aligned"
          await act(async () =>
            tilt.dispatchEvent(new Event("change", { bubbles: true }))
          )
        }
      } else {
        expect(headMovementOption?.checked).toBe(true)
      }
      const recordingOption = host.querySelector<HTMLInputElement>(
        'input[aria-label="Record calibration for download"]'
      )
      expect(recordingOption?.checked).toBe(false)
      if (recordingMode) {
        await act(async () => recordingOption!.click())
        expect(recordingOption?.checked).toBe(true)
        expect(recorder.start).not.toHaveBeenCalled()
      }
      expect(
        host.querySelector('input[aria-label="Adaptive calibration"]')
      ).toBeNull()
      if (headMovementOption && !includeHeadMovement)
        await act(async () => headMovementOption.click())
      if (networkReadings) {
        missingBasePoint = true
        await tick()
        const pendingStart = buttons().find(
          (button) => button.getAttribute("aria-label") === "Start calibration"
        )
        expect(pendingStart).toBeDefined()
        expect(pendingStart!.disabled).toBe(true)
        missingBasePoint = false
        await tick()
      }
      await click("Start calibration")
      if (recordingMode) {
        expect(recorder.start).toHaveBeenCalledTimes(1)
        expect(recorder.start.mock.calls[0]![0]).toBeInstanceOf(
          HTMLVideoElement
        )
        expect(recorder.start.mock.calls[0]![1]).toMatchObject({
          mode: recordingMode,
          ...(fiveDotSetup && {
            webcamPlacement: { position: cameraPosition, tilt: "aligned" },
          }),
        })
      } else {
        expect(recorder.start).not.toHaveBeenCalled()
      }
      await click("Start calibration")
      await act(async () => window.dispatchEvent(new Event("resize")))
      expect(host.querySelector(".remote-calibration")).not.toBeNull()
      if (cameraId === "fixture-mobile-profile") {
        const hidden = Object.getOwnPropertyDescriptor(document, "hidden")
        const setHidden = async (value: boolean) => {
          Object.defineProperty(document, "hidden", {
            configurable: true,
            value,
          })
          await act(async () =>
            document.dispatchEvent(new Event("visibilitychange"))
          )
        }
        try {
          await setHidden(true)
          expect(host.querySelector(".remote-calibration")).not.toBeNull()
          rotation.angle = 270
          await setHidden(false)
          expect(host.querySelector(".remote-calibration")).toBeNull()
          expect(host.textContent).toContain("Phone rotation changed")
          rotation.angle = 90
          await act(async () => rotation.dispatchEvent(new Event("change")))
          await tick()
          await click("Start calibration")
          await click("Start calibration")
        } finally {
          if (hidden) Object.defineProperty(document, "hidden", hidden)
          else Reflect.deleteProperty(document, "hidden")
        }
      }
      let validationPromptShown = false
      let canceledValidationPrompt = false
      for (
        let i = 0;
        i < 650 + HEAD_MOTION_FRAMES &&
        host.querySelector(".remote-calibration");
        i++
      ) {
        await tick()
        if (
          !validationPromptShown &&
          host.querySelector(
            '.remote-calibration[aria-label="Gaze validation"]'
          )
        ) {
          validationPromptShown = true
          expect(recorder.stops).toHaveLength(0)
          // The fault-injection case covers initial IR setup. Later assertions
          // exercise live actions that intentionally require a clear reading.
          injectPartialPupils = false
          expect(
            host.querySelector(".eye-calibration-welcome h2")?.textContent
          ).toBe("Validation test")
          expect(host.querySelector(".remote-target")).toBeNull()
          for (let frame = 0; frame < 30; frame++) await tick()
          expect(host.querySelector(".remote-target")).toBeNull()
          expect(
            host.querySelector(".eye-calibration-start")?.textContent
          ).toContain("Continue")
          if (cameraId === "fixture-mobile-profile") {
            await click("Cancel capture")
            expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
              "Validation"
            )
            expect(
              host.querySelector('[aria-label="Use unverified preview"]')
            ).toBeNull()
            await click("Start five-dot check")
          }
          if (cancelValidationPrompt) {
            await click("Cancel capture")
            canceledValidationPrompt = true
            break
          }
          await click("Continue")
          expect(host.querySelector(".remote-target")).not.toBeNull()
        }
      }
      expect(validationPromptShown).toBe(true)
      expect(Boolean(host.querySelector(".remote-calibration"))).toBe(false)
      targetBounds?.mockRestore()
      if (cameraId === "fixture-webcam" || desktop) {
        const video = host.querySelector("video")
        expect(video).not.toBeNull()
        const gazeWasVisible = buttons().some(
          (b) => b.textContent === "Hide gaze dot"
        )
        expect(
          host.querySelector(
            '[aria-label="Results view"] [aria-pressed="true"]'
          )?.textContent
        ).toBe("Live")
        expect(gazeWasVisible).toBe(true)
        for (const view of ["Check", "Live", "Adjust"]) {
          await chooseResult(view)
          expect(host.textContent).not.toContain("3D Bulb")
          expect(host.textContent).not.toContain("Reef Catch")
        }
        await chooseResult("Tools")
        for (const label of ["3D Bulb", "Reef Catch"]) {
          expect(buttons().filter((b) => b.textContent === label)).toHaveLength(
            desktop ? 0 : 1
          )
          if (desktop) continue
          await click(label)
          const selector = 'dialog[aria-label="' + label + '"]'
          expect(host.querySelector(selector)?.hasAttribute("open")).toBe(true)
          expect(host.querySelector(".remote-calibration")).toBeNull()
          expect(host.querySelector("video")).toBe(video)
          await click("Back to results")
          expect(host.querySelector(selector)).toBeNull()
          expect(host.querySelector("video")).toBe(video)
          expect(
            host.querySelector(
              '[aria-label="Results view"] [aria-pressed="true"]'
            )?.textContent
          ).toBe("Tools")
        }
        await chooseResult("Live")
        expect(host.textContent).not.toContain("3D Bulb")
        if (desktop) return
        await click("Hide gaze dot")
        await chooseResult("Check")
      } else if (mobile || !fiveDotSetup)
        expect(host.textContent).not.toContain("3D Bulb")
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Results"
      )
      if (recordingMode) {
        expect(recorder.start).toHaveBeenCalledTimes(1)
        expect(recorder.stops).toHaveLength(1)
        expect(recorder.stops[0]![0]).toBe(
          cancelValidationPrompt ? "canceled" : "completed"
        )
        if (!cancelValidationPrompt) {
          expect(recorder.stops[0]![1]).toBeDefined()
        }
        expect(recorder.observationCount).toBeGreaterThan(0)
        const visiblePhases = new Set(
          recorder.targets
            .filter(({ status }) => status === "visible")
            .map(({ phase }) => phase)
        )
        expect([...visiblePhases]).toEqual([
          "calibration",
          ...(includeHeadMovement ? ["head"] : []),
          ...(cancelValidationPrompt ? [] : ["validation"]),
        ])
        if (includeHeadMovement) {
          const motionTargets = recorder.targets
            .filter(
              ({ phase, status }) => phase === "head" && status === "visible"
            )
            .map(({ target }) => target)
          expect(motionTargets).toEqual(REMOTE_HEAD_TARGETS)
        }
        if (cancelValidationPrompt) {
          await click("Discard")
          expect(recorder.archive).not.toHaveBeenCalled()
        } else {
          recorder.archive.mockRejectedValueOnce(
            new Error("test archive unavailable")
          )
          const link = spyOn(
            HTMLAnchorElement.prototype,
            "click"
          ).mockImplementation(() => {})
          try {
            await click("Download & clear")
            expect(recorder.archive).toHaveBeenCalledTimes(1)
            expect(recorder.clear).not.toHaveBeenCalled()
            expect(link).not.toHaveBeenCalled()
            await click("Download & clear")
            expect(recorder.archive).toHaveBeenCalledTimes(2)
            expect(link).toHaveBeenCalledTimes(1)
          } finally {
            link.mockRestore()
          }
        }
        expect(recorder.clear).toHaveBeenCalledTimes(1)
        expect(
          buttons().some((button) =>
            button.textContent?.includes("Download & clear")
          )
        ).toBe(false)
      } else {
        expect(recorder.stops).toHaveLength(0)
        expect(recorder.archive).not.toHaveBeenCalled()
      }
      if (cancelValidationPrompt) {
        expect(canceledValidationPrompt).toBe(true)
        const kept = await exportResult()
        expect(kept.samples).toHaveLength(162)
        expect(kept.calibration.targetCount).toBe(9)
        expect(kept.validation).toBeNull()
        await click("Five-dot check")
        await click("Continue")
        for (
          let frame = 0;
          frame < 250 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
      }
      await tick()
      await tick()
      const initialResult = await exportResult()
      if (fiveDotSetup) {
        expect(
          host.querySelector('[aria-label="Validate adjustment"]')
        ).toBeNull()
        expect(
          host.querySelector('[aria-label="Error by area"]')
        ).not.toBeNull()
        expect(
          host.querySelector('[aria-label="Area to improve"]')
        ).not.toBeNull()
      }
      if (irRefinement) {
        const finishCapture = async (selector = ".remote-calibration") => {
          for (
            let frame = 0;
            frame < 350 && host.querySelector(selector);
            frame++
          ) {
            await tick()
          }
          expect(host.querySelector(selector)).toBeNull()
        }
        expect(initialResult.refinement).toMatchObject({ accepted: true })
        expect(initialResult.refinement.samples).toHaveLength(90)
        expect(initialResult.samples).toHaveLength(252)
        expect(initialResult.accuracyVerified).toBe(true)

        // The same posture adds no evidence that improves this map.
        await click("Learn head correction")
        await finishCapture()
        expect(host.textContent).toContain("Existing calibration kept")
        const kept = await exportResult()
        for (const key of [
          "calibration",
          "samples",
          "refinement",
          "validation",
          "validationSamples",
        ]) {
          expect(kept[key]).toEqual(initialResult[key])
        }
        expect(kept.accuracyVerified).toBe(true)

        gazeError = 0.006
        await click("Trial grid repair")
        await click("Continue")
        await finishCapture()
        gazeError = 0
        await click("Start five-dot check")
        await click("Continue")
        await finishCapture()
        await click("Show live gaze")
        for (let frame = 0; frame < 20; frame++) await tick()
        const left = parseFloat(
          host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
        )
        await click("Correct gaze with a click")
        for (let frame = 0; frame < 10; frame++) await tick()
        await correctGazeAt((left / 100) * window.innerWidth + 20)
        const adjusted = await exportResult()
        expect(adjusted.sessionAlignment).not.toBeNull()
        expect(adjusted.gazeOffset[0]).not.toBe(0)

        // A new posture varies the other camera axis while preserving the first.
        irPosture = 2
        await click("Learn head correction")
        await finishCapture(
          '.remote-calibration[aria-label="Gaze calibration"]'
        )
        expect(
          host.querySelector(
            '.remote-calibration[aria-label="Gaze validation"]'
          )
        ).not.toBeNull()
        // Cancel the pending check to inspect the just-installed model before
        // any validation samples can be collected.
        await click("Cancel capture")
        const refined = await exportResult()
        expect(refined.refinement).toMatchObject({ accepted: true })
        expect(refined.refinement.samples).not.toEqual(kept.refinement.samples)
        expect(refined.calibration).not.toEqual(kept.calibration)
        expect(refined.samples.length).toBeGreaterThan(kept.samples.length)
        expect(refined.gazeOffset).toEqual([0, 0])
        expect(refined.sessionAlignment).toBeNull()
        expect(refined.validation).toBeNull()
        expect(refined.validationSamples).toEqual([])
        expect(refined.accuracyVerified).toBe(false)
        await click("Five-dot check")
        await click("Continue")
        await finishCapture()
        expect((await exportResult()).accuracyVerified).toBe(true)
        return
      }
      expect(initialResult.samples).toHaveLength(fiveDotSetup ? 90 : 162)
      if (fiveDotSetup) {
        expect(initialResult.headSamples).toEqual([])
        if (recordingMode === "webcam" || recordingMode === "mobile") {
          expect(initialResult.webcamPlacement).toEqual({
            position: cameraPosition,
            tilt: "aligned",
          })
        }
        expect(
          buttons().some(
            (button) =>
              button.getAttribute("aria-label") === "Learn head correction"
          )
        ).toBe(false)
      }
      expect(initialResult.validationSamples.length).toBeGreaterThan(0)
      const recentCheck = () => {
        const payload = readCalibrationProfiles().recent?.payload
        return payload?.kind === "remote"
          ? payload.validation?.result
          : undefined
      }
      if (cameraId === "fixture-webcam") {
        const library = readCalibrationProfiles()
        expect(library.profiles).toHaveLength(0)
        expect(recentCheck()).toEqual(initialResult.validation)
        expect(JSON.stringify(library.recent)).not.toContain(
          "validationSamples"
        )
      }
      expect(initialResult.liveTrace.length).toBeGreaterThan(0)
      const liveReading = initialResult.liveTrace.at(-1)
      expect(liveReading.observation.timestamp).toBeGreaterThan(0)
      expect(liveReading.mappedPoint).toEqual(initialResult.screenPosition)
      expect(liveReading.screenPoint).toEqual(initialResult.screenPosition)
      expect(host.textContent).toContain("Mean target error")
      expect(host.textContent).toContain("5 targets")
      expect(host.textContent).not.toContain(
        "Head compensation was not learned"
      )
      if (reloadProfile) {
        await click("Check head movement")
        await click("Start movement check")
        expect(host.querySelector(".remote-live-dot")).toBeNull()
        for (
          let frame = 0;
          frame < 650 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        const motionResult = await exportResult()
        expect(motionResult.headMovementCheck.targets).toHaveLength(5)
        expect(
          motionResult.headMovementCheck.targets.every(
            (target: { status: string }) =>
              target.status === "movement-too-small"
          )
        ).toBe(true)
        expect(motionResult.headMovementCheck.attempts.length).toBeGreaterThan(
          100
        )
        expect(motionResult.gazeOffset).toEqual(initialResult.gazeOffset)
        expect(motionResult.validation).toEqual(initialResult.validation)
        expect(motionResult.calibration).toEqual(initialResult.calibration)
        await click("Check head movement")
        await click("Cancel capture")
        expect((await exportResult()).headMovementCheck).toEqual(
          motionResult.headMovementCheck
        )
        gazeError = 0.04
        lookAsideWhenCenterFinishes = true
        centerSteadiesAt = clock + 1050
        const recenterButtons = buttons().filter(
          (button) => button.textContent?.trim() === "Recenter eye tracking"
        )
        expect(recenterButtons).toHaveLength(1)
        expect(recenterButtons[0]!.closest("[hidden]")).toBeNull()
        await click("Recenter eye tracking")
        const centerDot = host.querySelector<HTMLElement>(".remote-target")!
        expect(centerDot.style.left).toBe("50%")
        expect(centerDot.style.top).toBe("50%")
        for (
          let frame = 0;
          frame < 100 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        expect(clock - centerSteadiesAt).toBeGreaterThanOrEqual(700)
        const recenterCursorLeft = () =>
          parseFloat(
            host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
          )
        expect(recenterCursorLeft()).toBeCloseTo(50)
        const recentered = await exportResult()
        expect(recentered.gazeOffset[0]).toBeCloseTo(-0.04, 2)
        expect(recentered.calibration).toEqual(initialResult.calibration)
        expect(recentered.validation).toEqual(initialResult.validation)
        expect(recentered.headMovementCheck).toBeNull()
        expect(recentered.accuracyVerified).toBe(false)
        for (let frame = 0; frame < 8; frame++) await tick()
        expect(recenterCursorLeft()).toBeGreaterThan(70)
        lookAsideWhenCenterFinishes = false
        await click("Three-dot check")
        await click("Continue")
        for (
          let frame = 0;
          frame < 200 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        expect((await exportResult()).accuracyVerified).toBe(true)
        await click("Undo recenter")
        const undone = await exportResult()
        expect(undone.gazeOffset).toEqual(initialResult.gazeOffset)
        expect(undone.accuracyVerified).toBe(false)
        gazeError = 0.23
        outsideTrainingPose = true
        await tick()
        expect(host.textContent).not.toContain(
          "Outside the supported head range"
        )
        expect((await exportResult()).accuracyVerified).toBe(false)
        await click("Recenter eye tracking")
        for (
          let frame = 0;
          frame < 100 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        const adjusted = await exportResult()
        expect(adjusted.screenPosition[0]).toBeCloseTo(0.5, 2)
        expect(adjusted.webcamHeadCenter?.yaw).toBeCloseTo(0.3)
        expect(adjusted.calibration).toEqual(initialResult.calibration)
        expect(
          parseFloat(
            host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
          )
        ).toBeCloseTo(50)
        await click("Undo recenter")
        expect((await exportResult()).gazeOffset).toEqual(
          initialResult.gazeOffset
        )
        outsideTrainingPose = false
        restingYaw = 0.65
        await tick()
        expect(host.textContent).toContain("Outside the supported head range")
        restingYaw = 0
        await tick()
        expect(host.textContent).not.toContain(
          "Outside the supported head range"
        )
        gazeError = 0
        await click("Recenter eye tracking")
        await click("Cancel capture")
        expect((await exportResult()).gazeOffset).toEqual(
          initialResult.gazeOffset
        )
        await click("Recenter eye tracking")
        missingEyes = true
        for (let frame = 0; frame < 15; frame++) await tick()
        expect(host.querySelector(".remote-calibration")).toBeNull()
        expect(host.textContent).toContain("tracking was lost")
        missingEyes = false
        await tick()
        const returned = await exportResult()
        expect(returned.screenPosition).not.toBeNull()
        expect(returned.calibration).toEqual(initialResult.calibration)
        expect(returned.previousTrackingSession).toBe(true)
        expect(returned.accuracyVerified).toBe(false)
        expect(host.textContent).toContain("Previous accuracy check")
        await click("Three-dot check")
        await click("Continue")
        for (
          let frame = 0;
          frame < 200 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        expect((await exportResult()).accuracyVerified).toBe(true)
      }
      if (cameraId === "fixture-webcam-recording") {
        await click("3. Calibrate")
        await act(async () =>
          host
            .querySelector<HTMLInputElement>(
              'input[aria-label="Record calibration for download"]'
            )!
            .click()
        )
        await click("Start calibration")
        await click("Cancel capture")
        expect(recorder.start).toHaveBeenCalledTimes(2)
        expect(recorder.stops).toHaveLength(2)
        expect(recorder.stops[1]![0]).toBe("canceled")
        expect(recorder.stops[1]![1]).toBeUndefined()
        await click("Discard")
        await click("5. Results")
        expect((await exportResult()).calibration).toEqual(
          initialResult.calibration
        )
        await click("Five-dot movement test")
        await click("Record video & start")
        for (
          let frame = 0;
          frame < 1500 && host.querySelector(".remote-calibration");
          frame++
        ) {
          await tick()
        }
        expect(host.querySelector(".remote-calibration")).toBeNull()
        expect(recorder.stops).toHaveLength(2)
        const benchmarkResult = await exportResult()
        expect(benchmarkResult.freeMotionBenchmark.targets).toHaveLength(5)
        expect(
          benchmarkResult.freeMotionBenchmark.readings.length
        ).toBeGreaterThan(800)
        expect(benchmarkResult.calibration).toEqual(initialResult.calibration)
        expect(benchmarkResult.validation).toEqual(initialResult.validation)
        const bounds = spyOn(
          HTMLElement.prototype,
          "getBoundingClientRect"
        ).mockImplementation(function (this: HTMLElement) {
          if (!this.classList.contains("remote-target"))
            return originalBounds.call(this)
          const left =
            (parseFloat(this.style.left) * window.innerWidth) / 100 - 5
          const top =
            (parseFloat(this.style.top) * window.innerHeight) / 100 - 5
          return {
            left,
            top,
            width: 10,
            height: 10,
            x: left,
            y: top,
            right: left + 10,
            bottom: top + 10,
            toJSON() {},
          }
        })
        try {
          await click("Eye shifts while turned")
          await click("Start with session recording")
          for (
            let frame = 0;
            frame < 400 && host.querySelector(".remote-calibration");
            frame++
          ) {
            await tick()
          }
        } finally {
          bounds.mockRestore()
        }
        expect(host.querySelector(".remote-calibration")).toBeNull()
        const shifts = await exportResult()
        expect(shifts.gazeShiftBenchmark.targets).toHaveLength(18)
        for (const target of shifts.gazeShiftBenchmark.targets) {
          expect(target.startedAt).toBeNumber()
          expect(target.attempted).toBeGreaterThan(0)
        }
        expect(shifts.calibration).toEqual(initialResult.calibration)
        expect(shifts.validation).toEqual(initialResult.validation)
        expect(shifts.freeMotionBenchmark).toEqual(
          benchmarkResult.freeMotionBenchmark
        )
        await click("Finish recording")
        expect(
          JSON.parse(JSON.stringify(recorder.stops[2]?.[1])).gazeShiftBenchmark
        ).toEqual(shifts.gazeShiftBenchmark)
        expect(
          JSON.parse(JSON.stringify(recorder.stops[2]?.[1])).freeMotionBenchmark
        ).toEqual(benchmarkResult.freeMotionBenchmark)
        await click("Discard")
      }
      await click("Five-dot check")
      await click("Continue")
      for (let i = 0; i < 250 && host.querySelector(".remote-calibration"); i++)
        await tick()
      expect(host.textContent).toContain("Mean target error")
      expect(host.textContent).toContain("5 targets")
      if (!fiveDotSetup) {
        // Head-only retries keep the spatial grid and independent accuracy result.
        await click("Learn head correction")
        expect(
          host.querySelector(".remote-calibration")?.textContent
        ).toContain("Head compensation")
        expect(
          host.querySelector(".remote-calibration")?.textContent
        ).not.toContain("Follow 9 dots")
        await click("Cancel capture")
        expect(host.textContent).toContain("5 targets")
        collectHeadMotion = false
        await click("Learn head correction")
        for (
          let frame = 0;
          frame < STATIONARY_HEAD_FRAMES &&
          host.querySelector(".remote-calibration");
          frame++
        ) {
          const target = host.querySelector<HTMLElement>(".remote-target")
          if (target) {
            expect(target.style.left).toBe("50%")
            expect(target.style.top).toBe("50%")
          }
          await tick()
        }
        expect(Boolean(host.querySelector(".remote-calibration"))).toBe(false)
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Results"
        )
        expect(host.textContent).toContain("Existing calibration kept")
        expect(host.textContent).toContain("5 targets")
        const diagnostic = await exportResult()
        expect(diagnostic.samples).toHaveLength(162)
        expect(diagnostic.validationSamples.length).toBeGreaterThan(0)
        expect(diagnostic.headSamples.length).toBeGreaterThanOrEqual(48)
        expect(
          diagnostic.headSamples.every(
            (sample: CalibrationSample) =>
              sample.target[0] === 0.5 && sample.target[1] === 0.5
          )
        ).toBe(true)
        expect(diagnostic.calibration.targetCount).toBe(9)
        collectHeadMotion = true
        if (includeHeadMovement) {
          expect(diagnostic.calibration.motionFit).toBeDefined()
          await click("Learn head correction")
          for (
            let frame = 0;
            frame < HEAD_MOTION_FRAMES &&
            host.querySelector(".remote-calibration");
            frame++
          ) {
            await tick()
          }
          expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
            "Results"
          )
          // The fixture's first joint fit already compensates its known motion.
          // Repeating that hold must retain its independent accuracy result.
          expect(host.textContent).toContain("Existing calibration kept")
          expect((await exportResult()).calibration).toEqual(
            diagnostic.calibration
          )
        }
      }
      gazeError = 0.15
      await click("Five-dot check")
      expect(host.querySelector(".remote-calibration")?.textContent).toContain(
        "Accuracy is reported after all targets"
      )
      await click("Continue")
      for (let i = 0; i < 450 && host.querySelector(".remote-calibration"); i++)
        await tick()
      expect(host.querySelector(".remote-calibration")).toBeNull()
      expect(host.textContent).toContain("Unverified preview")
      expect(host.textContent).toContain(
        "100% of attempts produced a prediction"
      )
      if (fiveDotSetup) {
        expect(host.textContent).not.toContain("Use Learn head correction")
      } else if (includeHeadMovement) {
        expect(host.textContent).not.toContain(
          "Head compensation was not learned"
        )
      } else {
        expect(host.textContent).toContain("Head compensation was not learned")
      }
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Results"
      )
      await click("Five-dot check")
      await click("Continue")
      missingEyes = true
      for (let i = 0; i < 550 && host.querySelector(".remote-calibration"); i++)
        await tick()
      expect(host.querySelector(".remote-calibration")).toBeNull()
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Results"
      )
      expect(host.textContent).toContain("no usable gaze readings")
      missingEyes = false
      gazeError = 0
      await tick()
      await click("Five-dot check")
      await click("Continue")
      for (let i = 0; i < 450 && host.querySelector(".remote-calibration"); i++)
        await tick()
      expect(host.textContent).toContain("Accuracy checked")
      await click("Show live gaze")
      // Let the displayed estimate settle after the final edge target returns to center.
      for (let frame = 0; frame < 12; frame++) {
        await tick()
      }
      if (includeHeadMovement) {
        movedOutsideCheckedPose = true
        for (let frame = 0; frame < 12; frame++) await tick()
        expect(host.querySelector(".remote-live-dot")).not.toBeNull()
        expect(host.textContent).toContain(
          "Outside your accuracy-checked head range. Gaze remains available."
        )
        expect(host.textContent).not.toContain("Accuracy checked")
        expect(host.textContent).not.toContain("Outside measured head range")
        movedOutsideCheckedPose = false
        // Let the gaze filter settle after returning from the moved pose.
        for (let frame = 0; frame < 40; frame++) await tick()
      }
      if (includeHeadMovement) {
        // Create a real, nonnull affine session alignment through the existing repair UI.
        gazeError = 0.006
        await click("Trial grid repair")
        await click("Continue")
        for (
          let frame = 0;
          frame < 250 && host.querySelector(".remote-calibration");
          frame++
        ) {
          await tick()
        }
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Validation"
        )
        gazeError = 0
        await click("Start five-dot check")
        await click("Continue")
        for (
          let frame = 0;
          frame < 250 && host.querySelector(".remote-calibration");
          frame++
        ) {
          await tick()
        }
        await click("Show live gaze")
        for (let frame = 0; frame < 20; frame++) await tick()
      }
      const liveBubble = host.querySelector<HTMLElement>(".remote-live-dot")!
      expect(parseFloat(liveBubble.style.width)).toBeGreaterThan(0)
      expect(parseFloat(liveBubble.style.width)).toBeLessThanOrEqual(300)
      expect(liveBubble.style.boxShadow).toBe("none")
      expect(liveBubble.querySelector(".gaze-center-cursor")).not.toBeNull()
      if (cameraId === "fixture-webcam" && !networkReadings) {
        const cursorLeft = () =>
          parseFloat(
            host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
          )
        eyeLossReason = "blink"
        missingEyes = true
        await tick()
        expect(host.querySelector(".remote-live-dot")).toBeNull()
        missingEyes = false
        gazeError = 0.02
        await tick()
        expect(cursorLeft()).toBeGreaterThan(50)
        expect(cursorLeft()).toBeLessThan(51.9)

        eyeLossReason = "face-not-found"
        missingEyes = true
        await tick()
        expect(host.querySelector(".remote-live-dot")).toBeNull()
        missingEyes = false
        gazeError = 0.3
        movedOutsideCheckedPose = true
        await tick()
        const mapped = parseFloat(
          host.querySelector(".remote-live-status")!.textContent!
        )
        expect(mapped).toBeGreaterThan(75)
        expect(cursorLeft()).toBeCloseTo(mapped, 0)

        // The source can publish loss and return before React paints either.
        await act(async () => {
          missingEyes = true
          await advanceFrame()
          missingEyes = false
          gazeError = 0
          movedOutsideCheckedPose = false
          await advanceFrame()
        })
        expect(cursorLeft()).toBeCloseTo(50, 0)
      }
      const originalLeft = parseFloat(
        host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
      )
      await click("Correct gaze with a click")
      for (let i = 0; i < 10; i++) {
        await tick()
      }
      await correctGazeAt((originalLeft / 100) * window.innerWidth + 20)
      const adjustedLeft = parseFloat(
        host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
      )
      expect(adjustedLeft - originalLeft).toBeCloseTo(
        (20 / window.innerWidth) * 100
      )
      expect(host.textContent).toContain("Previous accuracy check")
      if (includeHeadMovement) {
        const before = await exportResult()
        expect(before.gazeOffset[0]).not.toBe(0)
        expect(before.sessionAlignment).not.toBeNull()
        await click("Learn head correction")
        await click("Cancel capture")
        const cancelled = await exportResult()
        expect(cancelled.gazeOffset).toEqual(before.gazeOffset)
        expect(cancelled.sessionAlignment).toEqual(before.sessionAlignment)
        expect(cancelled.validation).toEqual(before.validation)
        collectHeadMotion = false
        await click("Learn head correction")
        for (
          let frame = 0;
          frame < STATIONARY_HEAD_FRAMES &&
          host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        const rejected = await exportResult()
        expect(rejected.gazeOffset).toEqual(before.gazeOffset)
        expect(rejected.sessionAlignment).toEqual(before.sessionAlignment)
        expect(rejected.validation).toEqual(before.validation)
        expect(host.querySelector(".remote-live-dot")).not.toBeNull()
        collectHeadMotion = true
        await click("Learn head correction")
        for (
          let frame = 0;
          frame < HEAD_MOTION_FRAMES &&
          host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Results"
        )
        const updated = await exportResult()
        expect(updated.gazeOffset).toEqual(before.gazeOffset)
        expect(updated.sessionAlignment).toEqual(before.sessionAlignment)
        expect(updated.calibration.coefficients).toEqual(
          before.calibration.coefficients
        )
        expect(updated.validation).toEqual(before.validation)
        expect(updated.calibration.motionFit).toBeDefined()
        expect(updated.headCorrectionComparison.active).toBe(true)
        expect(updated.headCorrectionComparison.kind).toBe("joint-motion")
        expect(updated.headCorrectionComparison.before).toBeNull()
        for (let frame = 0; frame < 20; frame++) await tick()
        expect(
          host.querySelector<HTMLElement>(".remote-live-dot")!.style.width
        ).not.toBe("10px")
        expect(
          parseFloat(
            host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
          )
        ).toBeCloseTo(adjustedLeft)
      }
      await click("Reset gaze offset")
      expect(
        parseFloat(
          host.querySelector<HTMLElement>(".remote-live-dot")!.style.left
        )
      ).toBeCloseTo(originalLeft)
      expect(host.textContent).not.toContain("Previous accuracy check")
      if (reloadProfile) {
        quarterBias[1]![0] = 0.045
        const runCheck = async (name: string) => {
          await click(name)
          await click("Continue")
          for (
            let frame = 0;
            frame < 650 && host.querySelector(".remote-calibration");
            frame++
          )
            await tick()
          expect(host.querySelector(".remote-calibration")).toBeNull()
          return exportResult()
        }
        gazeError = 0.055
        const quick = await runCheck("Three-dot check")
        expect(quick.gazeOffset).toEqual([0, 0])
        expect(quick.accuracyVerified).toBe(false)
        gazeError = 0
        centerBias = -0.075
        const centerBiased = await runCheck("Detailed check")
        await runCheck("Three-dot check")
        await click("Recenter eye tracking")
        for (
          let frame = 0;
          frame < 100 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        expect(host.textContent).toContain(
          "The proposed center shift increased error"
        )
        const rejected = await exportResult()
        expect(rejected.gazeOffset).toEqual(centerBiased.gazeOffset)
        expect(rejected.calibration).toEqual(centerBiased.calibration)
        centerBias = 0
        const before = await runCheck("Detailed check")
        expect(before.validation.targetCount).toBe(13)
        expect(before.sessionAlignment).toBeNull()
        expect(
          host.querySelector<HTMLSelectElement>(
            '[aria-label="Area to improve"]'
          )?.value
        ).toBe("bottom-left")
        areaSteadiesAt = clock + 1700
        const updated = await runCheck("Improve this area")
        const evidence = updated.areaRefinementEvidence
        const firstDot = (reading: { targetId: number }) =>
          reading.targetId === 0
        expect(
          evidence.attemptedReadings.filter(firstDot).length
        ).toBeGreaterThan(evidence.readings.filter(firstDot).length)
        expect(evidence.readings.filter(firstDot)[0].timestamp).toBeGreaterThan(
          evidence.attemptedReadings.filter(firstDot)[0].timestamp
        )
        expect([
          ...new Set(
            evidence.readings.map(
              (reading: { targetId: number }) => reading.targetId
            )
          ),
        ]).toEqual([0, 1, 2, 3, 4])
        expect(host.textContent).toContain("Hide gaze dot")
        expect(Object.keys(updated.sessionAlignment.areas)).toEqual([
          "bottom-left",
        ])
        expect(updated.sessionAlignment.areas["bottom-left"][0][0]).toBeCloseTo(
          -0.045,
          2
        )
        expect(updated.accuracyVerified).toBe(false)
        expect(updated.calibration).toEqual(before.calibration)
        const local = await runCheck("Detailed check")
        expect(local.areaRefinementHistory.at(-1).decisions[0]).toMatchObject({
          area: "bottom-left",
          reason: "applied",
        })
        expect(local.validationAlignment).toEqual(local.sessionAlignment)
        expect(local.areaRefinementComparison.beforePx).toBeGreaterThan(
          local.areaRefinementComparison.afterPx
        )
        expect(local.areaRefinementComparison.dots).toBe(13)
        expect(host.textContent).toContain("Last refinement result")
        expect(local.accuracyVerified).toBe(true)
        for (const [index, dot] of local.validation.targets.entries()) {
          const prior = before.validation.targets[index]
          if (dot.target[0] < 0.5 && dot.target[1] > 0.5) {
            expect(dot.meanPixels).toBeLessThan(prior.meanPixels * 0.1)
          } else {
            expect(dot.meanPixels).toBeCloseTo(prior.meanPixels, 3)
          }
        }
        // The displaced center falls inside the already-refined bottom-left quarter.
        gazeError = -0.12
        verticalDrift = 0.11
        await tick()
        const drifted = await exportResult()
        const driftPx = Math.hypot(
          (drifted.screenPosition[0] - 0.5) * window.innerWidth,
          (drifted.screenPosition[1] - 0.5) * window.innerHeight
        )
        await click("Recenter eye tracking")
        for (
          let frame = 0;
          frame < 100 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        expect(host.textContent).toContain(
          `Gaze recentered by ${Math.round(driftPx)} px`
        )
        const oneArea = await runCheck("Detailed check")
        expect(oneArea.validation.meanPixels).toBeLessThan(2)
        expect(oneArea.sessionAlignment).toEqual(local.sessionAlignment)
        await click("Undo recenter")
        const select = host.querySelector<HTMLSelectElement>(
          '[aria-label="Area to improve"]'
        )!
        expect(
          [...select.options].some((option) => option.value === "all")
        ).toBe(true)
        select.value = "all"
        await act(async () =>
          select.dispatchEvent(new Event("change", { bubbles: true }))
        )
        quarterBias[0] = [-0.035, 0.028]
        quarterBias[1]![1] = -0.051
        gazeError = 0.025
        verticalDrift = 0.022
        await click("Improve all quarters")
        await click("Continue")
        for (
          let frame = 0;
          frame < 270 && !host.textContent?.includes("Top right · Dot");
          frame++
        )
          await tick()
        expect(host.textContent).toContain("Top right · Dot")
        await click("Cancel capture")
        const canceled = await exportResult()
        expect(canceled.sessionAlignment).toEqual(local.sessionAlignment)
        expect(canceled.gazeOffset).toEqual(local.gazeOffset)
        await runCheck("Detailed check")
        await click("Improve all quarters")
        await click("Continue")
        const visited = new Set<string>()
        for (
          let frame = 0;
          frame < 1600 && host.querySelector(".remote-calibration");
          frame++
        ) {
          const dot = host.querySelector<HTMLElement>(".remote-target")
          if (dot) visited.add([dot.style.left, dot.style.top].join("/"))
          await tick()
        }
        expect(visited.size).toBe(21)
        expect([...visited].at(-1)).toBe("50%/50%")
        const whole = await exportResult()
        expect(whole.calibration).toEqual(local.calibration)
        expect(Object.keys(whole.sessionAlignment.areas).sort()).toEqual([
          "bottom-left",
          "bottom-right",
          "top-left",
          "top-right",
        ])
        expect(whole.sessionAlignment.areas["bottom-left"]).toEqual(
          local.sessionAlignment.areas["bottom-left"]
        )
        expect(whole.gazeOffset[0]).toBeCloseTo(-0.025, 3)
        expect(whole.gazeOffset[1]).toBeCloseTo(-0.022, 3)
        const refinementReport = () =>
          host.querySelector('[aria-label="Last refinement result"]')
        expect(refinementReport()?.closest("details")).toBeNull()
        expect(refinementReport()?.textContent).toContain(
          "3 of 4 quarter corrections applied"
        )
        expect(refinementReport()?.textContent).toContain("Bottom left")
        expect(refinementReport()?.textContent).toContain("Center updated")
        expect(refinementReport()?.textContent).toContain("on two check dots")
        const current = await runCheck("Detailed check")
        expect(current.validation.targetCount).toBe(13)
        expect(current.validation.meanPixels).toBeLessThan(2)
        await click("Improve all quarters")
        await click("Continue")
        noisyCenter = true
        for (
          let frame = 0;
          frame < 1000 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        noisyCenter = false
        expect(host.querySelector(".remote-calibration")).toBeNull()
        expect(refinementReport()?.textContent).toContain(
          "No quarter corrections applied"
        )
        expect(refinementReport()?.textContent).toContain("Center kept")
        expect(refinementReport()?.textContent).toContain(
          "gaze estimate varied"
        )
        expect(refinementReport()?.textContent).toContain(
          "Recenter eye tracking"
        )
        const kept = await exportResult()
        expect(kept.areaRefinementHistory.at(-1).centerIssue).toBe(
          "variable-estimate"
        )
        expect(kept.calibration).toEqual(current.calibration)
        expect(kept.sessionAlignment).toEqual(current.sessionAlignment)
        expect(kept.gazeOffset).toEqual(current.gazeOffset)
        await click("Recenter eye tracking")
        noisyCenter = true
        for (
          let frame = 0;
          frame < 250 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        noisyCenter = false
        expect(host.querySelector(".remote-calibration")).toBeNull()
        expect(host.textContent).toContain("investigate the tracker")
        const failedRetry = await exportResult()
        expect(failedRetry.centerCheckIssue).toEqual({
          reason: "variable-estimate",
          attempts: 2,
        })
        expect(failedRetry.gazeOffset).toEqual(current.gazeOffset)
        const digest = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(cameraId)
        )
        const cameraIdentity = Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, "0")
        ).join("")
        if (!mobile) {
          // The optional checks above must leave the required check intact.
          expect(recentCheck()).toEqual(initialResult.validation)
          await act(async () => root.render(null))
          await act(async () =>
            root.render(createElement(RemoteEyeTrackingPage))
          )
          await click(modeTitle as string)
          await click("Start camera")
          for (
            let i = 0;
            i < 40 && !host.querySelector('[aria-label="Results view"]');
            i++
          )
            await tick()
          expect(
            host.querySelector(
              '[aria-label="Results view"] [aria-pressed="true"]'
            )?.textContent
          ).toBe("Live")
          await chooseResult("Check")
          expect(
            host.querySelector('[aria-label="Accuracy map"]')
          ).not.toBeNull()
          const restored = await exportResult()
          expect(restored.validation).toEqual(initialResult.validation)
          expect(restored.previousTrackingSession).toBe(true)
          expect(restored.accuracyVerified).toBe(false)
          await runCheck("Detailed check")
          expect(recentCheck()?.targetCount).toBe(5)
          await click("Keep this check on this device")
          expect(recentCheck()?.targetCount).toBe(13)
        }
        saveCalibrationProfile({
          id: "personal-webcam",
          name: "Personal webcam",
          updatedAt: new Date().toISOString(),
          payload: {
            kind: "remote",
            model: current.calibration,
            ...(!mobile && {
              validation: {
                result: current.validation,
                viewport: {
                  width: window.innerWidth,
                  height: window.innerHeight,
                },
                minimumSamples: 18,
              },
            }),
          },
          offset: current.gazeOffset,
          alignment: current.sessionAlignment,
          context: {
            version: 1,
            tracker: mobile ? "mobile" : "webcam",
            featureVersion: current.calibration.featureVersion,
            cameraIdentity,
            width: 640,
            height: 480,
            inputTransform: "camera-raw",
            outputSpace: "screen",
            screenAspect: window.innerWidth / window.innerHeight,
            setupKey: JSON.stringify({
              roi: { x: 0, y: 0, width: 1, height: 1 },
              irRollCompensation: false,
              viewport: [window.innerWidth, window.innerHeight],
              ...(mobile && { phoneRotation: rotation.angle }),
            }),
            geometryId: null,
          },
        })
        await act(async () => root.render(null))
        await act(async () => root.render(createElement(RemoteEyeTrackingPage)))
        await click(modeTitle as string)
        await click("Start camera")
        for (
          let frame = 0;
          frame < 40 &&
          host.querySelector(".remote-controls h2")?.textContent !== "Results";
          frame++
        )
          await tick()
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Results"
        )
        expect(host.querySelector(".remote-calibration")).toBeNull()
        expect(host.textContent).toContain("Loaded · saved calibration")
        if (!mobile) {
          expect(readCalibrationProfiles().recent).toBeUndefined()
          expect((await exportResult()).validation).toEqual(current.validation)
          expect(
            host.querySelector(
              '[aria-label="Results view"] [aria-pressed="true"]'
            )?.textContent
          ).toBe("Live")
          await chooseResult("Check")
          expect(
            host.querySelector('[aria-label="Accuracy map"]')
          ).not.toBeNull()
        }
        expect((await exportResult()).sessionAlignment).toEqual(
          current.sessionAlignment
        )
        const originalHeight = Object.getOwnPropertyDescriptor(
          window,
          "innerHeight"
        )
        const savedSize = [window.innerWidth, window.innerHeight] as const
        try {
          Object.defineProperty(window, "innerHeight", {
            configurable: true,
            value: window.innerHeight - 1,
          })
          await act(async () => window.dispatchEvent(new Event("resize")))
          await tick()
          expect((await exportResult()).calibration).toEqual(
            current.calibration
          )
          gazeError = 0.08
          await tick()
          await click("Recenter eye tracking")
          for (
            let frame = 0;
            frame < 100 && host.querySelector(".remote-calibration");
            frame++
          )
            await tick()
          expect(host.querySelector(".remote-calibration")).toBeNull()
          expect((await exportResult()).screenPosition[0]).toBeCloseTo(0.5, 2)
          const restoredCheck = await runCheck("Detailed check")
          expect(restoredCheck.validation.meanPixels).toBeLessThan(2)
          expect(restoredCheck.sessionAlignment).toEqual(
            current.sessionAlignment
          )
          await click("Undo recenter")
          gazeError = 0
          await click("Restore five-dot calibration")
          const fiveDot = await exportResult()
          expect(fiveDot.calibration).toEqual(before.calibration)
          expect(fiveDot.sessionAlignment).toBeNull()
          expect(fiveDot.gazeOffset).toEqual([0, 0])
          Object.defineProperty(window, "innerHeight", {
            configurable: true,
            value: savedSize[1] - 72,
          })
          await act(async () => window.dispatchEvent(new Event("resize")))
          await tick()
          const select = host.querySelector<HTMLSelectElement>(
            '[aria-label="Calibration profile"]'
          )!
          if (!mobile) {
            expect(select.disabled).toBe(true)
            const resized = await exportResult()
            expect(resized.calibration).toEqual(fiveDot.calibration)
            expect(resized.accuracyVerified).toBe(false)
            expect(host.textContent).toContain("Window adjusted")
            expect(resized.viewportProjection.scale[1]).toBeCloseTo(
              savedSize[1] / (savedSize[1] - 72)
            )
          } else {
            select.value = "personal-webcam"
            await act(async () =>
              select.dispatchEvent(new Event("change", { bubbles: true }))
            )
            const mismatch = host.querySelector('[role="alert"]')?.textContent
            expect(mismatch).toContain(savedSize.join(" × "))
            expect(mismatch).toContain(`${savedSize[0]} × ${savedSize[1] - 72}`)
          }
        } finally {
          if (originalHeight)
            Object.defineProperty(window, "innerHeight", originalHeight)
          else Reflect.deleteProperty(window, "innerHeight")
          await act(async () => window.dispatchEvent(new Event("resize")))
        }
        await tick()
        expect((await exportResult()).calibration).toEqual(current.calibration)
        if (!mobile) {
          const profile = host.querySelector<HTMLSelectElement>(
            '[aria-label="Calibration profile"]'
          )!
          expect(profile.disabled).toBe(false)
          expect((await exportResult()).gazeOffset).toEqual([0, 0])
          profile.value = "personal-webcam"
          await act(async () =>
            profile.dispatchEvent(new Event("change", { bubbles: true }))
          )
          expect((await exportResult()).gazeOffset).toEqual(current.gazeOffset)
        }
        if (mobile) {
          const flip = async (angle: number) => {
            rotation.angle = angle
            await act(async () => rotation.dispatchEvent(new Event("change")))
            await tick()
          }
          expect((await exportResult()).phoneRotation).toBe(90)
          await click("Recenter eye tracking")
          await flip(270)
          expect(host.querySelector(".remote-calibration")).toBeNull()
          expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
            "Calibration"
          )
          expect(
            host.querySelector('[aria-label="Recenter eye tracking"]')
          ).toBeNull()
          const size = [window.innerWidth, window.innerHeight] as const
          const dimensions = ["innerWidth", "innerHeight"] as const
          const descriptors = dimensions.map((key) =>
            Object.getOwnPropertyDescriptor(window, key)
          )
          const resize = async (width: number, height: number) => {
            for (const [index, key] of dimensions.entries()) {
              Object.defineProperty(window, key, {
                configurable: true,
                value: [width, height][index],
              })
            }
            await act(async () => window.dispatchEvent(new Event("resize")))
            await tick()
          }
          try {
            await resize(size[1], size[0])
            await flip(90)
            expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
              "Calibration"
            )
            await resize(...size)
          } finally {
            dimensions.forEach((key, index) => {
              const original = descriptors[index]
              if (original) Object.defineProperty(window, key, original)
              else Reflect.deleteProperty(window, key)
            })
          }
          expect((await exportResult()).calibration).toEqual(
            current.calibration
          )
        }
        const saved = readCalibrationProfiles()
        restingYaw = 0.025
        gazeError = 0.035
        await tick()
        await click("Recenter eye tracking")
        for (
          let frame = 0;
          frame < 100 && host.querySelector(".remote-calibration");
          frame++
        )
          await tick()
        const centered = await exportResult()
        expect(centered.webcamHeadCenter?.yaw).toBeCloseTo(0.025)
        expect(
          host.querySelector(".remote-head-readout strong")?.textContent
        ).toBe("0°")
        expect(centered.screenPosition[0]).toBeCloseTo(0.5, 2)
        expect(centered.calibration).toEqual(current.calibration)
        expect(readCalibrationProfiles()).toEqual(saved)
        await click("Undo recenter")
        const restored = await exportResult()
        expect(restored.webcamHeadCenter).toBeNull()
        expect(restored.gazeOffset).toEqual(current.gazeOffset)
        gazeError = 0.035
        await tick()
        await click("Recenter eye tracking")
        for (
          let frame = 0;
          frame < 100 && host.querySelector(".remote-calibration");
          frame++
        ) {
          restingYaw = frame % 2 ? 0.035 : -0.035
          await tick()
        }
        expect(host.textContent).toContain("Hold your head still")
        const gazeOnly = await exportResult()
        expect(gazeOnly.webcamHeadCenter).toBeNull()
        expect(gazeOnly.gazeOffset[0]).toBeCloseTo(-0.035, 2)
        expect(gazeOnly.screenPosition[0]).toBeCloseTo(0.5, 2)
        await click("Undo recenter")
        restingYaw = 0
        gazeError = 0
        await tick()
        expect(host.textContent).not.toContain("Accuracy checked")
        expect(host.querySelector(".remote-live-dot")).not.toBeNull()
      }
      await act(async () => ended?.())
      expect(host.textContent).toContain("Camera disconnected")
      expect(
        buttons().some((button) => button.textContent === "Start camera")
      ).toBe(true)
      expect(host.querySelector(".remote-live-dot")).toBeNull()
      expect(host.textContent).not.toContain("Mean target error")
      await click("Start camera")
      await tick()
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Results"
      )
      if (reloadProfile && !mobile) {
        expect((await exportResult()).previousTrackingSession).toBe(true)
        await chooseResult("Check")
        expect(host.querySelector('[aria-label="Accuracy map"]')).not.toBeNull()
      }
      await click("4. Check accuracy")
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Validation"
      )
      expect(host.textContent).toContain(
        `${fiveDotSetup ? 90 : 162} synchronized samples`
      )
      await click("Quick check")
      await click("Continue")
      const heightDescriptor = Object.getOwnPropertyDescriptor(
        window,
        "innerHeight"
      )
      const height = window.innerHeight
      try {
        Object.defineProperty(window, "innerHeight", {
          configurable: true,
          value: height - 50,
        })
        await act(async () => window.dispatchEvent(new Event("resize")))
        await tick()
        expect(host.querySelector(".remote-calibration")).not.toBeNull()
        expect(host.textContent).toContain("Window size changed")
        Object.defineProperty(window, "innerHeight", {
          configurable: true,
          value: height,
        })
        await act(async () => window.dispatchEvent(new Event("resize")))
      } finally {
        if (heightDescriptor)
          Object.defineProperty(window, "innerHeight", heightDescriptor)
        else Reflect.deleteProperty(window, "innerHeight")
      }
      for (
        let frame = 0;
        frame < 150 && host.querySelector(".remote-calibration");
        frame++
      ) {
        await tick()
      }
      expect(host.textContent).toContain("3 targets")
      expect(host.textContent).toContain("Mean target error")
      await act(async () => window.dispatchEvent(new Event("resize")))
      expect(host.textContent).toContain("Mean target error")
      const widthDescriptor = Object.getOwnPropertyDescriptor(
        window,
        "innerWidth"
      )
      const width = window.innerWidth
      try {
        await click("Five-dot check")
        await click("Continue")
        Object.defineProperty(window, "innerWidth", {
          configurable: true,
          value: width - 100,
        })
        await act(async () => window.dispatchEvent(new Event("resize")))
        expect(host.textContent).toContain("Window size changed")
        await click("Cancel capture")
        await act(async () => {
          await Bun.sleep(900)
        })
        expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
          "Calibration"
        )
      } finally {
        if (widthDescriptor)
          Object.defineProperty(window, "innerWidth", widthDescriptor)
        else Reflect.deleteProperty(window, "innerWidth")
      }
      expect(host.querySelector(".remote-controls h2")?.textContent).toBe(
        "Calibration"
      )
      expect(host.textContent).not.toContain("Mean target error")
      expect(
        buttons().some(
          (button) => button.getAttribute("aria-label") === "Start calibration"
        )
      ).toBe(true)
      expect(
        host.querySelector<HTMLInputElement>(
          'input[aria-label="Record calibration for download"]'
        )?.checked
      ).toBe(false)
      await act(async () => ended?.())
      expect(host.textContent).toContain("Camera disconnected")
      expect(buttons().some((b) => b.textContent === "Start camera")).toBe(true)
      expect(stopped).toBe(
        3 + Number(reloadProfile) + Number(reloadProfile && !mobile)
      )
    } finally {
      await act(async () => root.unmount())
      if (desktop) configurePreview(previousPreview)
      targetBounds?.mockRestore()
      movement.mockRestore()
      fit.mockRestore()
      connection.mockRestore()
      recorder.restore()
      host.remove()
      performance.now = originalNow
      globalThis.requestAnimationFrame = originalRequest
      globalThis.cancelAnimationFrame = originalCancel
      globalThis.Worker = originalWorker
      globalThis.createImageBitmap = originalCapture
      HTMLVideoElement.prototype.play = originalPlay
      HTMLVideoElement.prototype.pause = originalPause
      for (const [object, key, descriptor] of [
        [window.screen, "orientation", orientationDescriptor],
        [navigator, "mediaDevices", mediaDescriptor],
        [globalThis, "isSecureContext", secureDescriptor],
        [HTMLVideoElement.prototype, "srcObject", sourceDescriptor],
        [HTMLVideoElement.prototype, "currentTime", timeDescriptor],
        [HTMLVideoElement.prototype, "videoWidth", widthDescriptor],
        [HTMLVideoElement.prototype, "readyState", readyDescriptor],
      ] as const) {
        if (descriptor) Object.defineProperty(object, key, descriptor)
        else Reflect.deleteProperty(object, key)
      }
    }
  },
  30000
)
