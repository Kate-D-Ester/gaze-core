import { afterEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
import { act, createElement } from "../../apps/web/node_modules/react"
import {
  createRoot,
  type Root,
} from "../../apps/web/node_modules/react-dom/client"
import { EyeTrackingWorkspace } from "../../apps/web/src/screens/eye-tracking-workspace"
import { RemoteEyeTrackingPage } from "../../apps/web/src/screens/remote-eye-tracking-page"
let root: Root | null = null,
  host: HTMLDivElement
async function render(path: string) {
  ;(globalThis as any).Worker = class {
    postMessage() {}
    terminate() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  host = document.createElement("div")
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      path === "/trial/remote-eye-tracking"
        ? createElement(RemoteEyeTrackingPage)
        : createElement(EyeTrackingWorkspace, {
            sceneMode: path === "/trial/scene-camera-eye-tracking",
          })
    )
  })
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = null
  host?.remove()
})
test("scene-camera trial is public and shares both v2 eye formats and its first three steps", async () => {
  await render("/trial/scene-camera-eye-tracking")
  expect(host.querySelector("h1")?.textContent).toBe(
    "Scene camera eye tracking"
  )
  const steps = [...host.querySelectorAll(".eye-step-text")].map(
    (e) => e.textContent
  )
  expect(steps).toEqual([
    "Camera",
    "Eye region",
    "Eye model",
    "Scene camera",
    "Calibration",
    "Live scene gaze",
  ])
  const formats = [
    ...host.querySelectorAll<HTMLButtonElement>(".eye-formats button"),
  ]
  expect(formats).toHaveLength(2)
  await act(async () => formats[0].click())
  expect(formats[0].getAttribute("aria-pressed")).toBe("true")
})
test("original trial retains its screen-calibration workflow", async () => {
  await render("/trial")
  expect(host.querySelector("h1")?.textContent).toBe("Screen eye tracking")
  expect(
    [...host.querySelectorAll(".eye-step-text")].map((e) => e.textContent)
  ).toEqual([
    "Camera",
    "Eye region",
    "Eye model",
    "Head tracker",
    "Calibrate",
    "Live gaze",
  ])
})

test("eye and scene panels each reference their own unique heading", async () => {
  await render("/trial/scene-camera-eye-tracking")
  const panels = [...host.querySelectorAll("aside.eye-controls")]
  expect(panels).toHaveLength(2)
  const ids = panels.map((panel) => panel.getAttribute("aria-labelledby"))
  expect(new Set(ids).size).toBe(2)
  for (const panel of panels) {
    expect(panel.querySelector("h2")?.id).toBe(
      panel.getAttribute("aria-labelledby")
    )
  }
})

for (const [path, title] of [
  ["/trial/screen-eye-tracking", "Screen eye tracking"],
  ["/trial/scene-camera-eye-tracking", "Scene camera eye tracking"],
]) {
  test(`${title} offers dashboard navigation through the workspace menu`, async () => {
    await render(path)
    expect(host.querySelector("h1")?.textContent).toBe(title)
    expect(
      host.querySelector('button[popovertarget="scene-trials"]')
    ).toBeTruthy()
    expect(
      host.querySelector('#scene-trials a[href="/dashboard"]')?.textContent
    ).toBe("Dashboard")
    expect(host.textContent).not.toContain("Loading session...")
  })
}
