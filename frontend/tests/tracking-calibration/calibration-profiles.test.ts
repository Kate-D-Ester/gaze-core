import { expect, test } from "bun:test"
import {
  checkCalibrationCompatibility,
  deleteCalibrationProfiles,
  readCalibrationProfiles,
  saveCalibrationProfile,
} from "../../apps/web/src/features/tracking-calibration/calibration-profiles"
import type {
  CalibrationContext,
  CalibrationProfile,
} from "../../apps/web/src/features/tracking-calibration/calibration-profiles.types"
import { fitCalibration } from "../../apps/web/src/features/eye-tracking/calibration"
import {
  screenProfileFeatureVersion,
  screenProfileModel,
} from "../../apps/web/src/features/eye-tracking/calibration-profile-adapter"
import { fixtureCalibrationSamples } from "../eye-tracking/head-motion-fixture"
const context: CalibrationContext = {
  version: 1,
  tracker: "screen",
  featureVersion: "near-eye-v1",
  cameraIdentity: "a".repeat(64),
  width: 640,
  height: 480,
  inputTransform: "0:false:false",
  outputSpace: "screen",
  screenAspect: 16 / 9,
  setupKey: "classic:1",
  geometryId: null,
}
const profile: CalibrationProfile = {
  id: "one",
  name: "Kate",
  context,
  updatedAt: "2026-10-08T00:00:00.000Z",
  offset: [0, 0],
  payload: {
    kind: "screen",
    model: {
      coefficients: [
        [0, 1, 0],
        [0, 0, 1],
      ],
      validationError: 0.01,
    },
  },
}
function storage() {
  let value: string | null = null
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next
    },
  }
}
test("bounded profiles round trip and replace by ID with the same name", () => {
  const store = storage()
  saveCalibrationProfile(profile, store)
  saveCalibrationProfile({ ...profile, offset: [0.1, -0.1] }, store)
  const result = readCalibrationProfiles(store)
  expect(result.profiles).toHaveLength(1)
  expect(result.profiles[0]?.offset).toEqual([0.1, -0.1])
  expect(() =>
    saveCalibrationProfile({ ...profile, id: "other" }, store)
  ).toThrow("already exists")
})
test("corrupt, nonfinite, unsupported and oversized data cannot load", () => {
  expect(readCalibrationProfiles({ getItem: () => "{" }).profiles).toHaveLength(
    0
  )
  expect(
    readCalibrationProfiles({ getItem: () => "x".repeat(2_000_001) }).profiles
  ).toHaveLength(0)
  const store = storage()
  expect(() =>
    saveCalibrationProfile({ ...profile, offset: [NaN, 0] }, store)
  ).toThrow()
  expect(() =>
    saveCalibrationProfile(
      { ...profile, context: { ...context, version: 2 } } as never,
      store
    )
  ).toThrow()
  expect(() =>
    saveCalibrationProfile(
      {
        ...profile,
        payload: {
          ...profile.payload,
          model: { coefficients: [[1], [2]], validationError: 0 },
        },
      } as never,
      store
    )
  ).toThrow()
})
test("incompatible cameras, features, dimensions, orientation and spaces require recalibration", () => {
  expect(checkCalibrationCompatibility(context, context).compatible).toBe(true)
  for (const change of [
    { cameraIdentity: "b".repeat(64) },
    { featureVersion: "v2" },
    { width: 320 },
    { inputTransform: "90:false:false" },
    { outputSpace: "scene-image" },
    { setupKey: "other" },
  ]) {
    expect(
      checkCalibrationCompatibility(context, {
        ...context,
        ...change,
      } as CalibrationContext).compatible
    ).toBe(false)
  }
  expect(
    checkCalibrationCompatibility(
      { ...context, cameraIdentity: "" },
      { ...context, cameraIdentity: "" }
    ).compatible
  ).toBe(false)
})
test.each(["webcam", "mobile"] as const)(
  "%s reuses the same setup across pixel rounding and legacy IR settings",
  (tracker) => {
    const common = { ...context, tracker, screenAspect: 390 / 844 }
    const saved = {
      viewport: [390, 844],
      phoneRotation: 0,
      roi: { x: 0, y: 0, width: 1, height: 1 },
      irRollCompensation: true,
    }
    const compare = (
      setup: object,
      changes: Partial<CalibrationContext> = {}
    ) =>
      checkCalibrationCompatibility(
        { ...common, setupKey: JSON.stringify(saved) },
        { ...common, setupKey: JSON.stringify(setup), ...changes }
      )
    expect(
      compare(
        { viewport: [390, 843], phoneRotation: 0 },
        { screenAspect: 390 / 843 }
      ).compatible
    ).toBe(true)
    expect(compare({ ...saved, viewport: [390, 750] }).reason).toContain(
      "390 × 844"
    )
    expect(compare({ ...saved, viewport: [390, 750] }).reason).toContain(
      "390 × 750"
    )
    expect(compare({ ...saved, phoneRotation: 180 }).reason).toContain(
      "rotation"
    )
    expect(compare({ ...saved, phoneRotation: undefined }).compatible).toBe(
      false
    )
    expect(
      compare({
        ...saved,
        webcamPlacement: { position: "left-center", tilt: "aligned" },
      }).reason
    ).toContain("position")
    expect(compare({ ...saved, futureTransform: true }).compatible).toBe(false)
    expect(compare(saved, { width: 1280 }).reason).toContain("1280 × 480")
    expect(compare(saved, { cameraIdentity: "b".repeat(64) }).reason).toContain(
      "camera ID"
    )
    expect(compare(saved, { featureVersion: "v2" }).reason).toContain("model")
    const infrared = {
      ...common,
      tracker: "ir" as const,
      setupKey: JSON.stringify(saved),
    }
    expect(
      checkCalibrationCompatibility(infrared, {
        ...infrared,
        setupKey: JSON.stringify({ ...saved, irRollCompensation: false }),
      }).compatible
    ).toBe(false)
  }
)
test("old head profiles stay in storage but require a fit in the normalized pose units", () => {
  const store = storage()
  const calibration = fitCalibration(fixtureCalibrationSamples())!
  expect(calibration.headCompensation).toBeDefined()
  const headContext = { ...context, setupKey: "front-camera" }
  const previous = {
    ...profile,
    context: headContext,
    payload: { kind: "screen", model: screenProfileModel(calibration) },
  } as const
  saveCalibrationProfile(previous, store)
  const current = {
    ...headContext,
    featureVersion: screenProfileFeatureVersion(false, true),
  }
  expect(readCalibrationProfiles(store).profiles).toEqual([previous])
  expect(
    checkCalibrationCompatibility(previous.context, current).compatible
  ).toBe(false)
  expect(checkCalibrationCompatibility(current, current).compatible).toBe(true)
  expect(screenProfileFeatureVersion(false, false)).toBe("near-eye-v1")
  expect(screenProfileFeatureVersion(true, false)).toBe("near-eye-binocular-v1")
})
test("storage failures leave the existing profile intact", () => {
  const store = storage()
  saveCalibrationProfile(profile, store)
  const before = store.getItem()
  expect(() =>
    saveCalibrationProfile(profile, {
      ...store,
      setItem: () => {
        throw new Error("Quota")
      },
    })
  ).toThrow()
  expect(store.getItem()).toBe(before)
})

test("bulk deletion preserves other profiles and clears selection only when deleted", () => {
  const store = storage()
  for (const id of ["one", "two", "three"])
    saveCalibrationProfile({ ...profile, id, name: id }, store)
  deleteCalibrationProfiles(["one", "two"], store)
  expect(readCalibrationProfiles(store).profiles.map((p) => p.id)).toEqual([
    "three",
  ])
  expect(readCalibrationProfiles(store).selectedId).toBe("three")
  deleteCalibrationProfiles(["three"], store)
  expect(readCalibrationProfiles(store)).toEqual({
    profiles: [],
    selectedId: null,
    version: 1,
  })
})

test("deleting cannot replace a library that failed to load", () => {
  const store = storage()
  store.setItem("", "bad data")
  expect(() => deleteCalibrationProfiles(["one"], store)).toThrow()
  expect(store.getItem()).toBe("bad data")
})
