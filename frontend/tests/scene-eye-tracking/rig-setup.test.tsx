import { afterEach, beforeEach, expect, test } from "bun:test"
import { projectedCard } from "./projected-card"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import type { Root } from "../../apps/web/node_modules/react-dom/client"
import {
  renderRigBoard,
  type RigBoard,
} from "../../apps/web/src/features/scene-eye-tracking/rig-vision"
import { RigSetupCapture } from "../../apps/web/src/features/scene-eye-tracking/rig-setup-capture"
import { RigSetup } from "../../apps/web/src/features/scene-eye-tracking/rig-setup"
import { RigFixtureMeasurements } from "../../apps/web/src/features/scene-eye-tracking/rig-setup-fixture"
import { RigBoardTool } from "../../apps/web/src/features/scene-eye-tracking/rig-setup-board"
import { drawBoardPage } from "../../apps/web/src/features/scene-eye-tracking/rig-setup-card"
import {
  saveRigProfile,
  readRigProfiles,
  type MeasuredRigProfile,
} from "../../apps/web/src/features/scene-eye-tracking/rig-profile"

if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement } = await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
let root: Root
let host: HTMLDivElement
beforeEach(() => {
  localStorage.clear()
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})
const key = "c".repeat(64)
test("a user explicitly confirms both mount settings before reusing a measured profile", async () => {
  const lens = {
    width: 640,
    height: 480,
    fx: 500,
    fy: 500,
    cx: 319,
    cy: 239,
    distortion: [0, 0, 0, 0, 0],
  }
  const pose = {
    rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    translation: [20, 10, 5],
  } as MeasuredRigProfile["poses"]["left"]
  saveRigProfile({
    version: 1,
    id: "rig-a",
    name: "Desk",
    cameraKey: key,
    mounts: { left: "L2", right: "R3" },
    poses: { left: pose, right: pose },
    lenses: { left: lens, right: lens, scene: lens },
    quality: { left: 1, right: 1, scene: 1, alignment: 1 },
  })
  const selected: (string | null)[] = []
  const render = (cameraKey: string) =>
    act(async () =>
      root.render(
        createElement(RigSetup, {
          cameraKey,
          getImages: () => null,
          onSelect: (p) => selected.push(p?.name ?? null),
        })
      )
    )
  await render(key)
  expect(host.textContent).toMatch(/L2.*R3/)
  const select = host.querySelector("select")!
  expect(select.value).toBe("")
  const use = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Use this mount")
  )!
  expect(use.disabled).toBe(true)
  await act(async () => {
    select.value = "rig-a"
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(selected).not.toContain("Desk")
  await act(async () => use.click())
  expect(selected.at(-1)).toBe("Desk")
  await render("d".repeat(64))
  expect(host.textContent).not.toMatch(/L2.*R3/)
  expect(selected.at(-1)).toBe(null)
})
test("the board tool converts a measured cut-card width separately from its nominal print size", async () => {
  const changes: number[] = []
  await act(async () =>
    root.render(
      createElement(RigBoardTool, {
        board: { rows: 5, columns: 7, squareMm: 0 },
        label: "Scene",
        onChange: (b) => changes.push(b.squareMm),
      })
    )
  )
  const select = host.querySelector<HTMLSelectElement>(
    '[aria-label="Scene measured span"]'
  )!
  await act(async () => {
    select.value = "card"
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  const inp = host.querySelector<HTMLInputElement>(
    '[aria-label="Scene actual measurement"]'
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(inp, "90")
    inp.dispatchEvent(new Event("input", { bubbles: true }))
    inp.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(changes.at(-1)).toBe(10)
})
test("printed role cards preserve exact grid aspect, margins, and optional center target", () => {
  const doc = document.implementation.createHTMLDocument("card")
  drawBoardPage(
    doc,
    "Left eye",
    "data:image/png;base64,AAAA",
    { columns: 7, rows: 5, squareMm: 2 },
    false
  )
  expect(doc.querySelector("figure")?.style.width).toBe("18mm")
  expect(doc.querySelector("figure")?.style.height).toBe("14mm")
  expect(doc.querySelector("img")?.style.width).toBe("14mm")
  expect(doc.querySelector("img")?.style.height).toBe("10mm")
  expect(doc.querySelector("figure")?.textContent).toContain("Left eye")
  expect(doc.querySelector("[data-fixation]")).toBeNull()
  drawBoardPage(
    doc,
    "Wearer target",
    "data:image/png;base64,AAAA",
    { columns: 7, rows: 5, squareMm: 10 },
    true
  )
  expect(doc.querySelector("[data-fixation]")?.getAttribute("aria-label")).toBe(
    "Fixation point"
  )
})
test("connecting the first camera trio preserves the paper card measurements already entered on the bench", async () => {
  const render = (cameraKey: string | null) =>
    act(async () =>
      root.render(
        createElement(RigSetup, {
          cameraKey,
          getImages: () => null,
          onSelect: () => {},
        })
      )
    )
  await render(null)
  const start = Array.from(host.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Measure a new rig")
  )!
  await act(async () => start.click())
  const inp = host.querySelector<HTMLInputElement>(
    '[aria-label="Left eye card actual measurement"]'
  )!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(inp, "2.1")
    inp.dispatchEvent(new Event("input", { bubbles: true }))
    inp.dispatchEvent(new Event("change", { bubbles: true }))
  })
  await render(key)
  expect(
    host.querySelector<HTMLInputElement>(
      '[aria-label="Left eye card actual measurement"]'
    )?.value
  ).toBe("2.1")
  await render("d".repeat(64))
  expect(
    host.querySelector('[aria-label="Left eye card actual measurement"]')
  ).toBeNull()
})

test("the ESP fixture card can be checked before entering its dimensions", async () => {
  const requested: string[][] = []
  let sceneFrame: ImageData | undefined
  await act(async () =>
    root.render(
      createElement(RigSetup, {
        cameraKey: null,
        getImages: (roles) => {
          requested.push([...roles])
          return sceneFrame ? { scene: sceneFrame } : null
        },
        onSelect: () => {},
      })
    )
  )
  const button = (name: string) =>
    [...host.querySelectorAll("button")].find(
      (element) => element.textContent?.trim() === name
    )!
  await act(async () => button("Measure a new rig").click())
  await act(async () => button("Scene card").click())
  expect(button("Check card in camera")).toBeDefined()
  await act(async () => button("Check card in camera").click())
  expect(requested).toEqual([["scene"]])
  expect(
    host.querySelector('[aria-label="Scene camera preview"]')
  ).not.toBeNull()
  expect(host.textContent).toContain("Waiting for fresh frames from Scene")
  expect(button("Start automatic capture")).toBeUndefined()

  sceneFrame = await projectedCard("scene", 8, [0, 0, 200])
  const until = performance.now() + 3500
  while (
    !host.textContent?.includes("Aim for 24 px per square") &&
    performance.now() < until
  ) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80))
    })
  }
  const status = [...host.querySelectorAll('[role="status"]')].find((node) =>
    node.textContent?.includes("Board detected")
  )?.textContent
  expect(status).toMatch(/Board detected.*about 19 px per square at 640 × 480/)
  expect(status).toContain("Aim for 24 px per square")
})

