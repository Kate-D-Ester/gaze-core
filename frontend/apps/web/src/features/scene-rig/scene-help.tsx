import { useEffect, useId, useRef, useState } from "react"
import { Eye } from "lucide-react"
import { EyeTooltip } from "../eye-tracking/components/eye-tooltip"
import type { HelpTipProps } from "../eye-tracking/components/help-tip.types"

export function SceneHelp({ label, text }: HelpTipProps) {
  const id = useId()
  const [button, setButton] = useState<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const pinned = useRef(false)
  function dismiss() {
    pinned.current = false
    setOpen(false)
  }
  useEffect(() => {
    if (!open) {
      return
    }
    function outside(event: PointerEvent) {
      if (!button?.contains(event.target as Node)) {
        dismiss()
      }
    }
    function key(event: KeyboardEvent) {
      if (event.key === "Escape") {
        dismiss()
      }
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", key)
    }
  }, [button, open])
  return (
    <>
      <button
        className="rig-eye-help"
        type="button"
        ref={setButton}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => {
          if (e.pointerType === "mouse") {
            setOpen(true)
          }
        }}
        onPointerLeave={() => {
          if (!pinned.current) {
            setOpen(false)
          }
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) {
            setOpen(true)
          }
        }}
        onBlur={dismiss}
        onClick={() => {
          if (pinned.current) {
            dismiss()
            return
          }
          pinned.current = true
          setOpen(true)
        }}
      >
        <Eye size={18} aria-hidden />
      </button>
      {open && button && <EyeTooltip text={text} anchor={button} id={id} />}
    </>
  )
}
