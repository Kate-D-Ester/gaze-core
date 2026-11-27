import { afterEach, expect, mock, spyOn, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import type { Root } from "../../apps/web/node_modules/react-dom/client"
import { SetupStepNavigation } from "../../apps/web/src/features/eye-tracking/components/setup-step-navigation"
import { SetupStepPanel } from "../../apps/web/src/features/eye-tracking/components/setup-step-panel"
import { PipelinePreviews } from "../../apps/web/src/features/eye-tracking/components/pipeline-previews"
import { SpherePreview } from "../../apps/web/src/features/eye-tracking/components/sphere-preview"
import { LiveControls } from "../../apps/web/src/features/eye-tracking/steps/live-controls"
import { CalibrationControls } from "../../apps/web/src/features/eye-tracking/steps/calibration-controls"
import type { TrackingFrame } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type { RigidTransform3D } from "../../apps/web/src/features/eye-tracking/geometry.types"
import type { TrackerController } from "../../apps/web/src/features/eye-tracking/use-tracker.types"

if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")

let root: Root
const host = document.createElement("div")

afterEach(async () => {
  if (root) await act(async () => root.unmount())
  host.replaceChildren()
  host.remove()
})

test("step navigation marks completion, gates unavailable steps, and selects a step", async () => {
  const selected: number[] = []
  document.body.append(host)

  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(SetupStepNavigation, {
        steps: ["Camera", "Eye region", "Eye model"],
        activeStep: 1,
        completedSteps: new Set([0]),
        availableSteps: new Set([0, 1]),
        onSelectStep: (step: number) => selected.push(step),
      })
    )
  })

  const buttons = host.querySelectorAll<HTMLButtonElement>(".eye-step")
  expect(buttons).toHaveLength(3)
  expect(buttons[0]?.classList.contains("done")).toBe(true)
  expect(buttons[1]?.getAttribute("aria-current")).toBe("step")
  expect(buttons[2]?.disabled).toBe(true)
  expect(buttons[2]?.classList.contains("done")).toBe(false)

  await act(async () => buttons[0]?.click())
  expect(selected).toEqual([0])
})

test("step panel exposes the active step and readable error feedback", async () => {
  document.body.append(host)

  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(
        SetupStepPanel,
        {
          stepName: "Eye model",
          description: "Look around the full range.",
          error: "Pupil not detected",
        },
        createElement("button", null, "Lock model")
      )
    )
  })

  expect(host.querySelector("aside.eye-controls")).not.toBeNull()
  const panel = host.querySelector("aside.eye-controls")!
  expect(
    host.querySelector(`#${panel.getAttribute("aria-labelledby")}`)?.textContent
  ).toBe("Eye model")
  expect(host.querySelector('[aria-label="Eye model help"]')).not.toBeNull()
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    "Pupil not detected"
  )
  expect(host.querySelector(".eye-controls-body button")?.textContent).toBe(
    "Lock model"
  )
})

test("pipeline and eye model previews retain empty-state labels and metrics", async () => {
  document.body.append(host)

  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(
        "div",
        null,
        createElement(PipelinePreviews, { frame: null }),
        createElement(SpherePreview, { frame: null })
      )
    )
  })

  expect(
    Array.from(
      host.querySelectorAll(
        ".eye-thumbnail > div:last-child > span:first-child"
      ),
      (label) => label.textContent
    )
  ).toEqual(["Strict", "Balanced", "Relaxed"])
  expect(host.querySelector(".eye-section-label")?.textContent).toContain(
    "Collecting"
  )
  expect(host.querySelector(".eye-sphere-metrics")?.textContent).toContain(
    "observations"
  )
})

test("the eye preview rotates a side-camera direction when a scene pose is available", async () => {
  document.body.append(host)
  const lineTo = mock((_x: number, _y: number) => {})
  const context = {
    clearRect() {},
    beginPath() {},
    arc() {},
    ellipse() {},
    stroke() {},
    moveTo() {},
    lineTo,
    fill() {},
  } as unknown as CanvasRenderingContext2D
  const getContext = spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(context)
  const frame = {
    gaze: { origin: [0, 0, 64], direction: [1, 0, 0], pupil: [12, 0, 64] },
  } as TrackingFrame
  const pose: RigidTransform3D = {
    rotation: [0, 0, -1, 0, 1, 0, 1, 0, 0],
    translation: [0, 0, 0],
  }
  try {
    await act(async () => {
      root = createRoot(host)
      root.render(createElement(SpherePreview, { frame, eye: "Left eye" }))
    })
    const localLabel = host.querySelector("canvas")?.getAttribute("aria-label")
    expect(lineTo.mock.lastCall?.[0]).toBeGreaterThan(84)
    await act(async () => {
      root.render(createElement(SpherePreview, { frame, eye: "Left eye", pose }))
    })
    expect(lineTo.mock.lastCall).toEqual([84, 67])
    expect(localLabel).toContain("eye-camera axes")
    expect(host.querySelector("canvas")?.getAttribute("aria-label")).toContain(
      "scene-camera axes"
    )
  } finally {
    getContext.mockRestore()
  }
})

test("eye-only recovery is explicit and exposes an icon to retry only head movements", async () => {
  const retry = mock(() => {})
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(LiveControls, {
        tracker: { source: null, frame: null } as unknown as TrackerController,
        calibration: {
          coefficients: [
            [0, 1, 0],
            [0, 0, 1],
          ],
          validationError: 0.01,
        },
        screenPoint: [0.5, 0.5],
        offset: [0, 0],
        onOffsetChange() {},
        validation: null,
        usable: true,
        gazeMessage: "",
        headCompensated: false,
        onRetryHeadCalibration: retry,
        onFocus() {},
        onValidate() {},
        onRecalibrate() {},
        onExport() {},
      })
    )
  })
  expect(host.querySelector(".eye-live-coordinates")?.textContent).toContain(
    "Eye-only"
  )
  const button = host.querySelector<HTMLButtonElement>(
    '[aria-label="Retry head movements"]'
  )!
  expect(button.getAttribute("data-tooltip")).toBe("Retry head movements")
  await act(async () => button.click())
  expect(retry).toHaveBeenCalledTimes(1)
  expect(
    host.querySelector('[aria-label="Head compensation active"]')
  ).toBeNull()
})

test("failed calibration can export diagnostics without a live gaze model", async () => {
  const exported = mock(() => {})
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(CalibrationControls, {
        usable: false,
        locked: true,
        headReady: false,
        headEnabled: true,
        orientation: { horizontal: -1, vertical: 1 },
        onOrientationChange() {},
        onStart() {},
        onExportDiagnostics: exported,
      })
    )
  })
  const button = host.querySelector<HTMLButtonElement>(
    '[aria-label="Export calibration diagnostics"]'
  )
  expect(button).not.toBeNull()
  expect(button?.disabled).toBe(false)
  expect(button?.getAttribute("data-tooltip")).toBe(
    "Export calibration diagnostics"
  )
  await act(async () => button?.click())
  expect(exported).toHaveBeenCalledTimes(1)
  expect(host.textContent).not.toContain("Head compensation active")
  expect(
    host.querySelector('[aria-label="Head camera enabled"]')
  ).not.toBeNull()
})
