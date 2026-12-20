import { useState } from "react"
import { Trash2 } from "lucide-react"

type Props = {
  kind: "profiles" | "recordings"
  items: { id: string; name: string; description?: string }[]
  disabled?: boolean
  remove: (ids: string[]) => void | Promise<void>
}

export function DeleteSelection({ kind, items, disabled, remove }: Props) {
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState("")
  const ids = new Set(open ? items.map((item) => item.id) : [])
  const selected = selection.filter((id) => ids.has(id))
  const checked = new Set(selected)
  const all = selected.length === items.length
  const action = confirming ? "Delete permanently" : "Delete selected"
  async function commit() {
    if (!selected.length || disabled || pending) {
      return
    }
    setPending(true)
    setIssue("")
    try {
      await remove(selected)
      setSelection([])
      setConfirming(false)
    } catch {
      setIssue(
        "Could not delete the selected " +
          kind +
          ". Check device storage and try again."
      )
    } finally {
      setPending(false)
    }
  }
  if (!items.length) {
    return null
  }
  return (
    <details
      className="w-full min-w-0 text-left text-sm"
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
        if (!event.currentTarget.open && !pending) {
          setSelection([])
          setConfirming(false)
          setIssue("")
        }
      }}
    >
      <summary className="cursor-pointer py-2">
        Manage {kind} ({items.length})
      </summary>
      {open && (
        <fieldset
          disabled={disabled || pending}
          className="grid min-w-0 gap-2 py-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span>{selected.length} selected</span>
            <button
              type="button"
              disabled={confirming}
              className="underline"
              onClick={() => setSelection(all ? [] : [...ids])}
            >
              {all ? "Clear selection" : "Select all"}
            </button>
          </div>
          <div className="max-h-48 overflow-y-auto">
            {items.map(({ id, name, description }) => (
              <label
                key={id}
                className="flex cursor-pointer items-center gap-3 border-b border-current/15 py-2"
              >
                <input
                  type="checkbox"
                  checked={checked.has(id)}
                  disabled={confirming}
                  onChange={(event) =>
                    setSelection(
                      event.currentTarget.checked
                        ? [...selected, id]
                        : selected.filter((value) => value !== id)
                    )
                  }
                />
                <span className="min-w-0 wrap-anywhere">
                  {name}
                  {description && (
                    <small className="block opacity-75">{description}</small>
                  )}
                </span>
              </label>
            ))}
          </div>
          {confirming && (
            <p role="alert">
              Permanently delete {selected.length} selected{" "}
              {selected.length === 1 ? kind.slice(0, -1) : kind} from this
              device?{" "}
              {kind === "recordings"
                ? "Downloaded files stay in place."
                : "Your current live calibration will keep working."}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {confirming && (
              <button
                type="button"
                onClick={() => {
                  setConfirming(false)
                  setIssue("")
                }}
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              className="flex items-center gap-2 rounded-lg bg-red-500/15 px-3 py-2 disabled:opacity-50"
              disabled={!selected.length}
              onClick={() => (confirming ? void commit() : setConfirming(true))}
            >
              <Trash2 size={15} aria-hidden="true" />
              {pending ? "Deleting…" : action}
            </button>
          </div>
          {issue && <p role="alert">{issue}</p>}
        </fieldset>
      )}
    </details>
  )
}
