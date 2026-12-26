import { beforeEach, expect, test } from "bun:test"
import { GlobalRegistrator } from "../../apps/web/node_modules/@happy-dom/global-registrator"
import {
  forgetWearer,
  readWearers,
  rememberWearer,
} from "../../apps/web/src/features/scene-eye-tracking/rig-wearer-memory"
import type { SceneProfileEye } from "../../apps/web/src/features/scene-eye-tracking/calibration-profiles.types"
import {
  parseRigProfileFile,
  readRigProfiles,
  saveRigProfile,
  type MeasuredRigProfile,
} from "../../apps/web/src/features/scene-eye-tracking/rig-profile"
import {
  boardSquareMm,
  faceMeasurementIssue,
  parseRigPoint,
  viewMovement,
} from "../../apps/web/src/features/scene-eye-tracking/rig-setup-measurements"

if (typeof document === "undefined") GlobalRegistrator.register()
beforeEach(() => localStorage.clear())
const lens = {
  width: 640,
  height: 480,
  fx: 560,
  fy: 560,
  cx: 320,
  cy: 240,
  distortion: [0, 0, 0, 0, 0],
}
const pose = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [20, 10, 5] }
function profile(): MeasuredRigProfile {
  return structuredClone({
    version: 1,
    id: "test-one",
    name: "Bench",
    mounts: { left: "L1", right: "R2" },
    cameraKey: "c".repeat(64),
    lenses: { left: lens, right: lens, scene: lens },
    poses: { left: pose, right: pose },
    quality: { left: 0.4, right: 0.5, scene: 0.7, alignment: 1 },
  }) as MeasuredRigProfile
}

test("a saved rig matches only its selected camera modes and both mount labels survive reload", () => {
  saveRigProfile(profile())
  expect(readRigProfiles("b".repeat(64))).toEqual([])
  expect(readRigProfiles("c".repeat(64))).toEqual([profile()])
})

test("the wearer remembers only a matching three-camera setup, not the previous validation", () => {
  const rig = profile()
  saveRigProfile(rig)
  const transform = { rotation: 0, mirrorX: false, mirrorY: false }
  const captureSize = { width: 640, height: 480 }
  const eye: SceneProfileEye = {
    transform,
    captureSize,
    sourceKey: "a".repeat(64),
    frameDimensions: captureSize,
    settings: {
      format: "spatial",
      threshold: 0,
      thresholdMode: "auto",
      roi: { x: 0, y: 0, ...captureSize },
      fov: 45,
      radiusMm: 12,
      corners: null,
    },
    model: {
      center: [320, 240],
      ready: true,
      coverage: 1,
      residual: 0.1,
      samples: 50,
      radius: 95,
    },
  }
  const setup = {
    eye,
    secondEye: { ...eye, sourceKey: "b".repeat(64) },
    scene: { transform, captureSize, sourceKey: "c".repeat(64) },
  }
  const model = {
    rigId: rig.id,
    sceneLens: rig.lenses.scene,
    poses: rig.poses,
    directionOnly: true as const,
    offsetDegrees: {
      left: [1, 2] as [number, number],
      right: [-2, -3] as [number, number],
    },
  }
  expect(() =>
    rememberWearer(rig, { ...setup, secondEye: undefined }, model)
  ).toThrow()
  expect(() =>
    rememberWearer(rig, { ...setup, secondEye: eye }, model)
  ).toThrow()
  expect(() =>
    rememberWearer(rig, setup, { ...model, rigId: "other" })
  ).toThrow()
  for (const invalid of [NaN, Infinity, -31, 31]) {
    expect(() =>
      rememberWearer(rig, setup, {
        ...model,
        offsetDegrees: { ...model.offsetDegrees, left: [invalid, 0] },
      })
    ).toThrow(/offsets/)
  }
  const name = rememberWearer(rig, setup, model)
  expect(name).toBe("Wearer 1")
  expect(readWearers()).toEqual([{ name, rig, setup, model }])
  const other = {
    ...model,
    directionOnly: undefined,
    offsetDegrees: {
      ...model.offsetDegrees,
      right: [1, -1] as [number, number],
    },
  }
  expect(rememberWearer(rig, setup, other, "  Sam  ")).toBe("Sam")
  expect(() => rememberWearer(rig, setup, model, "sam")).toThrow(/nickname/)
  expect(rememberWearer(rig, setup, model)).toBe("Wearer 2")
  expect(readWearers()).toHaveLength(3)
  forgetWearer(name)
  forgetWearer("Wearer 2")
  expect(readWearers()).toEqual([{ name: "Sam", rig, setup, model: other }])
  forgetWearer("Sam")
  expect(readWearers()).toEqual([])
  rememberWearer(rig, setup, model)
  localStorage.removeItem("gazecore.measured-rigs.v1")
  expect(readWearers()).toEqual([])
})

