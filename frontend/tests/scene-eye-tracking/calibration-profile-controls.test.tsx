import { afterEach, beforeEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import type { Root } from "../../apps/web/node_modules/react-dom/client"
import { SceneSession } from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import {
  readSceneProfiles,
  saveSceneProfile,
} from "../../apps/web/src/features/scene-eye-tracking/calibration-profiles"
import { useCalibrationProfiles } from "../../apps/web/src/features/scene-eye-tracking/use-calibration-profiles"
import { CalibrationProfileControls } from "../../apps/web/src/features/scene-eye-tracking/calibration-profile-controls"
import { DEFAULT_CAMERA_TRANSFORM } from "../../apps/web/src/features/eye-tracking/camera-transform"
import type {
  SceneProfileRig,
  SceneProfileSetup,
} from "../../apps/web/src/features/scene-eye-tracking/calibration-profiles.types"
import { fitSceneCalibration } from "../../apps/web/src/features/scene-eye-tracking/calibration"
import type { Point } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import { canUseSceneCalibration } from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import { calibrate, collectValidation } from "./fixtures"

if (typeof document === "undefined") GlobalRegistrator.register()
;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
const { act, createElement, useSyncExternalStore } =
  await import("../../apps/web/node_modules/react")
const { createRoot } =
  await import("../../apps/web/node_modules/react-dom/client")
const setup: SceneProfileSetup = {
  fingerprint: "eye-device:model-one:scene-device:640x480",
  trackerFormat: "classic",
  orientation: {
    eye: DEFAULT_CAMERA_TRANSFORM,
    scene: DEFAULT_CAMERA_TRANSFORM,
  },
}
let root: Root | null = null
let host: HTMLDivElement
let openedLive = 0
beforeEach(() => {
  localStorage.clear()
  openedLive = 0
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  host.remove()
})

function Controls({
  session,
  ready = true,
  disabled = false,
  previousController = false,
}: {
  session: SceneSession
  ready?: boolean
  disabled?: boolean
  previousController?: boolean
}) {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
  const controller = useCalibrationProfiles({
    session,
    state,
    setup,
    ready,
    disabled,
    onLoaded: () => {
      openedLive++
    },
  })
  let visibleController = controller
  if (previousController) {
    visibleController = { ...controller, clearError: undefined }
  }
  return createElement(CalibrationProfileControls, {
    controller: visibleController,
  })
}
async function render(
  session: SceneSession,
  ready = true,
  disabled = false,
  previousController = false
) {
  await act(async () =>
    root!.render(
      createElement(Controls, { session, ready, disabled, previousController })
    )
  )
}
async function click(label: string) {
  const button = host.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`
  )!
  expect(button).not.toBeNull()
  expect(button.disabled).toBe(false)
  await act(async () => button.click())
}

async function saveNamedProfile(name: string) {
  await click("Save calibration profile")
  await enterProfileName(name)
  await click("Save new calibration profile")
}

async function enterProfileName(name: string) {
  const input = host.querySelector<HTMLInputElement>(
    '[aria-label="Calibration profile name"]'
  )!
  expect(input).not.toBeNull()
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(input, name)
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

async function chooseSaveDestination(id: string) {
  const select = host.querySelector<HTMLSelectElement>(
    '[aria-label="Save calibration to"]'
  )
  expect(select).not.toBeNull()
  await act(async () => {
    select!.value = id
    select!.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

test("a saved rig can be selected at startup and its mapping waits for the restored camera setup", async () => {
  const profileState = calibrate().s.getSnapshot()
  const calibration = fitSceneCalibration(
    profileState.calibration!.holds.map((hold, index) => {
      const depth = index % 2 ? 0.9 : 0.45
      const feature: Point = [hold.feature[0] + 0.032 / depth, hold.feature[1]]
      const secondEye: Point = [
        hold.feature[0] - 0.032 / depth,
        hold.feature[1],
      ]
      return { ...hold, feature, secondEye }
    })
  )!
  const captureSize = { width: 640, height: 480 }
  const eye = {
    sourceKey: "a".repeat(64),
    captureSize,
    frameDimensions: captureSize,
    transform: DEFAULT_CAMERA_TRANSFORM,
    model: {
      center: [310, 210] as Point,
      radius: 100,
      ready: true,
      residual: 1,
      samples: 50,
      coverage: 1,
    },
    settings: {
      format: "spatial" as const,
      roi: { x: 200, y: 150, width: 220, height: 180 },
      fov: 45,
      radiusMm: 12,
      threshold: 0,
      thresholdMode: "auto" as const,
      corners: null,
    },
  }
  const rig: SceneProfileRig = {
    eye,
    secondEye: { ...eye, sourceKey: "b".repeat(64) },
    scene: {
      sourceKey: "c".repeat(64),
      captureSize,
      transform: DEFAULT_CAMERA_TRANSFORM,
    },
  }
  const savedSetup: SceneProfileSetup = {
    ...setup,
    binocular: true,
    trackerFormat: "spatial",
    rig,
  }
  const saved = saveSceneProfile(
    "Saved headset",
    {
      calibration,
      method: "hand",
      offset: [0.02, -0.01],
      delayMs: 0,
    },
    savedSetup
  )
  const session = new SceneSession()
  session.setBinocular(true)
  let restoredRig: SceneProfileRig | undefined
  function Startup({ ready }: { ready: boolean }) {
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot)
    const controller = useCalibrationProfiles({
      session,
      state,
      setup: ready ? savedSetup : { ...savedSetup, fingerprint: undefined },
      ready,
      disabled: false,
      restoreRig: async (value) => {
        restoredRig = value
      },
      onLoaded: () => {},
    })
    return createElement(CalibrationProfileControls, {
      controller: controller.startup,
    })
  }
  await act(async () => root!.render(createElement(Startup, { ready: false })))
  const select = host.querySelector<HTMLSelectElement>(
    'select[aria-label="Scene calibration profile"]'
  )!
  expect(select.disabled).toBe(false)
  await act(async () => {
    select.value = saved.id
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(restoredRig).toEqual(rig)
  expect(session.getSnapshot().calibration).toBeNull()
  await act(async () => root!.render(createElement(Startup, { ready: true })))
  expect(session.getSnapshot().calibration?.binocular).toEqual(
    calibration.binocular
  )
  expect(session.getSnapshot().offset).toEqual([0.02, -0.01])
  expect(canUseSceneCalibration(session.getSnapshot())).toBe(false)
  expect(host.textContent).toContain("Run the accuracy check")
  expect(readSceneProfiles().profiles[0].setup.rig).toEqual(rig)
})

test("a completed mapping can be saved when the accuracy check has not passed", async () => {
  const { s, id } = calibrate(false)
  const collected = collectValidation(s, id, () => [0.06, -0.04])
  expect(s.getSnapshot().validation?.passed).toBe(false)
  const mapping = s.getSnapshot().calibration
  await render(s)
  await saveNamedProfile("Kate · unchecked")

  const saved = readSceneProfiles().profiles[0]
  expect(saved.calibration.coefficients).toEqual(mapping!.coefficients)
  expect(saved.unverified).toBe(true)
  expect(s.getSnapshot().calibration).toBe(mapping)
  expect(s.getSnapshot().validation?.passed).toBe(false)
  expect(host.textContent).toContain("accuracy not verified")

  await act(async () => s.setOffset([0.03, -0.01]))
  expect(readSceneProfiles().profiles[0].offset).toEqual([0.03, -0.01])
  expect(readSceneProfiles().profiles[0].unverified).toBe(true)
  await act(async () => {
    s.startCapture("validation")
    collectValidation(s, collected.id, () => [-0.03, 0.01])
  })
  expect(s.getSnapshot().validation?.passed).toBe(true)
  expect(readSceneProfiles().profiles[0].unverified).toBe(false)
})

test("saving after cancelling an accuracy check retains the completed mapping", async () => {
  const { s } = calibrate(false)
  const mapping = s.getSnapshot().calibration
  s.cancelCapture()
  await render(s)
  await saveNamedProfile("Pending check")
  expect(readSceneProfiles().profiles[0].calibration.coefficients).toEqual(
    mapping!.coefficients
  )
  expect(readSceneProfiles().profiles[0].unverified).toBe(true)
})

test("save remains disabled before fitting and during active capture", async () => {
  await render(new SceneSession())
  expect(
    host.querySelector<HTMLButtonElement>(
      '[aria-label="Save calibration profile"]'
    )!.disabled
  ).toBe(true)
  const { s } = calibrate(false)
  await render(s)
  expect(
    host.querySelector<HTMLButtonElement>(
      '[aria-label="Save calibration profile"]'
    )!.disabled
  ).toBe(true)
})

test("save provides an inline name and keeps offset changes with that user", async () => {
  const session = calibrate().s
  await render(session)
  await saveNamedProfile("Kate")
  expect(readSceneProfiles().profiles[0]?.name).toBe("Kate")
  expect(host.querySelector("form")).toBeNull()
  await act(async () => session.setOffset([0.1, -0.02]))
  expect(readSceneProfiles().profiles[0].offset).toEqual([0.1, -0.02])
})

test("the last chosen profile loads once after camera setup, without restarting calibration", async () => {
  const previous = calibrate().s.getSnapshot()
  saveSceneProfile(
    "Kate",
    { ...previous, calibration: previous.calibration! },
    setup
  )
  const session = new SceneSession()
  await render(session, false)
  expect(session.getSnapshot().calibration).toBeNull()
  await render(session, true)
  expect(openedLive).toBe(1)
  expect(session.getSnapshot().reusedCalibration).toBe(true)
  expect(session.getSnapshot().capture).toBeNull()
  await act(async () => session.invalidate())
  expect(session.getSnapshot().calibration).toBeNull()
  expect(openedLive).toBe(1)
  expect(host.querySelector<HTMLSelectElement>("select")!.value).toBe("")
})

test("selecting another user restores their offset and controls are locked during recording", async () => {
  const previous = calibrate().s.getSnapshot()
  const kate = saveSceneProfile(
    "Kate",
    { ...previous, calibration: previous.calibration!, offset: [0.02, 0] },
    setup
  )
  saveSceneProfile(
    "Alex",
    { ...previous, calibration: previous.calibration!, offset: [-0.1, 0] },
    setup
  )
  const session = new SceneSession()
  await render(session)
  expect(session.getSnapshot().offset).toEqual([-0.1, 0])
  const select = host.querySelector<HTMLSelectElement>("select")!
  await act(async () => {
    select.value = kate.id
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
  expect(session.getSnapshot().offset).toEqual([0.02, 0])
  await render(session, true, true)
  expect(select.disabled).toBe(true)
  expect(
    [
      ...host.querySelectorAll<HTMLButtonElement>(".scene-profile-row button"),
    ].every((button) => button.disabled)
  ).toBe(true)
})

test("Save offers a new profile even when another profile is loaded", async () => {
  const previous = calibrate().s.getSnapshot()
  const original = saveSceneProfile(
    "Kate",
    { ...previous, calibration: previous.calibration! },
    setup
  )
  const session = new SceneSession()
  await render(session)
  await click("Save calibration profile")

  const destination = host.querySelector<HTMLSelectElement>(
    '[aria-label="Save calibration to"]'
  )!
  expect(destination).not.toBeNull()
  expect(destination.value).toBe("")
  expect([...destination.options].map((option) => option.value)).toEqual([
    "",
    original.id,
  ])
  await enterProfileName("New fit")
  await click("Save new calibration profile")

  const saved = readSceneProfiles()
  expect(saved.profiles).toHaveLength(2)
  expect(saved.profiles.find((profile) => profile.id === original.id)).toEqual(
    original
  )
  expect(
    saved.profiles.find((profile) => profile.name === "New fit")?.id
  ).not.toBe(original.id)
})

test("a recalibrated mapping replaces the chosen profile without loading its old mapping", async () => {
  const previous = calibrate().s.getSnapshot()
  const kate = saveSceneProfile(
    "Kate",
    { ...previous, calibration: previous.calibration!, offset: [0.02, 0] },
    setup
  )
  const alex = saveSceneProfile(
    "Alex",
    { ...previous, calibration: previous.calibration!, offset: [-0.1, 0] },
    setup
  )
  const { s, id } = calibrate(false)
  collectValidation(s, id, () => [0.06, -0.04])
  s.setOffset([0.07, -0.03])
  const currentMapping = s.getSnapshot().calibration
  await render(s)
  expect(host.querySelector<HTMLSelectElement>("select")!.value).toBe("")
  await click("Save calibration profile")
  await chooseSaveDestination(kate.id)

  expect(openedLive).toBe(0)
  expect(s.getSnapshot().calibration).toBe(currentMapping)
  expect(
    readSceneProfiles().profiles.find((profile) => profile.id === kate.id)
  ).toEqual(kate)
  await click("Replace calibration profile")

  const saved = readSceneProfiles()
  const replaced = saved.profiles.find((profile) => profile.id === kate.id)!
  expect(saved.profiles).toHaveLength(2)
  expect(saved.selectedId).toBe(kate.id)
  expect(replaced.name).toBe("Kate")
  expect(replaced.offset).toEqual([0.07, -0.03])
  expect(replaced.calibration.coefficients).toEqual(
    currentMapping!.coefficients
  )
  expect(replaced.unverified).toBe(true)
  expect(saved.profiles.find((profile) => profile.id === alex.id)).toEqual(alex)
  expect(s.getSnapshot().calibration).toBe(currentMapping)
  expect(host.querySelector("form")).toBeNull()
})

test("a duplicate new name keeps the save choices open and cancellation preserves profiles", async () => {
  const previous = calibrate().s.getSnapshot()
  saveSceneProfile(
    "Kate",
    { ...previous, calibration: previous.calibration! },
    setup
  )
  const before = readSceneProfiles()
  await render(calibrate().s)
  await saveNamedProfile("kate")

  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(
    /already exists/i
  )
  expect(host.querySelector("form")).not.toBeNull()
  expect(readSceneProfiles()).toEqual(before)
  await click("Cancel saving profile")
  expect(host.querySelector("form")).toBeNull()
  expect(readSceneProfiles()).toEqual(before)
})

test("choosing Replace clears a duplicate new-name error and saves the current calibration", async () => {
  const previous = calibrate().s.getSnapshot()
  const saved = saveSceneProfile(
    "Ester",
    { ...previous, calibration: previous.calibration! },
    setup
  )
  const session = calibrate().s
  session.setOffset([0.04, -0.03])
  const mapping = session.getSnapshot().calibration
  await render(session)
  await saveNamedProfile("ester")
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/already/i)

  await chooseSaveDestination(saved.id)
  expect(host.querySelector('[role="alert"]') === null).toBe(true)
  await click("Replace calibration profile")

  const profiles = readSceneProfiles().profiles
  expect(profiles).toHaveLength(1)
  expect(profiles[0].id).toBe(saved.id)
  expect(profiles[0].offset).toEqual([0.04, -0.03])
  expect(session.getSnapshot().calibration).toBe(mapping)
  expect(host.querySelector("form")).toBeNull()
})

test("Save supports a previous controller without clearError through create, cancel and replace", async () => {
  const session = calibrate().s
  await render(session, true, false, true)
  await saveNamedProfile("Compatible profile")
  const original = readSceneProfiles().profiles[0]
  expect(original.name).toBe("Compatible profile")

  await click("Save calibration profile")
  await click("Cancel saving profile")
  expect(host.querySelector("form") === null).toBe(true)

  await act(async () => session.setOffset([0.04, -0.03]))
  await click("Save calibration profile")
  await chooseSaveDestination(original.id)
  await click("Replace calibration profile")
  const saved = readSceneProfiles().profiles
  expect(saved).toHaveLength(1)
  expect(saved[0].id).toBe(original.id)
  expect(saved[0].offset).toEqual([0.04, -0.03])
})

test("legacy and mismatched camera profiles require explicit unverified loading", async () => {
  const previous = calibrate().s.getSnapshot()
  const legacy = saveSceneProfile(
    "Legacy",
    { ...previous, calibration: previous.calibration! },
    { ...setup, fingerprint: undefined }
  )
  const mismatch = saveSceneProfile(
    "Other camera",
    { ...previous, calibration: previous.calibration! },
    { ...setup, fingerprint: "different-camera-model" }
  )
  const session = new SceneSession()
  await render(session)
  expect(session.getSnapshot().calibration).toBeNull()
  expect(openedLive).toBe(0)
  const select = host.querySelector<HTMLSelectElement>("select")!
  for (const profile of [legacy, mismatch]) {
    await act(async () => {
      select.value = profile.id
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(session.getSnapshot().calibration).not.toBeNull()
    expect(session.getSnapshot().reusedCalibration).toBe(false)
    expect(session.getSnapshot().validation).toBeNull()
    expect(host.textContent).toContain("accuracy not verified")
  }
})
