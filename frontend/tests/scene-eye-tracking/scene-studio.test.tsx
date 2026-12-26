import { afterEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import { act, createElement } from "../../apps/web/node_modules/react"
import {
  createRoot,
  type Root,
} from "../../apps/web/node_modules/react-dom/client"
import { SceneClient } from "../../apps/web/src/features/scene-rig/scene-client"
import { RigCapture } from "../../apps/web/src/features/scene-rig/setup"
import type { SceneMode } from "../../apps/web/src/features/scene-rig/scene.types"

if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement
let root: Root

async function mount(mode: SceneMode, freeze = false) {
  let last = performance.now()
  const client = new SceneClient("http://127.0.0.1")
  client.observe = async () => ({
    width: 640,
    height: 480,
    ids: Array.from({ length: 8 }, (_, i) => i),
    points: [],
  })
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root.render(
      createElement(RigCapture, {
        mode,
        client,
        onCancel() {},
        onCreated() {},
        capture(roles) {
          // Use distinct camera ticks even when the host clock is coarse.
          if (!freeze) last = Math.max(last + 1, performance.now())
          const time = last
          return Object.fromEntries(
            roles.map((role) => [role, { jpeg: "fixture", time }])
          )
        },
      })
    )
  })
}

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

function button(label: string) {
  const found = [...host.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label
  )
  if (!found) throw new Error("Missing button " + label)
  return found
}

async function click(label: string) {
  await act(async () => button(label).click())
}

function expectStep(label: string) {
  const shown = host.querySelectorAll("fieldset:not([hidden])")
  expect(shown).toHaveLength(1)
  expect(shown[0].getAttribute("aria-label")).toBe(label)
}

test("setup exposes the upload notice and keeps placement help in a dismissible eye bubble", async () => {
  await mount("both")
  expect(
    host.querySelector('fieldset[aria-label="Cards"]')?.textContent
  ).toContain("Captures upload a photo")
  const help = host.querySelector<HTMLButtonElement>(
    'button[aria-label="How to capture cards"]'
  )!
  expect(help.hasAttribute("title")).toBe(false)
  expect(help.getAttribute("aria-expanded")).toBe("false")
  await act(async () => help.click())
  const tooltip = document.body.querySelector('[role="tooltip"]')
  expect(tooltip?.id).toBe(help.getAttribute("aria-describedby"))
  expect(tooltip?.textContent?.length).toBeGreaterThan(0)
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
  })
  expect(help.getAttribute("aria-expanded")).toBe("false")
  expect(document.body.querySelector('[role="tooltip"]')).toBeNull()
})

test("a stalled feed cannot advance the card count", async () => {
  await mount("right", true)
  await click("Capture scene")
  await click("Capture scene")
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "needs a fresh frame"
  )
  expect(host.textContent).toContain("Scene · 1 / 10")
  expect(button("Next").disabled).toBe(true)
})

for (const mode of ["left", "right", "both"] as const) {
  test(
    mode +
      " setup shows only the current step and requires every active camera",
    async () => {
      await mount(mode)
      expectStep("Cards")
      const eyes = mode === "both" ? ["left", "right"] : [mode]
      for (const role of ["scene", ...eyes]) {
        expect(button("Next").disabled).toBe(true)
        for (let count = 0; count < 10; count++) await click("Capture " + role)
      }
      await click("Next")
      expectStep("Alignment")
      for (let count = 0; count < 4; count++) {
        expect(button("Next").disabled).toBe(true)
        await click("Capture pose")
      }
      await click("Next")
      expectStep("Measurements")
      for (const eye of ["left", "right"]) {
        expect(!!host.querySelector('[name="' + eye + 'angle"]')).toBe(
          eyes.includes(eye)
        )
      }
    }
  )
}
