import AsyncStorage from "@react-native-async-storage/async-storage"
import type { CalibrationModel } from "./calibration"

const PROFILE_KEY = "gazecore.scene-calibration.profiles.v1"
const MAX_PROFILES = 32

export type SceneProfile = {
  id: string
  name: string
  model: CalibrationModel
  updatedAt: number
}

export async function loadProfiles(): Promise<SceneProfile[]> {
  const saved = await AsyncStorage.getItem(PROFILE_KEY)
  if (!saved) return []
  try {
    const parsed: unknown = JSON.parse(saved)
    return Array.isArray(parsed) ? parsed.filter(isProfile).slice(0, MAX_PROFILES) : []
  } catch {
    return []
  }
}

export async function saveProfile(profile: SceneProfile): Promise<SceneProfile[]> {
  const profiles = await loadProfiles()
  const next = [profile, ...profiles.filter((item) => item.id !== profile.id)].slice(0, MAX_PROFILES)
  await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(next))
  return next
}

export async function removeProfile(id: string): Promise<SceneProfile[]> {
  const next = (await loadProfiles()).filter((item) => item.id !== id)
  await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(next))
  return next
}

function isProfile(value: unknown): value is SceneProfile {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<SceneProfile>
  return typeof candidate.id === "string" &&
    typeof candidate.name === "string" &&
    typeof candidate.updatedAt === "number" &&
    !!candidate.model &&
    Array.isArray(candidate.model.x) && candidate.model.x.length === 3 &&
    Array.isArray(candidate.model.y) && candidate.model.y.length === 3
}