test("the wire fixture uses the ESP housing edge and computes upright cards along both eye branches", async () => {
  const board = { columns: 7, rows: 5, squareMm: 4 }
  const results: unknown[] = []
  await act(async () =>
    root.render(
      createElement(RigFixtureMeasurements, {
        boards: { left: board, right: board, scene: { ...board, squareMm: 8 } },
        initialFaces: null,
        onDone: (faces) => results.push(faces),
      })
    )
  )
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )!.set!
  const input = (label: string) =>
    host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
  const submit = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Use wire measurements")
  )
  expect(submit).toBeDefined()
  await act(async () => submit!.click())
  expect(results).toHaveLength(0)
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/ESP/)
  const readings = {
    "Y center to ESP housing edge": "35",
    "ESP housing edge to T center": "75",
    "ESP card center height": "25",
    "Left eye branch distance": "30",
    "Left eye branch angle": "90",
    "Left eye card center height": "25",
    "Right eye branch distance": "40",
    "Right eye branch angle": "-120",
    "Right eye card center height": "22",
  }
  await act(async () => {
    for (const [label, value] of Object.entries(readings)) {
      const element = input(label)
      setValue.call(element, value)
      element.dispatchEvent(new Event("input", { bubbles: true }))
      element.dispatchEvent(new Event("change", { bubbles: true }))
    }
    for (const [role, side] of [
      ["Left eye", "right"],
      ["Right eye", "left"],
    ]) {
      const select = host.querySelector<HTMLSelectElement>(
        `[aria-label="${role} camera side of wire"]`
      )!
      select.value = side!
      select.dispatchEvent(new Event("change", { bubbles: true }))
    }
  })
  await act(async () => submit!.click())
  expect(results).toHaveLength(1)
  expect(results[0]).toMatchObject({
    scene: { origin: [28, 45, 110], xCorner: [-28, 45, 110] },
  })
})

