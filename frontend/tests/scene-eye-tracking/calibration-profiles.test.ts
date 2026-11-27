import { beforeEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import { calibrate } from "./fixtures"
import {
  SceneSession,
  canUseSceneCalibration,
} from "../../apps/web/src/features/scene-eye-tracking/scene-session"
import {
  SCENE_PROFILE_STORAGE_KEY,
  readSceneProfiles,
  saveSceneProfile,
  deleteSceneProfile,
  selectSceneProfile,
  sceneProfileSetupIssue,
} from "../../apps/web/src/features/scene-eye-tracking/calibration-profiles"
import { DEFAULT_CAMERA_TRANSFORM } from "../../apps/web/src/features/eye-tracking/camera-transform"
import {
  fitSceneCalibration,
  mapSceneGaze,
} from "../../apps/web/src/features/scene-eye-tracking/calibration"
import type { Point } from "../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type { SceneProfileSetup } from "../../apps/web/src/features/scene-eye-tracking/calibration-profiles.types"
import {
  captureSceneProfileRig,
  restoreSceneProfileRig,
} from "../../apps/web/src/features/scene-eye-tracking/scene-profile-rig"
import type { SceneCamera } from "../../apps/web/src/features/scene-eye-tracking/scene-camera"
import type {
  SavedEyeSetup,
  TrackerController,
  TrackerSource,
} from "../../apps/web/src/features/eye-tracking/use-tracker.types"

if (typeof localStorage === "undefined") GlobalRegistrator.register()
beforeEach(() => localStorage.clear())
const setup: SceneProfileSetup = {
  trackerFormat: "classic",
  orientation: {
    eye: DEFAULT_CAMERA_TRANSFORM,
    scene: DEFAULT_CAMERA_TRANSFORM,
  },
}
function draft() {
  const state = calibrate().s.getSnapshot()
  return {
    calibration: state.calibration!,
    method: state.method,
    offset: [0.02, -0.03] as [number, number],
    delayMs: 30,
  }
}

test("restoring a saved rig resolves the camera roles and reinstates each eye setup", async () => {
  const size = { width: 640, height: 480 }
  const transform = DEFAULT_CAMERA_TRANSFORM
  const settings = {
    format: "spatial" as const,
    locked: true,
    threshold: 0,
    thresholdMode: "auto" as const,
    fov: 45,
    radiusMm: 12,
    corners: null,
    roi: { x: 120, y: 80, width: 340, height: 280 },
  }
  const model = {
    center: [285, 220] as Point,
    radius: 100,
    residual: 1,
    samples: 45,
    coverage: 0.75,
    ready: true,
  }
  const rightModel = { ...model, center: [320, 225] as Point }
  const devices = ["left", "right", "outward"].map((deviceId) => ({
    deviceId,
    kind: "videoinput",
    label: deviceId,
  })) as MediaDeviceInfo[]
  const makeTracker = (id: string, live: boolean) => {
    const sourceFor = (deviceId: string): TrackerSource => ({
      kind: "camera",
      deviceId,
      name: deviceId,
      captureSize: size,
    })
    let source: TrackerSource | null = live ? sourceFor(id) : null
    let restored: SavedEyeSetup | undefined
    const tracker = {
      devices,
      settings,
      dimensions: size,
      transform,
      get source() {
        return source
      },
      getSource: () => source,
      startCamera: async (
        deviceId: string,
        excluded: string[],
        resolution: typeof size
      ) => {
        expect(deviceId).toBe(id)
        expect(excluded).not.toContain(id)
        expect(resolution).toEqual(size)
        source = sourceFor(deviceId)
      },
      restoreEyeSetup: (saved: SavedEyeSetup) => {
        restored = saved
        return true
      },
    } as unknown as TrackerController
    return { tracker, restored: () => restored }
  }
  const sceneSource = {
    kind: "camera" as const,
    name: "outward",
    key: "scene",
    deviceId: "outward",
    captureSize: size,
  }
  let sceneTransform = { rotation: 90, mirrorX: false, mirrorY: true }
  const scene = {
    getSnapshot: () => ({
      source: sceneSource,
      devices,
      transform: sceneTransform,
    }),
    setTransform: (value: typeof transform) => {
      sceneTransform = value
    },
  } as unknown as SceneCamera
  const rig = await captureSceneProfileRig(
    makeTracker("left", true).tracker,
    model,
    scene,
    makeTracker("right", true).tracker,
    rightModel
  )
  expect(rig).toBeDefined()
  expect(JSON.stringify(rig)).not.toContain("outward")
  expect(rig?.eye.sourceKey).toMatch(/^[a-f0-9]{64}$/)
  const left = makeTracker("left", false)
  const right = makeTracker("right", false)
  sceneTransform = transform
  await restoreSceneProfileRig(rig!, left.tracker, scene, right.tracker)
  expect(left.restored()?.model).toEqual(model)
  expect(right.restored()?.model).toEqual(rightModel)
  expect(left.restored()?.settings.roi).toEqual(settings.roi)
  expect(sceneTransform).toEqual(rig!.scene.transform)
})

test("a binocular scene profile keeps its paired mapping and requires the same rig", () => {
  const base = draft()
  const holds = [0.45, 0.9].flatMap((distance) =>
    base.calibration.holds.map((hold) => {
      const [x, y] = hold.target.map((coordinate) => coordinate - 0.5)
      const feature: Point = [x + 0.032 / distance, y]
      const secondEye: Point = [x - 0.032 / distance, y]
      return { ...hold, feature, secondEye }
    })
  )
  const calibration = fitSceneCalibration(holds)!
  const dualSetup = {
    ...setup,
    binocular: true,
    fingerprint: "two-eyes-and-scene",
  }
  saveSceneProfile("Two eye cameras", { ...base, calibration }, dualSetup)
  const saved = readSceneProfiles().profiles[0]
  expect(sceneProfileSetupIssue(saved, dualSetup)).toBe("")
  expect(sceneProfileSetupIssue(saved, setup)).toMatch(/number of eye cameras/)
  expect(
    sceneProfileSetupIssue(saved, {
      ...dualSetup,
      fingerprint: "replacement-eye",
    })
  ).toMatch(/same two eye cameras/)
  const gaze = mapSceneGaze(saved.calibration, [0.25, -0.1], [0.15, -0.1])!
  expect(gaze[0]).toBeCloseTo(0.7, 2)
  expect(gaze[1]).toBeCloseTo(0.4, 2)
  expect(mapSceneGaze(saved.calibration, [0.25, -0.1])).toBeNull()
})

test("a nine-point binocular profile can be saved and restored", () => {
  const base = draft()
  const holds = base.calibration.holds.map((hold, index) => {
    const [x, y] = hold.target.map((coordinate) => coordinate - 0.5)
    const depth = index % 2 ? 1.2 : 0.45
    return {
      ...hold,
      feature: [x + 0.032 / depth, y] as Point,
      secondEye: [x - 0.032 / depth, y] as Point,
    }
  })
  const calibration = fitSceneCalibration(holds)!
  expect(calibration).not.toBeNull()
  const dualSetup = {
    ...setup,
    binocular: true,
    fingerprint: "two-eyes-and-scene",
  }
  saveSceneProfile("Nine points", { ...base, calibration }, dualSetup)
  const saved = readSceneProfiles().profiles[0]
  expect(saved.calibration.holds).toHaveLength(9)
  expect(sceneProfileSetupIssue(saved, dualSetup)).toBe("")
})

test("3D scene profiles retain valid poses but reject corrupt transforms", () => {
  const base = draft()
  const holds = base.calibration.holds.map((hold, index) => {
    const [x, y] = hold.target.map((coordinate) => coordinate - 0.5)
    const depth = index % 2 ? 1.2 : 0.45
    return {
      ...hold,
      feature: [x + 0.032 / depth, y] as Point,
      secondEye: [x - 0.032 / depth, y] as Point,
    }
  })
  const calibration = fitSceneCalibration(holds)!
  calibration.geometry = {
    horizontalFov: 60,
    assumedEyeSpacingMm: 63,
    referenceDistance: 465,
    first: { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [-78, 0, 0] },
    second: { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [-15, 0, 0] },
  }
  const rig = { ...setup, binocular: true, fingerprint: "3d-rig" }
  saveSceneProfile("3D", { ...base, calibration }, rig)
  expect(readSceneProfiles().profiles[0].calibration.geometry).toEqual(
    calibration.geometry
  )
  const raw = JSON.parse(localStorage.getItem(SCENE_PROFILE_STORAGE_KEY)!)
  raw.profiles[0].calibration.geometry.referenceDistance = 0
  localStorage.setItem(SCENE_PROFILE_STORAGE_KEY, JSON.stringify(raw))
  expect(readSceneProfiles().profiles).toHaveLength(0)
  raw.profiles[0].calibration.geometry.referenceDistance = 465
  raw.profiles[0].calibration.geometry.first.rotation[0] = 5
  localStorage.setItem(SCENE_PROFILE_STORAGE_KEY, JSON.stringify(raw))
  expect(readSceneProfiles().profiles).toHaveLength(0)
})

test("different users retain independent named mappings and offsets after reload", () => {
  const kate = saveSceneProfile("Kate", draft(), setup)
  const alex = saveSceneProfile("Alex", { ...draft(), offset: [0.1, 0] }, setup)
  expect(readSceneProfiles().profiles).toHaveLength(2)
  selectSceneProfile(kate.id)
  const reloaded = readSceneProfiles()
  expect(reloaded.selectedId).toBe(kate.id)
  expect(
    reloaded.profiles.find((profile) => profile.id === kate.id)?.offset
  ).toEqual([0.02, -0.03])
  expect(
    reloaded.profiles.find((profile) => profile.id === alex.id)?.offset
  ).toEqual([0.1, 0])
  expect(reloaded.profiles[0].calibration.holds[0].pairs).toHaveLength(1)
})

test("saving and restoring an unchecked mapping cannot promote preview readings to valid gaze", () => {
  saveSceneProfile(
    "Unchecked",
    { ...draft(), offset: [0, 0], delayMs: 0, unverified: true },
    setup
  )
  const saved = readSceneProfiles().profiles[0]
  expect(saved.unverified).toBe(true)
  const restored = new SceneSession()
  restored.restoreCalibration(saved)
  expect(canUseSceneCalibration(restored.getSnapshot())).toBe(false)
  restored.addEye({
    id: 1,
    timestamp: 1000,
    feature: [0, 0],
    confidence: 0.95,
    valid: true,
  })
  restored.measure(
    { id: 1, timestamp: 1000, width: 640, height: 480, generation: 1 },
    1000
  )
  expect(restored.getSnapshot().measurement?.position?.[0]).toBeCloseTo(0.5)
  expect(restored.getSnapshot().measurement?.preview).toBe(true)
  expect(restored.getSnapshot().measurement?.valid).toBe(false)
  expect(restored.getSnapshot().measurement?.estimated).toBe(false)
})

test("legacy profiles remain loadable and malformed verification flags are rejected", () => {
  saveSceneProfile("Existing profile", draft(), setup)
  const restored = new SceneSession()
  restored.restoreCalibration(readSceneProfiles().profiles[0])
  expect(canUseSceneCalibration(restored.getSnapshot())).toBe(true)
  const raw = JSON.parse(localStorage.getItem(SCENE_PROFILE_STORAGE_KEY)!)
  raw.profiles[0].unverified = "false"
  localStorage.setItem(SCENE_PROFILE_STORAGE_KEY, JSON.stringify(raw))
  expect(readSceneProfiles().profiles).toHaveLength(0)
})

test("updates and deletion only affect the chosen profile", () => {
  const kate = saveSceneProfile("Kate", draft(), setup)
  const alex = saveSceneProfile("Alex", draft(), setup)
  saveSceneProfile(
    "Kate · headset",
    { ...draft(), offset: [0.05, 0] },
    setup,
    kate.id
  )
  expect(readSceneProfiles().profiles).toHaveLength(2)
  expect(
    readSceneProfiles().profiles.find((profile) => profile.id === kate.id)?.name
  ).toBe("Kate · headset")
  deleteSceneProfile(kate.id)
  expect(readSceneProfiles().profiles.map((profile) => profile.id)).toEqual([
    alex.id,
  ])
  expect(readSceneProfiles().selectedId).toBeNull()
})

test("invalid names and duplicate names cannot silently replace someone else's calibration", () => {
  saveSceneProfile("Kate", draft(), setup)
  expect(() => saveSceneProfile("  ", draft(), setup)).toThrow(/name/i)
  expect(() => saveSceneProfile("kate", draft(), setup)).toThrow(/already/i)
  expect(readSceneProfiles().profiles).toHaveLength(1)
})

test("replacing a profile by ID preserves other legacy profiles with the same name", () => {
  const ester = saveSceneProfile("Ester", draft(), setup)
  const other = saveSceneProfile("Another profile", draft(), setup)
  const library = readSceneProfiles()
  library.profiles.find((profile) => profile.id === other.id)!.name = "ester"
  localStorage.setItem(SCENE_PROFILE_STORAGE_KEY, JSON.stringify(library))
  const before = readSceneProfiles()

  saveSceneProfile(
    "Ester",
    { ...draft(), offset: [0.05, -0.04] },
    setup,
    ester.id
  )

  const saved = readSceneProfiles()
  expect(saved.profiles).toHaveLength(2)
  expect(saved.selectedId).toBe(ester.id)
  expect(
    saved.profiles.find((profile) => profile.id === ester.id)?.offset
  ).toEqual([0.05, -0.04])
  expect(saved.profiles.find((profile) => profile.id === other.id)).toEqual(
    before.profiles.find((profile) => profile.id === other.id)
  )
  expect(() => saveSceneProfile("Ester", draft(), setup)).toThrow(/already/i)
})

test("corrupt storage and unsupported versions are ignored", () => {
  localStorage.setItem(SCENE_PROFILE_STORAGE_KEY, "{broken")
  expect(readSceneProfiles().profiles).toEqual([])
  localStorage.setItem(
    SCENE_PROFILE_STORAGE_KEY,
    JSON.stringify({ version: 99, profiles: [] })
  )
  expect(readSceneProfiles().profiles).toEqual([])
  const saved = saveSceneProfile("Kate", draft(), setup)
  const library = readSceneProfiles()
  library.profiles[0].calibration.scale = [0, 1]
  localStorage.setItem(SCENE_PROFILE_STORAGE_KEY, JSON.stringify(library))
  expect(readSceneProfiles().profiles).toEqual([])
  expect(readSceneProfiles().selectedId).not.toBe(saved.id)
})

test("loading checks tracker type and camera orientation, but allows reconnects", () => {
  const saved = saveSceneProfile("Kate", draft(), setup)
  expect(sceneProfileSetupIssue(saved, setup)).toBe("")
  expect(
    sceneProfileSetupIssue(saved, { ...setup, trackerFormat: "spatial" })
  ).toMatch(/tracker/i)
  expect(
    sceneProfileSetupIssue(saved, {
      ...setup,
      orientation: {
        ...setup.orientation,
        scene: { ...DEFAULT_CAMERA_TRANSFORM, mirrorX: true },
      },
    })
  ).toMatch(/orientation/i)
})

test("full local storage reports failure without losing existing profiles", () => {
  saveSceneProfile("Kate", draft(), setup)
  const original = localStorage
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage"
  )!
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: original.getItem.bind(original),
      setItem() {
        throw new DOMException("Full", "QuotaExceededError")
      },
    },
  })
  try {
    expect(() => saveSceneProfile("Alex", draft(), setup)).toThrow(
      /storage.*full/i
    )
    expect(readSceneProfiles().profiles.map((profile) => profile.name)).toEqual(
      ["Kate"]
    )
  } finally {
    Object.defineProperty(globalThis, "localStorage", descriptor)
  }
})
