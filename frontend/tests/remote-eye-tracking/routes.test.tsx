import { afterEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
if (typeof document === "undefined") {
  GlobalRegistrator.register()
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { RemoteEyeTrackingPage } =
  await import("../../apps/web/src/screens/remote-eye-tracking-page")
const { default: nextConfig } = await import("../../apps/web/next.config")
let root: ReturnType<typeof createRoot> | null = null
let host: HTMLDivElement
const buttons = () => [...host.querySelectorAll("button")]
const cameraChoices = [
  "Mobile eye tracker",
  "Webcam-based eye tracker",
  "IR webcam-based eye tracker",
]

async function chooseCamera(title: string) {
  const button = buttons().find(
    (candidate) => candidate.getAttribute("aria-label") === title
  )
  if (!button) {
    throw new Error(`Missing camera choice: ${title}`)
  }
  await act(async () => button.click())
}

async function render() {
  host = document.createElement("div")
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(createElement(RemoteEyeTrackingPage))
  })
}
afterEach(async () => {
  if (root) {
    await act(async () => root?.unmount())
  }
  root = null
  host?.remove()
})
test("the remote workspace offers all three camera choices before requesting a camera", async () => {
  await render()
  expect(host.querySelector("h1")?.textContent).toBe("Remote eye tracking")
  expect(
    buttons().filter((button) => button.classList.contains("remote-mode-card"))
  ).toHaveLength(3)
  const menu = host.querySelector('nav[aria-label="Workspace"]')
  expect(menu).not.toBeNull()
  const brand = host.querySelector("button.eye-brand")
  expect(brand?.querySelector(".eye-logo")).not.toBeNull()
  expect(brand?.getAttribute("popovertarget")).toBe(menu!.id)
  for (const route of ["screen-eye-tracking", "scene-camera-eye-tracking"]) {
    expect(menu!.querySelector(`a[href="/trial/${route}"]`)).not.toBeNull()
  }
  expect(host.querySelector('a[href="/dashboard"]')).not.toBeNull()
  expect(host.textContent).not.toContain("Loading session")
  for (const title of cameraChoices) {
    expect(
      buttons().some((button) => button.getAttribute("aria-label") === title)
    ).toBe(true)
  }
  expect(host.querySelector("video")?.srcObject).toBeNull()
  await chooseCamera("Mobile eye tracker")
  expect(
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="Continue to calibration"]'
    )?.disabled
  ).toBe(true)
  expect(host.textContent).toContain("HTTPS")
  expect(host.textContent).toContain("Live head tracking")
  const start = host.querySelector('button[aria-label="Start camera"]')
  expect(start?.textContent).toBe("Start camera")
  expect(start?.querySelector(".remote-tooltip")).toBeNull()
  const vectors = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Show tracking vectors"]'
  )
  expect(vectors?.getAttribute("aria-pressed")).toBe("false")
  await act(async () => vectors!.click())
  expect(vectors?.getAttribute("aria-pressed")).toBe("true")
  expect(vectors?.getAttribute("aria-label")).toBe("Hide tracking vectors")
})
test("compact navigation respects setup prerequisites and returns to camera choices", async () => {
  await render()
  await chooseCamera("Webcam-based eye tracker")
  const picker = host.querySelector<HTMLSelectElement>(
    'select[aria-label="Go to setup step"]'
  )!
  expect(picker.value).toBe("1")
  expect(
    picker.querySelector<HTMLOptionElement>('option[value="3"]')?.disabled
  ).toBe(true)
  await act(async () => {
    picker.value = "0"
    picker.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(host.querySelectorAll(".remote-mode-card")).toHaveLength(3)
  expect(host.querySelector("video")?.srcObject).toBeNull()
})
test("changing the camera concept replaces its instructions and motion reference", async () => {
  await render()
  await chooseCamera("IR webcam-based eye tracker")
  expect(host.textContent).toContain("Live head tracking")
  expect(host.textContent).toContain("Eyes and pupil thresholds are automatic")
  await act(async () =>
    buttons()
      .find((button) => button.textContent === "Change setup")!
      .click()
  )
  expect(
    buttons().filter((button) => button.classList.contains("remote-mode-card"))
  ).toHaveLength(3)
  await chooseCamera("Webcam-based eye tracker")
  expect(host.textContent).toContain("Live head tracking")
  expect(host.textContent).toContain(
    "Center the lens above or below the display"
  )
})
test("public pages stay on the landing site and tracker aliases use canonical routes", async () => {
  expect(await nextConfig.redirects?.()).toEqual([
    {
      source: "/blog/:path*",
      destination: "https://gaze-core.vercel.app/blog/:path*",
      permanent: false,
    },
    {
      source: "/download",
      destination: "https://gaze-core.vercel.app/download",
      permanent: false,
    },
    {
      source: "/v2",
      destination: "/trial/screen-eye-tracking",
      permanent: true,
    },
    {
      source: "/trial",
      destination: "/trial/screen-eye-tracking",
      permanent: true,
    },
    {
      source: "/trials",
      destination: "/trial/screen-eye-tracking",
      permanent: true,
    },
    {
      source: "/trials/remote-eye-tracking",
      destination: "/trial/remote-eye-tracking",
      permanent: true,
    },
  ])
})

test.each([
  ["screen-eye-tracking", "screen"],
  ["remote-eye-tracking", "remote"],
  ["scene-camera-eye-tracking", "scene"],
])("Next route %s selects the %s browser tracker", async (route, mode) => {
  const source = await Bun.file(
    new URL(`../../apps/web/src/app/trial/${route}/page.tsx`, import.meta.url)
  ).text()
  expect(source).toContain(`<TrackingClient mode="${mode}" />`)
  expect(source).not.toContain("Auth")
})

test("camera screens load behind a client boundary without server rendering", async () => {
  const source = await Bun.file(
    new URL(
      "../../apps/web/src/components/tracking-client.tsx",
      import.meta.url
    )
  ).text()
  expect(source).toMatch(/^"use client"/)
  expect(source.match(/ssr: false/g)).toHaveLength(3)
})

test("resizing before choosing a setup leaves all camera cards available", async () => {
  await render()
  await act(async () => window.dispatchEvent(new Event("resize")))
  expect(
    buttons().filter((button) => button.classList.contains("remote-mode-card"))
  ).toHaveLength(3)
  expect(host.querySelector(".remote-workspace")?.hasAttribute("hidden")).toBe(
    true
  )
})

// A camera list must be reachable without connecting the default camera first.
test("camera selection and permission unlock are available before tracking starts", async () => {
  await render()
  await chooseCamera("IR webcam-based eye tracker")
  expect(host.querySelector('select[aria-label="Camera"]')).not.toBeNull()
  expect(
    buttons().some(
      (button) => button.getAttribute("aria-label") === "Discover cameras"
    )
  ).toBe(true)
  expect(host.querySelector("video")?.srcObject).toBeNull()
})

test.each(cameraChoices)(
  "the setup back arrow returns %s to camera choices",
  async (title) => {
    await render()
    await chooseCamera(title)
    const back = host.querySelector<HTMLButtonElement>(
      '.remote-page-heading button[aria-label="Back to camera choices"]'
    )
    expect(back).not.toBeNull()
    expect(host.querySelector('a[href="/dashboard"]')).not.toBeNull()
    expect(
      host.querySelector('nav a[href="/trial/scene-camera-eye-tracking"]')
    ).not.toBeNull()
    const video = host.querySelector("video")
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Switch to Latte"]')!
        .click()
    )
    expect(localStorage.getItem("gazecore.theme")).toBe("light")
    expect(host.querySelector("main")?.dataset.theme).toBe("light")
    expect(host.querySelector("video")).toBe(video)
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[aria-label="Switch to Espresso"]')!
        .click()
    )
    await act(async () => back!.click())
    expect(host.querySelector("h1")?.textContent).toBe("Remote eye tracking")
    expect(host.querySelectorAll(".remote-mode-card")).toHaveLength(3)
    expect(
      host.querySelector(".remote-workspace")?.hasAttribute("hidden")
    ).toBe(true)
    expect(
      host.querySelector('nav a[href="/trial/screen-eye-tracking"]')
    ).not.toBeNull()
  }
)

