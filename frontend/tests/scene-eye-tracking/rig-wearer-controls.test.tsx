import { expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
if (typeof document === "undefined") GlobalRegistrator.register()
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement, useState } =
  await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const { RigWearer, WearerCardKit } =
  await import("../../apps/web/src/features/scene-eye-tracking/rig-wearer-controls")
import type { MeasuredRigProfile } from "../../apps/web/src/features/scene-eye-tracking/rig-profile"
import { saveRigProfile } from "../../apps/web/src/features/scene-eye-tracking/rig-profile"
import { SceneSession } from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import { useWearerMemory } from "../../apps/web/src/features/scene-eye-tracking/use-wearer-memory"
import { rememberWearer } from "../../apps/web/src/features/scene-eye-tracking/rig-wearer-memory"
import type { SceneProfileEye } from "../../apps/web/src/features/scene-eye-tracking/calibration-profiles.types"
const lens = {
  width: 800,
  height: 600,
  fx: 600,
  fy: 600,
  cx: 400,
  cy: 300,
  distortion: [0, 0, 0, 0, 0],
}
const profile: MeasuredRigProfile = {
  version: 1,
  id: "test-rig",
  name: "Desk",
  mounts: { left: "A", right: "B" },
  cameraKey: "test",
  quality: { left: 0.1, right: 0.1, scene: 0.1, alignment: 0.2 },
  lenses: { left: lens, right: lens, scene: lens },
  poses: {
    left: {
      rotation: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
      translation: [-32, 0, 60],
    },
    right: {
      rotation: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
      translation: [32, 0, 60],
    },
  },
}
test("wearer resume waits for all three sources, checks the restored eyes and never carries a validation pass across reloads", async () => {
  localStorage.clear()
  const rig = { ...profile, cameraKey: "f".repeat(64) }
  saveRigProfile(rig)
  const captureSize = { width: 800, height: 600 }
  const transform = { rotation: 0, mirrorX: false, mirrorY: false }
  const eye: SceneProfileEye = {
    sourceKey: "a".repeat(64),
    captureSize,
    transform,
    frameDimensions: captureSize,
    model: {
      center: [400, 300],
      samples: 50,
      radius: 152,
      residual: 0.4,
      ready: true,
      coverage: 1,
    },
    settings: {
      format: "spatial",
      roi: { x: 0, y: 0, ...captureSize },
      threshold: 0,
      thresholdMode: "auto",
      fov: 45,
      radiusMm: 12,
      corners: null,
    },
  }
  const setup = {
    eye,
    secondEye: { ...eye, sourceKey: "b".repeat(64) },
    scene: { captureSize, transform, sourceKey: "c".repeat(64) },
  }
  rememberWearer(rig, setup, {
    rigId: rig.id,
    sceneLens: lens,
    poses: rig.poses,
    offsetDegrees: { left: [2, 1], right: [-1, 2] },
    directionOnly: true,
  })
  rememberWearer(rig, setup, {
    rigId: rig.id,
    sceneLens: lens,
    poses: rig.poses,
    offsetDegrees: { left: [4, 3], right: [1, -2] },
  })
  const session = new SceneSession()
  session.setBinocular(true)
  const host = document.createElement("div")
  const root = createRoot(host)
  let liveCount = 0
  let connected = false
  let wrongModel = false
  let cameraKey = ""
  function Resume() {
    const [selected, onSelect] = useState<MeasuredRigProfile | null>(null)
    const memory = useWearerMemory({
      cameraKey,
      rig: selected,
      session,
      ready: !!cameraKey,
      disabled: false,
      onSelect,
      onLive: () => {
        liveCount++
      },
      capture: async () =>
        wrongModel
          ? { ...setup, eye: { ...eye, model: { ...eye.model, radius: 120 } } }
          : setup,
      restore: async (saved) => {
        connected = JSON.stringify(saved) === JSON.stringify(setup)
      },
    })
    return createElement(
      "div",
      null,
      createElement("button", { onClick: memory.resume }, memory.message),
      createElement(
        "button",
        { onClick: () => memory.select("Wearer 2") },
        "Switch"
      )
    )
  }
  try {
    await act(async () => root.render(createElement(Resume)))
    const resume = () => act(async () => host.querySelector("button")!.click())
    await resume()
    expect(connected).toBe(true)
    expect(liveCount).toBe(0)
    cameraKey = "d".repeat(64)
    await act(async () => root.render(createElement(Resume)))
    expect(host.textContent).toMatch(/orientation changed/)
    expect(session.getSnapshot().measuredWearer).toBeFalsy()
    cameraKey = rig.cameraKey
    wrongModel = true
    await resume()
    expect(host.textContent).toMatch(/models or camera settings differ/)
    expect(liveCount).toBe(0)
    wrongModel = false
    await resume()
    expect(liveCount).toBe(1)
    expect(session.getSnapshot().measuredWearer?.directionOnly).toBe(true)
    expect(session.getSnapshot().validation).toBeNull()
    expect(session.getSnapshot().reusedCalibration).toBe(true)
    await act(async () => host.querySelectorAll("button")[1]!.click())
    await resume()
    expect(liveCount).toBe(2)
    expect(session.getSnapshot().measuredWearer?.offsetDegrees.left).toEqual([
      4, 3,
    ])
    expect(session.getSnapshot().measuredWearer?.directionOnly).toBeUndefined()
    wrongModel = true
    await resume()
    expect(session.getSnapshot().measuredWearer).toBeNull()
  } finally {
    await act(async () => root.unmount())
    localStorage.clear()
  }
})
test("requires the actual first card measurement before starting wearer calibration", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        createElement(RigWearer, {
          profile,
          readSample: () => null,
          onVerified: () => {
            throw Error("no verified hold")
          },
          onReset: () => {},
        })
      )
    )
    const capture = [...host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Capture first dot")
    )
    expect(capture).toBeDefined()
    expect(capture!.disabled).toBe(true)
    expect(host.querySelector('input[type="number"]')).not.toBeNull()
    expect(host.textContent).toMatch(/print/i)
    expect(host.textContent).toMatch(/display|screen/i)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

test("prepares separate labeled cards before connecting a camera and lets the wearer confirm a prepared first card", async () => {
  sessionStorage.clear()
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(WearerCardKit)))
    const fields = host.querySelectorAll<HTMLInputElement>(
      'input[aria-label$="actual measurement"]'
    )
    expect(fields).toHaveLength(2)
    expect(
      [...host.querySelectorAll("a")].filter(
        (b) => b.textContent === "Print card"
      )
    ).toHaveLength(2)
    expect(
      [...host.querySelectorAll("a")].filter((b) =>
        b.textContent?.includes("screen board")
      )
    ).toHaveLength(2)
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(fields[0], "91")
      fields[0].dispatchEvent(new Event("input", { bubbles: true }))
      fields[0].dispatchEvent(new Event("change", { bubbles: true }))
    })
    await act(async () =>
      root.render(
        createElement(RigWearer, {
          profile,
          readSample: () => null,
          onVerified: () => {},
          onReset: () => {},
        })
      )
    )
    const buttons = [...host.querySelectorAll("button")]
    const usePrepared = buttons.find((b) => b.textContent?.includes("13 mm"))
    const capture = buttons.find((b) => b.textContent === "Capture first dot")!
    expect(capture.disabled).toBe(true)
    expect(usePrepared).toBeDefined()
    await act(async () => usePrepared!.click())
    expect(capture.disabled).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    sessionStorage.clear()
  }
})
