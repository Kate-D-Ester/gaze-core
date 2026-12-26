import { isWearerCameraSetup } from "./calibration-profile-validation"
import type { SceneProfileRig } from "./calibration-profiles.types"
import { readRigProfiles } from "./rig-profile"
import type { MeasuredRigProfile } from "./rig-profile"
import type { MeasuredGazeModel, SavedWearer } from "./rig-wearer.types"

const prefix = "gazecore.measured-wearer.v1:"
const maxNameLength = 40
const maxStoredLength = 65536

function storageKey(name: string) {
  return prefix + name.trim().toLowerCase()
}

function validOffsets(offsets: MeasuredGazeModel["offsetDegrees"]) {
  return [offsets?.left, offsets?.right].every(
    (pair) =>
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair.every((value) => Number.isFinite(value) && Math.abs(value) <= 30)
  )
}

function readWearer(key: string): SavedWearer | null {
  try {
    const serialized = localStorage.getItem(key)
    if (!serialized || serialized.length > maxStoredLength) {
      return null
    }
    const { name, cameraKey, rigId, setup, directionOnly, offsetDegrees } =
      JSON.parse(serialized)
    const rig = readRigProfiles(cameraKey).find((item) => item.id === rigId)
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > maxNameLength ||
      storageKey(name) !== key ||
      !rig ||
      !isWearerCameraSetup(setup) ||
      typeof directionOnly !== "boolean" ||
      !validOffsets(offsetDegrees)
    ) {
      return null
    }
    return {
      name,
      rig,
      setup,
      model: {
        rigId,
        poses: rig.poses,
        sceneLens: rig.lenses.scene,
        offsetDegrees,
        ...(directionOnly && { directionOnly: true }),
      },
    }
  } catch {
    return null
  }
}

export function readWearers(): SavedWearer[] {
  try {
    const wearers: SavedWearer[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(prefix)) {
        const wearer = readWearer(key)
        if (wearer) {
          wearers.push(wearer)
        }
      }
    }
    return wearers.sort((first, second) =>
      first.name.localeCompare(second.name)
    )
  } catch {
    return []
  }
}

export function rememberWearer(
  rig: MeasuredRigProfile,
  setup: SceneProfileRig | undefined,
  model: MeasuredGazeModel,
  nickname = ""
) {
  if (!isWearerCameraSetup(setup) || model.rigId !== rig.id) {
    throw new Error(
      "Keep both eyes locked and all three cameras connected to save this fit."
    )
  }
  if (!validOffsets(model.offsetDegrees)) {
    throw new Error("Invalid eye offsets. Check the dots again before saving.")
  }
  let name = nickname.trim()
  if (!name) {
    let number = 1
    while (localStorage.getItem(storageKey(`Wearer ${number}`)) !== null) {
      number++
    }
    name = `Wearer ${number}`
  }
  const key = storageKey(name)
  if (name.length > maxNameLength || localStorage.getItem(key) !== null) {
    throw new Error(
      "Choose a different nickname or leave it blank for an automatic name."
    )
  }
  const serialized = JSON.stringify({
    name,
    cameraKey: rig.cameraKey,
    rigId: rig.id,
    setup,
    directionOnly: !!model.directionOnly,
    offsetDegrees: model.offsetDegrees,
  })
  if (serialized.length > maxStoredLength) {
    throw new Error("This fit is too large to save. Check the camera setup.")
  }
  localStorage.setItem(key, serialized)
  return name
}

export function forgetWearer(name: string) {
  localStorage.removeItem(storageKey(name))
}