test("scene uses the signed-in rig client while screen stays local and Remote stays isolated", async () => {
  const source = (name: string) =>
    Bun.file(new URL("../../apps/web/src/" + name, import.meta.url)).text()
  const client = await source("components/tracking-client.tsx")
  const local = client.indexOf('if (mode !== "remote")')
  const setup = client.indexOf("configurePreview(")
  expect(local).toBeGreaterThan(0)
  expect(setup).toBeGreaterThan(local)
  const scene = client.indexOf('if (mode === "scene")')
  expect(scene).toBeGreaterThan(0)
  expect(local).toBeGreaterThan(scene)
  expect(client.slice(scene, local)).toContain("<SceneStudio")
  expect(client.slice(scene, local)).toContain("getBackendBaseUrl()")
  expect(client.slice(local, setup)).toContain("<EyeTrackingWorkspace")
  expect(client).not.toContain("sceneMode=")
  const workspace = await source("screens/eye-tracking-workspace.tsx")
  expect(workspace).toContain("useTracker()")
  for (const path of [
    "screens/eye-tracking-workspace.tsx",
    "features/eye-tracking/use-tracker.ts",
  ]) {
    expect(await source(path)).not.toMatch(
      /useServerPoint|serverCalibration|trackingTicket|\/api\/tracking\//
    )
  }
})
