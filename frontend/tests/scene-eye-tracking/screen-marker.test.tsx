import { expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { ScreenCalibrationMarker, ScreenGazeDisplay } =
  await import("../../apps/web/src/features/scene-eye-tracking/screen-calibration-marker")
import type {
  ScreenSurfaceGaze,
  ScreenSurfaceLayout,
} from "../../apps/web/src/features/scene-eye-tracking/marker-detector.types"
const { SetupStepPanel } =
  await import("../../apps/web/src/features/eye-tracking/components/setup-step-panel")
test("a same-page marker is separate from changing controls, and its size cannot change during a hold", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = (capturing: boolean, message = "") =>
    createElement(SetupStepPanel, {
      stepName: "Calibration",
      description: "Look at the red center",
      message,
      stage: createElement(ScreenCalibrationMarker, { capturing }),
      children: createElement("button", {}, capturing ? "Cancel" : "Calibrate"),
    })
  try {
    await act(async () => root.render(render(false)))
    const image = host.querySelector<HTMLImageElement>(
      ".screen-calibration-marker"
    )!
    expect(decodeURIComponent(image.src)).toContain(
      '<circle cx="50" cy="50" r="42"'
    )
    expect(image.closest(".eye-controls-body")).toBeNull()
    const smaller = host.querySelector<HTMLButtonElement>(
      '[aria-label="Smaller marker"]'
    )!
    await act(async () => smaller.click())
    const size = image.style.getPropertyValue("--marker-scale")
    expect(size).toBe("0.9")
    await act(async () => root.render(render(true, "Capturing…")))
    expect(host.querySelector(".screen-calibration-marker")).toBe(image)
    expect(smaller.disabled).toBe(true)
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="Larger marker"]')
        ?.disabled
    ).toBe(true)
    await act(async () => smaller.click())
    expect(image.style.getPropertyValue("--marker-scale")).toBe(size)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

test("the marked display places fresh gaze in the announced viewport and clears it on expiry", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  let layout: ScreenSurfaceLayout | null = null
  const onLayout = (value: ScreenSurfaceLayout | null) => {
    layout = value
  }
  let closed = false
  const onClose = () => {
    closed = true
  }
  const render = (
    gaze: ScreenSurfaceGaze | null,
    brightness: readonly number[] = []
  ) =>
    root.render(
      createElement(ScreenGazeDisplay, {
        onLayout,
        onClose,
        layout,
        gaze,
        brightness,
        verified: true,
        status: "Waiting for markers",
      })
    )
  try {
    await act(async () => render(null))
    expect(layout).toMatchObject({
      width: window.innerWidth,
      height: window.innerHeight,
    })
    await act(async () => render(null))
    const cards = [...host.querySelectorAll("img")]
    expect(cards).toHaveLength(4)
    const sources = cards.map((card) => card.src)
    const sizes = cards.map((card) => card.style.width)
    const background = host.querySelector("dialog")?.className
    await act(async () => render(null, [174, 222, 222, 222]))
    expect([...host.querySelectorAll("img")]).toEqual(cards)
    expect(cards.map((card) => card.src)).toEqual(sources)
    expect(cards.map((card) => card.style.width)).toEqual(sizes)
    expect(cards[0].style.filter).toMatch(/^brightness\(0\.78/)
    expect(cards.slice(1).map((card) => card.style.filter)).toEqual(["", "", ""])
    expect(host.querySelector("dialog")?.className).toBe(background)
    expect(host.querySelector("dialog")?.open).toBe(true)
    expect(host.querySelector('[aria-label="Screen gaze dot"]')).toBeNull()
    const timestamp = performance.now()
    await act(async () =>
      render({
        point: [0.35, 0.8],
        timestamp,
        expiresAt: timestamp + 120,
      })
    )
    const dot = host.querySelector<HTMLElement>(
      '[aria-label="Screen gaze dot"]'
    )
    expect(dot?.style.left).toBe("35%")
    expect(Number.parseFloat(dot!.style.top)).toBeCloseTo(80)
    const check = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Check screen gaze")
    )
    expect(check).toBeDefined()
    await act(async () => check!.click())
    expect(host.querySelector('[aria-label="Fixation target"]')).not.toBeNull()
    expect(host.textContent).toContain("Point 1 of 5")
    const nextReading = performance.now()
    await act(async () =>
      render({
        point: [0.5 - 20 / window.innerWidth, 0.5 + 10 / window.innerHeight],
        timestamp: nextReading,
        expiresAt: nextReading + 120,
      })
    )
    expect(host.textContent).toContain("22 px from target")
    expect(host.textContent).toContain("20 px left")
    expect(host.textContent).toContain("10 px down")
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent?.includes("Next point"))!
        .click()
    )
    expect(host.textContent).toContain("Point 2 of 5")
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent?.includes("End check"))!
        .click()
    )
    await act(async () => Bun.sleep(140))
    expect(host.querySelector('[aria-label="Screen gaze dot"]')).toBeNull()
    const corner = performance.now()
    await act(async () =>
      render({
        point: [0.04, 0.05],
        timestamp: corner,
        expiresAt: corner + 120,
      })
    )
    expect(
      host
        .querySelector('[aria-label="Screen gaze dot"]')
        ?.classList.contains("border-emerald-400")
    ).toBe(true)
    await act(async () => host.querySelector("button")?.click())
    expect(closed).toBe(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
