import { afterEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { ThemeProvider } =
  await import("../../apps/web/src/components/theme-provider")
const { EyeTrackingWorkspace } =
  await import("../../apps/web/src/screens/eye-tracking-workspace")
const { default: nextConfig } = await import("../../apps/web/next.config")
const { DashboardPage } =
  await import("../../apps/web/src/screens/dashboard-page")
const { CameraResolutionControls } =
  await import("../../apps/web/src/features/eye-tracking/components/camera-source-type")

const host = document.createElement("div")
let root: ReturnType<typeof createRoot>

afterEach(async () => {
  if (root) await act(async () => root.unmount())
  host.remove()
  document.documentElement.classList.remove("light", "dark")
  localStorage.removeItem("v2-shell-test-theme")
  localStorage.removeItem("gazecore-theme")
  localStorage.removeItem("theme")
})

test("resolution controls show crop-and-scale confirmation next to the apply button", async () => {
  let settings = { width: 1152, height: 720, resizeMode: "none" }
  let applied = 0
  const track = {
    id: "scene",
    getSettings: () => settings,
    getCapabilities: () => ({
      width: { min: 96, max: 1536 },
      height: { min: 96, max: 1536 },
      resizeMode: ["none", "crop-and-scale"],
    }),
    getConstraints: () => ({}),
    async applyConstraints(constraints: MediaTrackConstraints) {
      if (
        (
          constraints as MediaTrackConstraints & {
            resizeMode?: { exact?: string }
          }
        ).resizeMode?.exact === "none"
      )
        throw new DOMException("No native mode", "OverconstrainedError")
      settings = { width: 800, height: 600, resizeMode: "crop-and-scale" }
    },
  } as unknown as MediaStreamTrack
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(CameraResolutionControls, {
        label: "Scene camera",
        track,
        onApplied: () => applied++,
      })
    )
  })
  const picker = host.querySelector<HTMLSelectElement>(
    'select[aria-label="Scene camera resolution"]'
  )!
  await act(async () => {
    picker.value = "800x600"
    picker.dispatchEvent(new Event("change", { bubbles: true }))
  })
  const button = [...host.querySelectorAll("button")].find(
    (item) => item.textContent === "Apply resolution"
  )!
  await act(async () => button.click())
  expect(applied).toBe(1)
  expect(button.nextElementSibling?.textContent).toContain(
    "browser crop and scale"
  )
  expect(host.textContent).toContain("Current · 800 × 600")
})

test("the app defaults to dark even when an old light preference exists", async () => {
  localStorage.setItem("theme", "light")
  ;(window as any).matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(ThemeProvider, null, createElement("div", null, "app"))
    )
  })
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  expect(document.documentElement.classList.contains("light")).toBe(false)
})

test("typing D outside a field cannot silently switch the app to light", async () => {
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(ThemeProvider, null, createElement("div", null, "app"))
    )
  })
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "d" }))
  })
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  expect(localStorage.getItem("gazecore-theme")).not.toBe("light")
})

test("the fixed app theme ignores a previously saved light preference", async () => {
  localStorage.setItem("gazecore-theme", "light")
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(
        ThemeProvider,
        { forcedTheme: "dark" },
        createElement("div", null, "app")
      )
    )
  })
  expect(document.documentElement.classList.contains("dark")).toBe(true)
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent("storage", { key: "gazecore-theme", newValue: "light" })
    )
  })
  expect(document.documentElement.classList.contains("dark")).toBe(true)
})

test("screen tracker uses the saved GazeCore theme and can switch back", async () => {
  ;(globalThis as any).Worker = class {
    postMessage() {}
    terminate() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(
        ThemeProvider,
        {
          defaultTheme: "light",
          storageKey: "v2-shell-test-theme",
          disableTransitionOnChange: false,
        },
        createElement(EyeTrackingWorkspace)
      )
    )
  })
  const app = host.querySelector<HTMLElement>(".eye-app")!
  expect(document.documentElement.classList.contains("light")).toBe(true)
  const initial = app.dataset.theme
  const toggle = app.querySelector<HTMLButtonElement>(
    'button[aria-label^="Switch to "]'
  )!
  await act(async () => toggle.click())
  expect(app.dataset.theme).toBe(initial === "dark" ? "light" : "dark")
  expect(localStorage.getItem("gazecore.theme")).toBe(app.dataset.theme)
  await act(async () => toggle.click())
  expect(app.dataset.theme).toBe(initial)
  localStorage.removeItem("gazecore.theme")
})

test("threshold and preview render as separate sibling cards", async () => {
  ;(globalThis as any).Worker = class {
    postMessage() {}
    terminate() {}
  }
  globalThis.requestAnimationFrame = () => 1
  globalThis.cancelAnimationFrame = () => {}
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(
        ThemeProvider,
        {
          defaultTheme: "light",
          storageKey: "v2-shell-test-theme",
          disableTransitionOnChange: false,
        },
        createElement(EyeTrackingWorkspace)
      )
    )
  })
  const column = host.querySelector<HTMLElement>(".eye-preview-column")!
  const thresholdCard = column.querySelector<HTMLElement>(
    ".eye-threshold-controls"
  )!
  const previewCard = column.querySelector<HTMLElement>(".eye-preview-card")!
  const comparison = previewCard.querySelector<HTMLElement>(
    ".eye-pipeline-details"
  )
  expect(thresholdCard.parentElement).toBe(column)
  expect(previewCard.parentElement).toBe(column)
  expect(
    thresholdCard.nextElementSibling?.classList.contains("eye-preview-card")
  ).toBe(true)
  expect(previewCard.querySelector(".eye-preview-heading .sr-only")).toBeNull()
  expect(previewCard.querySelector(".eye-preview")).not.toBeNull()
  expect(comparison).not.toBeNull()
  expect(comparison?.parentElement).toBe(previewCard)
  expect(comparison?.hidden).toBe(true)
  expect(comparison?.querySelectorAll(".eye-thumbnail")).toHaveLength(0)
  expect(thresholdCard.contains(previewCard)).toBe(false)
  expect(host.querySelectorAll(".eye-step-chevron")).toHaveLength(5)
  const stepNames = Array.from(
    host.querySelectorAll(".eye-step-nav button"),
    (button) => button.textContent
  )
  expect(stepNames).toEqual([
    "01Camera",
    "02Eye region",
    "03Eye model",
    "04Head tracker",
    "05Calibrate",
    "06Live gaze",
  ])
  expect(host.querySelectorAll(".eye-viewfinder-corner")).toHaveLength(0)
})