test("automatic capture accepts distinct stationary real checkerboards, rejects repeated views and cancels an obsolete fit", async () => {
  const native = globalThis.ImageData
  if (!native) {
    Object.defineProperty(globalThis, "ImageData", {
      configurable: true,
      value: class {
        data: Uint8ClampedArray
        constructor(
          public width: number,
          public height: number
        ) {
          this.data = new Uint8ClampedArray(width * height * 4)
        }
      },
    })
  }
  try {
    const board: RigBoard = { role: "left", rows: 5, columns: 7, squareMm: 2 }
    const raster = await renderRigBoard(board)
    function shifted(offset: number) {
      const img = new ImageData(raster.width + 240, raster.height + 100)
      img.data.fill(255)
      for (let y = 0; y < raster.height; y++) {
        img.data.set(
          raster.data.subarray(
            y * raster.width * 4,
            (y + 1) * raster.width * 4
          ),
          ((y + 50) * img.width + offset) * 4
        )
      }
      return img
    }
    let frame = shifted(20)
    let signal: AbortSignal | undefined
    let finish: (() => void) | undefined
    const fit = async (_: unknown, s: AbortSignal) => {
      signal = s
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    const props = {
      roles: ["left"] as const,
      boards: { left: board, right: board, scene: board },
      getImages: (roles: readonly string[]) =>
        roles?.join(",") === "left" ? { left: frame } : null,
      minimum: 3,
      onFit: fit,
    }
    await act(async () => root.render(createElement(RigSetupCapture, props)))
    const button = (name: string) =>
      [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(name)
      )!
    async function waitFor(text: string) {
      const until = performance.now() + 3500
      while (!host.textContent?.includes(text) && performance.now() < until) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80))
        })
      }
      expect(host.textContent).toContain(text)
    }
    await waitFor("Board detected")
    await act(async () => button("Start automatic capture").click())
    await waitFor("1 / 3")
    await waitFor("Pose already captured")
    frame = shifted(100)
    await waitFor("2 / 3")
    frame = shifted(190)
    await waitFor("3 / 3")
    await act(async () => button("Check fit").click())
    await act(async () =>
      root.render(createElement(RigSetupCapture, { ...props, disabled: true }))
    )
    expect(signal?.aborted).toBe(true)
    await act(async () => finish?.())
  } finally {
    if (!native) {
      Reflect.deleteProperty(globalThis, "ImageData")
    }
  }
}, 16000)

