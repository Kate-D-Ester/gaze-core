import { useEffect, useEffectEvent, useState } from "react"
import { forgetWearer, readWearers, rememberWearer } from "./rig-wearer-memory"
import type { SavedWearer, WearerMemoryOptions } from "./rig-wearer.types"

export function useWearerMemory(options: WearerMemoryOptions) {
  const { rig, session, ready, cameraKey, disabled } = options
  const [wearers, setWearers] = useState(readWearers)
  const [selected, setSelected] = useState("")
  const [nickname, setNickname] = useState("")
  const saved = wearers.find((wearer) => wearer.name === selected) ?? wearers[0]
  const [pending, setPending] = useState<"connecting" | "waiting" | null>(null)
  const [message, setMessage] = useState("")
  const [saving, setSaving] = useState(false)
  const [savedFit, setSavedFit] = useState<Pick<
    SavedWearer,
    "model" | "name"
  > | null>(null)
  const currentSaved =
    savedFit && savedFit.model === session.getSnapshot().measuredWearer
      ? savedFit.name
      : null

  async function save() {
    const state = session.getSnapshot()
    if (
      disabled ||
      saving ||
      !rig ||
      !state.measuredWearer ||
      !state.validation?.passed
    ) {
      return
    }
    setSaving(true)
    try {
      const setup = await options.capture()
      if (state.measuredWearer !== session.getSnapshot().measuredWearer) {
        throw new Error("The eye setup changed. Check the dots again.")
      }
      const name = rememberWearer(rig, setup, state.measuredWearer, nickname)
      const result = readWearers()
      if (!result.some((wearer) => wearer.name === name)) {
        throw new Error("Could not read the saved fit. Check browser storage.")
      }
      setWearers(result)
      setSelected(name)
      setNickname("")
      setSavedFit({ model: state.measuredWearer, name })
      setMessage("")
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save this fit."
      )
    } finally {
      setSaving(false)
    }
  }

  function forget() {
    if (!saved || pending || saving || disabled) {
      return
    }
    try {
      forgetWearer(saved.name)
      setWearers(readWearers())
      if (saved.name === savedFit?.name) {
        setSavedFit(null)
      }
      setMessage(`${saved.name} removed.`)
    } catch {
      setMessage("Could not remove the saved fit. Check browser storage.")
    }
  }

  async function resume() {
    if (!saved || pending || saving || disabled) {
      return
    }
    session.invalidate("")
    setPending("connecting")
    setMessage("Connecting the three cameras…")
    try {
      await options.restore(saved.setup)
      setPending("waiting")
    } catch (error) {
      setPending(null)
      setMessage(
        error instanceof Error
          ? error.message
          : "Reconnect the headset and try again."
      )
    }
  }

  const finish = useEffectEvent(async (signal: AbortSignal) => {
    if (signal.aborted || !saved || pending !== "waiting") {
      return
    }
    try {
      if (cameraKey !== saved.rig.cameraKey) {
        throw new Error(
          "Camera assignment, size or orientation changed. Restore the saved camera settings."
        )
      }
      if (rig?.id !== saved.rig.id) {
        options.onSelect(saved.rig)
        return
      }
      const current = await options.capture()
      if (signal.aborted) {
        return
      }
      if (JSON.stringify(current) !== JSON.stringify(saved.setup)) {
        throw new Error(
          "Eye models or camera settings differ. Fit this wearer again."
        )
      }
      session.resumeMeasuredWearer(saved.model)
      setMessage("")
      setPending(null)
      options.onLive()
    } catch (error) {
      if (!signal.aborted) {
        setPending(null)
        setMessage(
          error instanceof Error
            ? error.message
            : "Could not match this headset."
        )
      }
    }
  })
  useEffect(() => {
    if (pending !== "waiting") {
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort()
      setPending(null)
      setMessage(
        "Waiting for the saved eye models timed out. Check all three cameras."
      )
    }, 10000)
    if (ready && cameraKey && !disabled) {
      queueMicrotask(() => void finish(controller.signal))
    }
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [pending, ready, cameraKey, rig, disabled])
  function reset() {
    setMessage("")
    session.invalidate("")
  }
  return {
    saved,
    wearers,
    nickname,
    setNickname,
    select: (name: string) => {
      setSelected(name)
      setMessage("")
    },
    currentSaved,
    pending,
    saving,
    message,
    save,
    forget,
    resume,
    reset,
  }
}
