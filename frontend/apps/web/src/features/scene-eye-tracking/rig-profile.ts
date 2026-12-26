import { hasUsableLensField } from "./rig-vision-geometry"
import type { RigLens } from "./rig-vision"
import { transformRay } from "../eye-tracking/geometry"
import type { RigidTransform3D } from "../eye-tracking/geometry.types"
import type { MeasuredRigProfile, RigCameraModes } from "./rig-profile.types"
export type { MeasuredRigProfile, RigCameraModes } from "./rig-profile.types"

const STORAGE = "gazecore.measured-rigs.v1"
export const RIG_ROLES = ["left", "right", "scene"] as const
export const ROLE_LABELS = {
  left: "Left eye",
  right: "Right eye",
  scene: "Scene",
}

function fields(
  value: unknown,
  names: readonly string[],
  optional: readonly string[] = []
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).every(
      (k) => names.includes(k) || optional.includes(k)
    ) &&
    names.every((k) => Object.hasOwn(value, k))
  )
}
function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}
function numbers(value: unknown, size: number) {
  return Array.isArray(value) && value.length === size && value.every(finite)
}
function validLabel(value: unknown) {
  return (
    typeof value === "string" &&
    !!value.trim() &&
    value.length <= 60 &&
    !value.includes("://")
  )
}
function validLens(v: unknown) {
  return (
    fields(v, ["width", "height", "fx", "fy", "cx", "cy", "distortion"]) &&
    finite(v.width) &&
    Number.isInteger(v.width) &&
    v.width > 0 &&
    v.width <= 16384 &&
    finite(v.height) &&
    Number.isInteger(v.height) &&
    v.height > 0 &&
    v.height <= 16384 &&
    finite(v.fx) &&
    v.fx > 0 &&
    finite(v.fy) &&
    v.fy > 0 &&
    finite(v.cx) &&
    v.cx >= 0 &&
    v.cx < v.width &&
    finite(v.cy) &&
    v.cy >= 0 &&
    v.cy < v.height &&
    numbers(v.distortion, 5) &&
    hasUsableLensField(v as RigLens)
  )
}
function validPose(v: unknown) {
  return (
    fields(v, ["rotation", "translation"]) &&
    numbers(v.rotation, 9) &&
    numbers(v.translation, 3) &&
    !!transformRay(
      { origin: [0, 0, 0], direction: [0, 0, 1] },
      v as RigidTransform3D
    )
  )
}
const modeFields = [
  "captureWidth",
  "captureHeight",
  "width",
  "height",
  "rotation",
  "mirrorX",
  "mirrorY",
] as const
function validModes(value: unknown): value is RigCameraModes {
  return (
    fields(value, RIG_ROLES) &&
    Object.values(value).every(
      (m) =>
        fields(m, modeFields) &&
        [m.captureWidth, m.captureHeight, m.width, m.height].every(
          (n) => finite(n) && Number.isInteger(n) && n > 0 && n <= 16384
        ) &&
        finite(m.rotation) &&
        m.rotation >= 0 &&
        m.rotation < 360 &&
        typeof m.mirrorX === "boolean" &&
        typeof m.mirrorY === "boolean"
    )
  )
}
function matchModes(a: RigCameraModes, b: RigCameraModes) {
  return RIG_ROLES.every((r) =>
    modeFields.every((field) => a[r][field] === b[r][field])
  )
}
function validProfile(v: unknown): v is MeasuredRigProfile {
  if (
    !fields(
      v,
      [
        "version",
        "id",
        "name",
        "mounts",
        "cameraKey",
        "lenses",
        "poses",
        "quality",
      ],
      ["cameraModes"]
    ) ||
    v.version !== 1 ||
    typeof v.id !== "string" ||
    !/^[a-zA-Z0-9-]{1,64}$/.test(v.id) ||
    !validLabel(v.name) ||
    typeof v.cameraKey !== "string" ||
    !/^[a-f0-9]{64}$/.test(v.cameraKey)
  ) {
    return false
  }
  const { mounts, lenses, poses, quality, cameraModes } = v
  return (
    fields(mounts, ["left", "right"]) &&
    Object.values(mounts).every(validLabel) &&
    fields(lenses, RIG_ROLES) &&
    Object.values(lenses).every(validLens) &&
    (!("cameraModes" in v) ||
      (validModes(cameraModes) &&
        RIG_ROLES.every((r) => {
          const lens = lenses[r] as RigLens
          return (
            lens.width === cameraModes[r].width &&
            lens.height === cameraModes[r].height
          )
        }))) &&
    fields(poses, ["left", "right"]) &&
    Object.values(poses).every(validPose) &&
    fields(quality, [...RIG_ROLES, "alignment"]) &&
    Object.values(quality).every((e) => finite(e) && e >= 0)
  )
}
function readLibrary(): MeasuredRigProfile[] {
  const serialized = localStorage.getItem(STORAGE)
  if (!serialized) {
    return []
  }
  const list: unknown = JSON.parse(serialized)
  if (!Array.isArray(list)) {
    throw new Error("Invalid rig library.")
  }
  return list.filter(validProfile)
}

export function readRigProfiles(cameraKey: string): MeasuredRigProfile[] {
  try {
    return readLibrary().filter((profile) => profile.cameraKey === cameraKey)
  } catch {
    return []
  }
}
export function saveRigProfile(profile: MeasuredRigProfile) {
  if (!validProfile(profile)) {
    throw new Error(
      "Check the profile name, both mount settings, verified camera fits and camera connection."
    )
  }
  const profiles = readLibrary()
  if (
    profiles.some(
      (p) =>
        p.id === profile.id ||
        (p.cameraKey === profile.cameraKey &&
          p.name.trim().toLowerCase() === profile.name.trim().toLowerCase())
    )
  ) {
    throw new Error("Choose a new profile name for this mount setting.")
  }
  try {
    localStorage.setItem(STORAGE, JSON.stringify([...profiles, profile]))
  } catch {
    throw new Error(
      "Could not save this rig on this device. Check browser storage and retry."
    )
  }
}

/** A compatible factory file retains its original binding until the operator confirms transfer. */
export function parseRigProfileFile(
  text: string,
  cameraKey: string,
  cameraModes?: RigCameraModes | null
) {
  if (text.length > 65536) {
    throw new Error("Choose a measured rig profile JSON file under 64 KB.")
  }
  const profile: unknown = JSON.parse(text)
  if (!validProfile(profile)) {
    throw new Error("The file does not contain a valid measured camera rig.")
  }
  if (
    profile.cameraModes &&
    cameraModes &&
    (!validModes(cameraModes) || !matchModes(profile.cameraModes, cameraModes))
  ) {
    throw new Error(
      "Camera modes differ. Match each camera’s capture size, processing size, rotation and mirrors to the saved setup."
    )
  }
  if (
    profile.cameraKey !== cameraKey &&
    (!validModes(cameraModes) || !profile.cameraModes)
  ) {
    throw new Error(
      "This file needs the original camera signature or complete matching camera modes from a newer factory measurement."
    )
  }
  return profile
}