test.each([false, true])(
  "near-eye workspace (scene: %p) switches between one and two camera feeds",
  async (sceneMode) => {
    let workers = 0
    ;(globalThis as any).Worker = class {
      constructor() {
        workers++
      }
      postMessage() {}
      terminate() {
        workers--
      }
    }
    globalThis.requestAnimationFrame = () => 1
    globalThis.cancelAnimationFrame = () => {}
    document.body.append(host)
    await act(async () => {
      root = createRoot(host)
      root.render(createElement(EyeTrackingWorkspace, { sceneMode }))
    })
    const mode = host.querySelector('[aria-label="Eye camera count"]')!
    const [single, two] = [...mode.querySelectorAll("button")]
    expect(single.getAttribute("aria-pressed")).toBe("true")
    expect(workers).toBe(1)
    await act(async () => two.click())
    expect(host.querySelectorAll(".eye-preview-card")).toHaveLength(2)
    expect(host.querySelector('[aria-label="Left eye camera"]')).not.toBeNull()
    expect(host.querySelector('[aria-label="Right eye camera"]')).not.toBeNull()
    expect(workers).toBe(2)
    await act(async () => single.click())
    expect(host.querySelectorAll(".eye-preview-card")).toHaveLength(1)
    expect(workers).toBe(1)
  }
)

test("the screen tracker has a Next page and a permanent v2 redirect", async () => {
  const source = await Bun.file(
    new URL(
      "../../apps/web/src/app/trial/screen-eye-tracking/page.tsx",
      import.meta.url
    )
  ).text()
  expect(source).toContain(`<TrackingClient mode="screen" />`)
  expect(
    (await nextConfig.redirects?.())?.find((route) => route.source === "/v2")
  ).toEqual({
    source: "/v2",
    destination: "/trial/screen-eye-tracking",
    permanent: true,
  })
})

test("dashboard uses one setup card and a workspace menu", async () => {
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(DashboardPage, {
        session: { user: { id: "user-1", email: "kate@example.com" } },
        busy: false,
        loadingKeys: false,
        apiKeys: [],
        newKeyName: "",
        createdApiKey: "",
        message: "",
        error: "",
        onSignOut() {},
        onNewKeyNameChange() {},
        onCreateKey() {},
        onCopyCreatedKey() {},
        onRegenerateKey() {},
        onDeleteKey() {},
      })
    )
  })

  expect(host.querySelector("header")?.textContent).not.toContain("Try it out")
  expect(host.querySelectorAll("#setup-heading")).toHaveLength(1)
  expect(host.querySelector("nav [aria-current]")?.textContent).toBe(
    "Dashboard"
  )
  const paths = [...host.querySelectorAll("nav a")].map((a) =>
    a.getAttribute("href")
  )
  expect(paths).toEqual([
    "/trial/remote-eye-tracking",
    "/trial/screen-eye-tracking",
    "/trial/scene-camera-eye-tracking",
  ])
  expect(host.textContent).not.toContain("Local data")
  expect(host.textContent).not.toContain("Use server processing")
  expect(
    [
      ...host.querySelectorAll('section[aria-labelledby="setup-heading"] a'),
    ].map((a) => a.getAttribute("href"))
  ).toEqual(paths)
  expect(host.textContent).toContain("API keys")
  expect(host.querySelector("#keys-heading")?.closest("details")).toBeNull()
  expect(
    host.querySelector('section[aria-labelledby="keys-heading"] form button')
      ?.textContent
  ).toContain("Create API key")
})

test("API keys show masked records and reveal a new secret only on request", async () => {
  const { ApiKeysPanel } =
    await import("../../apps/web/src/components/dashboard/api-keys-panel")
  document.body.append(host)
  let copied = false
  await act(async () => {
    root = createRoot(host)
    root.render(
      createElement(ApiKeysPanel, {
        busy: false,
        loadingKeys: false,
        apiKeys: [
          {
            id: "private-id",
            name: "Studio",
            start: "gaze_test",
            enabled: true,
          },
        ],
        newKeyName: "Studio",
        createdApiKey: "one-time-fixture",
        onNewKeyNameChange() {},
        onCreateKey() {},
        onCopyCreatedKey() {
          copied = true
        },
        onRegenerateKey() {},
        onDeleteKey() {},
      })
    )
  })
  expect(host.textContent).toContain("1 active")
  expect(host.textContent).toContain("Studio")
  expect(host.textContent).not.toContain("private-id")
  expect(host.textContent).not.toContain("one-time-fixture")
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Show new key"]')!
      .click()
  )
  expect(host.textContent).toContain("one-time-fixture")
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Hide new key"]')!
      .click()
  )
  expect(host.textContent).not.toContain("one-time-fixture")
  host.querySelectorAll("button").forEach((b) => {
    if (b.textContent === "Copy key") b.click()
  })
  expect(copied).toBe(true)
})
