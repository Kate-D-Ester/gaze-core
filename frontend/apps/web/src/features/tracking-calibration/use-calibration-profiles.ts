import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { screenProfileModel } from "../eye-tracking/calibration-profile-adapter"
import {
  checkCalibrationCompatibility,
  profileSetupDescription,
  deleteCalibrationProfiles,
  readCalibrationProfiles,
  saveCalibrationProfile,
  selectCalibrationProfile,
} from "./calibration-profiles"
import type {
  ModelContextBinding,
  ProfileControlsController,
  UseSavedCalibrationOptions,
} from "./use-calibration-profiles.types"
import type { CalibrationProfile } from "./calibration-profiles.types"

export function useSavedCalibration(
  options: UseSavedCalibrationOptions
): ProfileControlsController {
  const { storage } = options
  const [library, setLibrary] = useState(() => readCalibrationProfiles(storage))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const callbacks = useRef(options)
  useLayoutEffect(() => {
    callbacks.current = options
  }, [options])
  const restoredContext = useRef("")
  const [selectionModel, setSelectionModel] = useState<object | null>(
    options.payload?.model ?? null
  )
  const modelContext = useRef<ModelContextBinding | null>(null)
  const { context, payload, ready, disabled } = options
  const currentModel = payload?.model ?? null
  if (selectionModel !== currentModel) {
    setSelectionModel(currentModel)
    setSelectedId(null)
    setMessage("")
    setError("")
  }
  const contextKey = JSON.stringify(context)
  const canLoad = ready && !!context && !disabled
  const canSave = canLoad && !!payload
  const profiles = library.profiles.filter(
    (profile) => profile.context.tracker === context?.tracker
  )
  const load = useCallback(
    (id: string, automatic = false): void => {
      const current = callbacks.current
      if (!current.context || !current.ready || current.disabled) {
        return
      }
      try {
        const stored = readCalibrationProfiles(storage)
        const profile = stored.profiles.find((item) => item.id === id)
        if (!profile) {
          throw new Error("This profile is no longer available.")
        }
        const compatibility = checkCalibrationCompatibility(
          profile.context,
          current.context
        )
        if (!compatibility.compatible) {
          throw new Error(compatibility.reason)
        }
        const issue = current.loadIssue?.(profile.payload)
        if (issue) {
          throw new Error(issue)
        }
        const selectedLibrary =
          automatic && stored.recent
            ? stored
            : selectCalibrationProfile(profile.id, storage)
        current.onLoaded(
          profile.payload,
          profile.offset,
          profile.alignment ?? null
        )
        setSelectionModel(profile.payload.model)
        setSelectedId(profile.id)
        setLibrary(selectedLibrary)
        setMessage(compatibility.reason)
        setError("")
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not load profile."
        )
      }
    },
    [storage]
  )
  useEffect(() => {
    if (!ready && !payload) {
      restoredContext.current = ""
      modelContext.current = null
    }
  }, [ready, payload])
  useEffect(() => {
    if (disabled || !payload || !context) {
      return
    }
    const binding = modelContext.current
    if (!binding || binding.model !== payload.model) {
      modelContext.current = { model: payload.model, context }
      return
    }
    const compatibility = checkCalibrationCompatibility(
      binding.context,
      context
    )
    if (!compatibility.compatible) {
      restoredContext.current = ""
      callbacks.current.onIncompatible?.(compatibility.reason)
      setMessage(compatibility.reason)
    }
  }, [contextKey, context, payload, disabled])
  useEffect(() => {
    if (!canLoad || restoredContext.current === contextKey) {
      return
    }
    const current = callbacks.current
    if (current.payload || !current.context) {
      return
    }
    restoredContext.current = contextKey
    const recent = readCalibrationProfiles(storage).recent
    if (
      recent &&
      checkCalibrationCompatibility(recent.context, current.context)
        .compatible &&
      !current.loadIssue?.(recent.payload)
    ) {
      current.onLoaded(recent.payload, recent.offset, recent.alignment ?? null)
      setSelectionModel(recent.payload.model)
      setSelectedId(null)
      setMessage("Loaded · last calibration on this device")
      return
    }
    const compatible = library.profiles.filter(
      (profile) =>
        checkCalibrationCompatibility(profile.context, current.context!)
          .compatible
    )
    const eligible = compatible.filter(
      (profile) => !current.loadIssue?.(profile.payload)
    )
    const saved =
      eligible.find((profile) => profile.id === library.selectedId) ??
      eligible.at(-1)
    if (saved) {
      load(saved.id, true)
    } else if (compatible.length) {
      const previous =
        compatible.find((profile) => profile.id === library.selectedId) ??
        compatible.at(-1)!
      setMessage(current.loadIssue?.(previous.payload) ?? "")
    }
  }, [canLoad, contextKey, library, load, storage])
  function save(name: string, profileId?: string): boolean {
    if (!canSave || !payload || !context) {
      return false
    }
    try {
      const savedPayload =
        payload.kind === "screen"
          ? { ...payload, model: screenProfileModel(payload.model) }
          : payload
      const profile: CalibrationProfile = {
        id: profileId ?? crypto.randomUUID(),
        name,
        updatedAt: new Date().toISOString(),
        context,
        payload: savedPayload,
        offset: options.offset,
        alignment: options.alignment ?? null,
      }
      saveCalibrationProfile(profile, storage)
      options.onSaved?.()
      setSelectedId(profile.id)
      setLibrary(readCalibrationProfiles(storage))
      setError("")
      setMessage("Saved on this device")
      return true
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save profile."
      )
      return false
    }
  }
  function removeMany(ids: string[]) {
    if (disabled) {
      throw new Error("Finish tracking setup first.")
    }
    deleteCalibrationProfiles(ids, storage)
    setLibrary(readCalibrationProfiles(storage))
    if (selectedId && ids.includes(selectedId)) {
      setSelectedId(null)
    }
    setMessage(
      (ids.length === 1 ? "Profile removed" : "Profiles removed") +
        " · current calibration kept"
    )
    setError("")
  }
  function remove(): void {
    if (disabled || !selectedId) {
      return
    }
    try {
      removeMany([selectedId])
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not delete profile."
      )
    }
  }
  return {
    profiles: storage
      ? profiles.map(({ id, name, context }) => ({
          id,
          name,
          description: profileSetupDescription(context),
        }))
      : profiles,
    selectedId,
    error,
    message,
    disabled,
    canLoad,
    canSave,
    load,
    save,
    clearError: () => setError(""),
    removeMany,
    remove,
  }
}