test("the alignment stage waits for the missing role instead of processing a partial triplet", async () => {
  const board = { columns: 7, rows: 5, squareMm: 2 }
  const partial = {
    left: { width: 1, height: 1, data: new Uint8ClampedArray(4) } as ImageData,
  }
  await act(async () =>
    root.render(
      createElement(RigSetupCapture, {
        roles: ["left", "right", "scene"],
        boards: { left: board, right: board, scene: board },
        getImages: () => partial,
        minimum: 4,
        onFit: async () => {},
      })
    )
  )
  expect(host.querySelector('[role="status"]')?.textContent).toMatch(
    /waiting.*right eye.*scene/i
  )
  expect(host.textContent).toContain("0 / 4")
})
test("factory transfer shows both mount marks and requires all physical confirmations before binding a local copy", async () => {
  const lens = {
    width: 640,
    height: 480,
    fx: 600,
    fy: 600,
    cx: 320,
    cy: 240,
    distortion: [0, 0, 0, 0, 0],
  }
  const pose = {
    rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    translation: [30, 0, 0],
  }
  const mode = {
    captureWidth: 640,
    captureHeight: 480,
    width: 640,
    height: 480,
    rotation: 0,
    mirrorX: false,
    mirrorY: false,
  }
  const modes = { left: mode, right: mode, scene: mode }
  const factory = {
    version: 1,
    id: "factory",
    name: "Kit",
    cameraKey: "f".repeat(64),
    cameraModes: modes,
    mounts: { left: "L4 red", right: "R2 green" },
    lenses: { left: lens, right: lens, scene: lens },
    poses: { left: pose, right: pose },
    quality: { left: 1, right: 1, scene: 1, alignment: 1 },
  }
  const local = "d".repeat(64)
  const selected: unknown[] = []
  await act(async () =>
    root.render(
      createElement(RigSetup, {
        cameraKey: local,
        cameraModes: modes,
        getImages: () => null,
        onSelect: (p) => {
          selected.push(p)
        },
      })
    )
  )
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [
      new File([JSON.stringify(factory)], "factory.json", {
        type: "application/json",
      }),
    ],
  })
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(host.textContent).toContain("L4 red")
  expect(host.textContent).toContain("R2 green")
  const button = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Bind to these cameras")
  )!
  expect(button.disabled).toBe(true)
  expect(localStorage.length).toBe(0)
  const boxes = [
    ...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ]
  expect(boxes).toHaveLength(3)
  await act(async () => {
    boxes[0].click()
    boxes[1].click()
  })
  expect(button.disabled).toBe(true)
  await act(async () => boxes[2].click())
  await act(async () => button.click())
  const profile = readRigProfiles(local)[0]
  expect(profile.cameraKey).toBe(local)
  expect(profile.id).not.toBe(factory.id)
  expect(profile.cameraModes).toEqual(modes)
  expect(profile.poses).toEqual(factory.poses)
  expect(selected.filter(Boolean)).toEqual([])
})

test("the three-card check identifies swapped prints, recovers and clears stale results", async () => {
  const board = { columns: 7, rows: 5, squareMm: 4 }
  const left = await projectedCard("left", 4, [0, 0, 65])
  const right = await projectedCard("right", 4, [0, 0, 65])
  const scene = await projectedCard("scene", 8, [0, 0, 130])
  let images: { left: ImageData; right: ImageData; scene: ImageData } | null = {
    left,
    right: left,
    scene,
  }
  const waitFor = async (message: string) => {
    const until = performance.now() + 4000
    while (!host.textContent?.includes(message) && performance.now() < until) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 80))
      })
    }
    expect(host.textContent).toContain(message)
  }
  await act(async () =>
    root.render(
      createElement(RigSetupCapture, {
        roles: ["left", "right", "scene"],
        boards: {
          left: { ...board, role: "left" },
          right: { ...board, role: "right" },
          scene: { ...board, role: "scene", squareMm: 8 },
        },
        getImages: () => images,
      })
    )
  )
  await waitFor("The left card is visible")
  expect(host.textContent?.match(/Board detected/g)).toHaveLength(2)
  expect(host.textContent).not.toContain("All three cards detected")
  images = { left, right, scene }
  await waitFor("All three cards detected")
  expect(host.textContent?.match(/Board detected/g)).toHaveLength(3)
  images = null
  await waitFor("Waiting for fresh frames")
  expect(host.textContent).not.toContain("Board detected")
}, 15000)