test("corrupt lens, pose, credentials or unexpected frame payloads cannot enter the library", () => {
  const good = profile()
  for (const bad of [
    { ...good, cameraKey: "https://host.example/stream?secret=token" },
    { ...good, frames: ["sensitive"] },
    { ...good, lenses: { ...good.lenses, right: { ...lens, fx: 0 } } },
    {
      ...good,
      lenses: { ...good.lenses, right: { ...lens, distortion: [1, 2] } },
    },
    { ...good, mounts: { ...good.mounts, right: "  " } },
    {
      ...good,
      poses: {
        ...good.poses,
        left: {
          rotation: [-1, 0, 0, 0, 1, 0, 0, 0, 1],
          translation: [0, 0, 0],
        },
      },
    },
  ]) {
    expect(() => saveRigProfile(bad as MeasuredRigProfile)).toThrow()
  }
  expect(localStorage.length).toBe(0)
  saveRigProfile(good)
  const key = localStorage.key(0)!
  localStorage.setItem(
    key,
    JSON.stringify([good, { ...good, id: "bad", quality: null }])
  )
  expect(readRigProfiles(good.cameraKey)).toEqual([good])
})

test("measured square, pattern width, and full cut card width yield physical square millimetres", () => {
  expect(boardSquareMm(3.5, "cm", "pattern", 7)).toBe(5)
  expect(boardSquareMm(45, "mm", "card", 7)).toBe(5)
  expect(boardSquareMm(0.25, "in", "square", 7)).toBe(6.35)
  expect(boardSquareMm(0, "mm", "square", 7)).toBe(0)
})

test("signed fixture measurements require all three coordinates and both physical edge lengths", () => {
  expect(parseRigPoint("-3.5, 10, 12")).toEqual([-3.5, 10, 12])
  expect(parseRigPoint("0, 0,")).toBeNull()
  expect(parseRigPoint(" , 0, 3")).toBeNull()
  const board = { columns: 7, rows: 5, squareMm: 2 }
  const face = {
    origin: [0, 0, 1],
    xCorner: [14, 0, 1],
    yCorner: [0, 10, 1],
  } as const
  expect(faceMeasurementIssue(board, structuredClone(face) as never)).toBe("")
  expect(
    faceMeasurementIssue(board, {
      origin: [0, 0, 1],
      xCorner: [14, 0, 1],
      yCorner: [10, 0, 1],
    })
  ).toMatch(/perpendicular|angle/i)
  expect(
    faceMeasurementIssue(board, {
      origin: [0, 0, 1],
      xCorner: [13, 0, 1],
      yCorner: [0, 10, 1],
    })
  ).toMatch(/width/i)
})

test("pose capture recognizes duplicate boards with differently ordered corner IDs", () => {
  const v = {
    width: 640,
    height: 480,
    ids: [1, 3, 4, 7],
    points: [
      [110, 20],
      [170, 20],
      [110, 80],
      [170, 80],
    ] as [number, number][],
  }
  expect(
    viewMovement(v, {
      ...v,
      ids: [7, 1, 3, 4],
      points: [v.points[3], ...v.points.slice(0, 3)],
    })
  ).toBe(0)
  expect(
    viewMovement(v, { ...v, points: v.points.map(([x, y]) => [x + 80, y]) })
  ).toBeGreaterThan(0.09)
})

test("a backup only imports into the same camera signature and rejects corrupted optics", () => {
  const rig = profile()
  const json = JSON.stringify(rig)
  expect(parseRigProfileFile(json, rig.cameraKey)).toEqual(rig)
  expect(() => parseRigProfileFile(json, "0".repeat(64))).toThrow(/camera/i)
  rig.lenses.right.distortion = [-50, 0, 0, 0, 0]
  expect(() =>
    parseRigProfileFile(JSON.stringify(rig), rig.cameraKey)
  ).toThrow()
})
test("a factory file can be reviewed on another laptop only when all three complete camera modes match", () => {
  const mode = {
    captureWidth: 1280,
    captureHeight: 960,
    width: 640,
    height: 480,
    rotation: 0,
    mirrorX: false,
    mirrorY: false,
  }
  const modes = { left: mode, right: mode, scene: mode }
  const rig = { ...profile(), cameraModes: modes }
  const json = JSON.stringify(rig)
  const local = "e".repeat(64)
  expect(parseRigProfileFile(json, local, modes).cameraKey).toBe(rig.cameraKey)
  expect(readRigProfiles(local)).toEqual([])
  expect(() => parseRigProfileFile(json, local)).toThrow()
  expect(() =>
    parseRigProfileFile(JSON.stringify(profile()), local, modes)
  ).toThrow()
  for (const changes of [
    { captureWidth: 640 },
    { captureHeight: 480 },
    { width: 320 },
    { height: 240 },
    { rotation: 90 },
    { mirrorX: true },
    { mirrorY: true },
  ]) {
    for (const role of ["left", "right", "scene"]) {
      expect(() =>
        parseRigProfileFile(json, local, {
          ...modes,
          [role]: { ...mode, ...changes },
        })
      ).toThrow(/mode/i)
    }
  }
  for (const changes of [
    { width: 320 },
    { rotation: -1 },
    { mirrorX: 0 },
    { captureHeight: -1 },
    { url: "https://secret.example" },
  ]) {
    expect(() =>
      saveRigProfile({
        ...rig,
        cameraModes: { ...modes, scene: { ...mode, ...changes } },
      } as MeasuredRigProfile)
    ).toThrow()
  }
})
