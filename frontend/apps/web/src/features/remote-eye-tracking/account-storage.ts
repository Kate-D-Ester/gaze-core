import type { ProfileWriteStorage } from "../tracking-calibration/calibration-profiles.types"

// Unattributed settings stay in the original trial store. Never claim them for
// whichever user signs in first. No tokens or email addresses go in keys.
export function accountKey(key: string, id?: string) {
  return id ? `gazecore.account.${encodeURIComponent(id)}:${key}` : key
}

export function accountStorage(
  id: string,
  store?: ProfileWriteStorage
): ProfileWriteStorage {
  return {
    getItem: (key) =>
      (store ?? window.localStorage).getItem(accountKey(key, id)),
    setItem: (key, value) =>
      (store ?? window.localStorage).setItem(accountKey(key, id), value),
  }
}
