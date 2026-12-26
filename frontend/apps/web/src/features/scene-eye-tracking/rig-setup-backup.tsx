import { useLayoutEffect, useRef, useState } from "react"
import { EyeButtonStyles, EyeFieldStyles } from "../tracking-ui/control-styles"
import { download } from "./download"
import {
  parseRigProfileFile,
  saveRigProfile,
  type MeasuredRigProfile,
} from "./rig-profile"
import type { RigBackupProps, RigTransferProps } from "./rig-setup.types"

function ConfirmRigTransfer({
  profile,
  onConfirm,
  onCancel,
}: RigTransferProps) {
  const [sameRig, setSameRig] = useState(false)
  const [left, setLeft] = useState(false)
  const [right, setRight] = useState(false)
  const [name, setName] = useState(profile.name)
  return (
    <fieldset className="grid gap-2 rounded-md border border-[var(--line)] p-3">
      <legend>Bind factory measurement · {profile.name}</legend>
      <p>
        The camera modes match. Check the physical headset and the marks on both
        joints before binding this measurement to the connected cameras.
      </p>
      <label>
        <input
          type="checkbox"
          checked={sameRig}
          onChange={(e) => setSameRig(e.target.checked)}
        />{" "}
        This is the measured headset. Its left, right and scene cameras are in
        the same roles, with the original lenses and focus settings.
      </label>
      <label>
        <input
          type="checkbox"
          checked={left}
          onChange={(e) => setLeft(e.target.checked)}
        />{" "}
        The left mount matches <strong>{profile.mounts.left}</strong>.
      </label>
      <label>
        <input
          type="checkbox"
          checked={right}
          onChange={(e) => setRight(e.target.checked)}
        />{" "}
        The right mount matches <strong>{profile.mounts.right}</strong>.
      </label>
      <label className={EyeFieldStyles}>
        Local profile name
        <input
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          className={EyeButtonStyles}
          disabled={!sameRig || !left || !right || !name.trim()}
          onClick={() => onConfirm(name.trim())}
        >
          Bind to these cameras
        </button>
        <button type="button" className={EyeButtonStyles} onClick={onCancel}>
          Cancel import
        </button>
      </div>
      <small>
        After binding, select the mount pair and complete wearer calibration and
        its independent check.
      </small>
    </fieldset>
  )
}

export function RigProfileBackup({
  selected,
  cameraKey,
  cameraModes,
  disabled,
  onImport,
}: RigBackupProps) {
  const [error, setError] = useState("")
  const [pending, setPending] = useState<MeasuredRigProfile | null>(null)
  const [notice, setNotice] = useState("")
  const task = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => task.current?.abort(), [cameraKey, disabled])
  async function restore(file: File | undefined) {
    if (!file || !cameraKey || disabled) {
      return
    }
    task.current?.abort()
    setPending(null)
    setNotice("")
    const controller = new AbortController()
    task.current = controller
    setError("")
    try {
      if (file.size > 65536) {
        throw new Error("Choose a measured rig profile JSON file under 64 KB.")
      }
      const text = await file.text()
      controller.signal.throwIfAborted()
      const profile = parseRigProfileFile(text, cameraKey, cameraModes)
      if (profile.cameraKey !== cameraKey) {
        setPending(profile)
      } else {
        saveRigProfile(profile)
        onImport(profile)
        setNotice("Imported. Confirm the mount pair before use.")
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(
          e instanceof Error ? e.message : "Could not import the profile."
        )
      }
    }
  }
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">
        Back up or restore a rig profile
      </summary>
      <p className="mt-2">
        Backups include the measured optics, camera signature and both mount
        settings. To move a factory measurement to another laptop, connect the
        same headset in its saved camera modes and confirm both mount marks.
      </p>
      <button
        type="button"
        disabled={!selected || disabled}
        className={EyeButtonStyles}
        onClick={() => {
          if (selected) {
            download(
              new Blob([JSON.stringify(selected, null, 2)], {
                type: "application/json",
              }),
              `measured-rig-${selected.id}.json`
            )
          }
        }}
      >
        Export selected rig
      </button>
      <label className={EyeFieldStyles}>
        Import rig JSON
        <input
          type="file"
          accept=".json,application/json"
          disabled={!cameraKey || disabled}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            void restore(file)
          }}
        />
      </label>
      {pending && (
        <ConfirmRigTransfer
          profile={pending}
          onCancel={() => {
            setPending(null)
            setError("")
          }}
          onConfirm={(name) => {
            if (!cameraKey || disabled) {
              return
            }
            try {
              const local = {
                ...pending,
                name,
                id: crypto.randomUUID(),
                cameraKey,
              }
              saveRigProfile(local)
              setPending(null)
              setError("")
              setNotice(
                "Bound to the connected cameras. Confirm the mount pair before use."
              )
              onImport(local)
            } catch (e) {
              setError(
                e instanceof Error
                  ? e.message
                  : "Could not bind the measured profile."
              )
            }
          }}
        />
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
