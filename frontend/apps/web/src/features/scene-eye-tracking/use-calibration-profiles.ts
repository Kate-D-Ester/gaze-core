import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  deleteSceneProfile,
  readSceneProfiles,
  saveSceneProfile,
  sceneProfileSetupIssue,
  selectSceneProfile,
} from "./calibration-profiles"
import { canUseSceneCalibration } from "./scene-session"
import type { SceneCalibration } from "./scene.types"
import type {
  CalibrationProfilesController,
  UseCalibrationProfilesOptions,
} from "./use-calibration-profiles.types"
function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Could not update the saved calibration."
}
export function useCalibrationProfiles({
  session,
  state,
  setup,
  ready,
  disabled,
  onLoaded,
  restoreRig,
  captureRig,
}: UseCalibrationProfilesOptions): CalibrationProfilesController {
  const [library, setLibrary] = useState(readSceneProfiles)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [restoring, setRestoring] = useState(false)
  const [pendingProfile, setPendingProfile] = useState<string | null>(null)
  const restoreInProgress = useRef(false)
  const restoredOnce = useRef(false)
  const selectedMapping = useRef<SceneCalibration | null>(null)
  const { calibration, method, offset, delayMs } = state
  const unverified = !canUseSceneCalibration(state)
  const awaitingAccuracyCheck =
    !!state.binocular &&
    !!selectedId &&
    !!calibration &&
    !state.validation &&
    unverified
  const profileData = useMemo(() => {
    if (!calibration) {
      return null
    }
    return { calibration, method, offset, delayMs, unverified }
  }, [calibration, method, offset, delayMs, unverified])
  const canSave = !disabled && !restoring && !state.capture && !!calibration
  const applyMapping = useCallback(
    (id: string) => {
      const profile = readSceneProfiles().profiles.find(
        (item) => item.id === id
      )
      if (!profile) {
        throw new Error("This profile is no longer available.")
      }
      const issue = sceneProfileSetupIssue(profile, setup)
      if (issue) {
        throw new Error(issue)
      }
      const compatible =
        !!setup.fingerprint && profile.setup.fingerprint === setup.fingerprint
      const needsAccuracyCheck =
        !!profile.setup.binocular && profile.method !== "one-point"
      const unverified = profile.unverified || !compatible || needsAccuracyCheck
      selectSceneProfile(id)
      session.restoreCalibration({ ...profile, unverified })
      selectedMapping.current = session.getSnapshot().calibration
      setSelectedId(id)
      setLibrary(readSceneProfiles())
      setError("")
      let message = unverified
        ? "Loaded · accuracy not verified"
        : "Loaded · adjust X/Y if needed"
      if (needsAccuracyCheck) {
        message =
          "Setup restored. Run the accuracy check before using live gaze."
      }
      setMessage(message)
      onLoaded(needsAccuracyCheck, profile.setup.rig)
    },
    [onLoaded, session, setup]
  )
  const load = useCallback(
    async (id: string) => {
      if (disabled || restoreInProgress.current) {
        return
      }
      restoreInProgress.current = true
      setError("")
      try {
        const saved = readSceneProfiles()
        const profile = saved.profiles.find((item) => item.id === id)
        if (!profile) {
          throw new Error("This profile is no longer available.")
        }
        restoredOnce.current = true
        if (ready && !sceneProfileSetupIssue(profile, setup)) {
          applyMapping(id)
        } else if (profile.setup.rig && restoreRig) {
          setRestoring(true)
          setMessage("Connecting saved cameras and restoring eye models…")
          await restoreRig(profile.setup.rig)
          // Wait for the worker's restored model and the new identity to reach
          // the session before installing the saved gaze mapping.
          setPendingProfile(id)
          onLoaded(true)
          return
        } else if (ready) {
          applyMapping(id)
        } else {
          throw new Error(
            "Finish camera setup before loading this older profile."
          )
        }
      } catch (cause) {
        setError(errorMessage(cause))
        setMessage("")
      }
      restoreInProgress.current = false
      setRestoring(false)
    },
    [applyMapping, disabled, onLoaded, ready, restoreRig, setup]
  )
  useEffect(() => {
    if (!pendingProfile) {
      return
    }
    const finish = (error?: unknown) => {
      if (error) {
        setError(errorMessage(error))
        setMessage("")
      }
      restoreInProgress.current = false
      setRestoring(false)
      setPendingProfile(null)
    }
    if (!ready || disabled) {
      return
    }
    const saved = readSceneProfiles().profiles.find(
      (profile) => profile.id === pendingProfile
    )
    if (saved?.setup.fingerprint !== setup.fingerprint) {
      return
    }
    let active = true
    queueMicrotask(() => {
      if (!active) {
        return
      }
      try {
        applyMapping(pendingProfile)
        finish()
      } catch (error) {
        finish(error)
      }
    })
    return () => {
      active = false
    }
  }, [applyMapping, disabled, pendingProfile, ready, setup.fingerprint])
  useEffect(() => {
    if (!pendingProfile) {
      return
    }
    const timeout = setTimeout(() => {
      restoreInProgress.current = false
      setRestoring(false)
      setPendingProfile(null)
      setMessage("")
      setError(
        "The cameras did not report the saved resolution or eye models. Check the camera feeds and try again."
      )
    }, 8000)
    return () => clearTimeout(timeout)
  }, [pendingProfile])
  useEffect(() => {
    if (
      !ready ||
      disabled ||
      restoredOnce.current ||
      restoreInProgress.current
    ) {
      return
    }
    restoredOnce.current = true
    if (!state.calibration && library.selectedId) {
      const profile = library.profiles.find(
        (item) => item.id === library.selectedId
      )
      if (
        setup.fingerprint &&
        profile?.setup.fingerprint === setup.fingerprint
      ) {
        const id = library.selectedId
        queueMicrotask(() => void load(id))
      }
    }
  }, [
    disabled,
    restoring,
    library.selectedId,
    library.profiles,
    load,
    ready,
    state.calibration,
    setup.fingerprint,
  ])
  useEffect(() => {
    if (selectedId && selectedMapping.current !== state.calibration) {
      selectedMapping.current = null
      setSelectedId(null)
      setMessage("")
    }
  }, [selectedId, state.calibration])
  useEffect(() => {
    const profile = library.profiles.find((item) => item.id === selectedId)
    if (
      !profile ||
      !canSave ||
      !profileData ||
      selectedMapping.current !== profileData.calibration
    ) {
      return
    }
    const changed =
      profile.delayMs !== profileData.delayMs ||
      !!profile.unverified !== profileData.unverified ||
      profile.offset.some((value, axis) => value !== profileData.offset[axis])
    if (!changed) {
      return
    }
    let active = true
    queueMicrotask(() => {
      if (!active) {
        return
      }
      try {
        saveSceneProfile(profile.name, profileData, profile.setup, profile.id)
        setLibrary(readSceneProfiles())
        setError("")
        if (!awaitingAccuracyCheck) {
          setMessage(
            profileData.unverified
              ? "Saved on this device · accuracy not verified"
              : "Adjustment saved"
          )
        }
      } catch (cause) {
        setError(errorMessage(cause))
      }
    })
    return () => {
      active = false
    }
  }, [
    awaitingAccuracyCheck,
    canSave,
    library.profiles,
    profileData,
    selectedId,
  ])
  async function save(name: string, profileId?: string) {
    if (!canSave || !profileData) {
      return false
    }
    try {
      const rig =
        setup.fingerprint && captureRig ? await captureRig() : undefined
      if (
        session.getSnapshot().calibration !== profileData.calibration ||
        session.getSnapshot().capture
      ) {
        throw new Error(
          "The calibration changed. Save again after setup is complete."
        )
      }
      const profile = saveSceneProfile(
        name,
        profileData,
        { ...setup, ...(rig && { rig }) },
        profileId
      )
      selectedMapping.current = state.calibration
      setSelectedId(profile.id)
      setLibrary(readSceneProfiles())
      setError("")
      const savedMessage = rig
        ? "Saved with camera setup and eye models"
        : "Saved on this device"
      setMessage(
        profileData.unverified
          ? `${savedMessage} · accuracy not verified`
          : savedMessage
      )
      return true
    } catch (cause) {
      setError(errorMessage(cause))
      return false
    }
  }
  function clearError() {
    setError("")
  }
  function remove() {
    if (disabled || restoring || !selectedId) {
      return
    }
    try {
      deleteSceneProfile(selectedId)
      selectedMapping.current = null
      setSelectedId(null)
      setLibrary(readSceneProfiles())
      setError("")
      setMessage("Profile removed · current gaze kept")
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  const controller = {
    profiles: library.profiles,
    selectedId,
    error,
    message,
    disabled: disabled || restoring,
    canLoad:
      (ready ||
        (!!restoreRig &&
          library.profiles.some((profile) => profile.setup.rig))) &&
      !disabled &&
      !restoring,
    canSave,
    load,
    save,
    clearError,
    remove,
  }
  return {
    ...controller,
    startup: {
      ...controller,
      profiles: library.profiles.filter((profile) => !!profile.setup.rig),
      selectedId: pendingProfile ?? selectedId,
      canSave: false,
    },
  }
}
