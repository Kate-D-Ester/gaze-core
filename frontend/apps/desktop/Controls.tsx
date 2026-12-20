import { useEffect, useRef, type ReactNode } from "react"
import { X } from "lucide-react"

export function Controls({
  close,
  children,
}: {
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="app-controls"
      aria-labelledby="controls-heading"
      onCancel={close}
      onClick={(event) => {
        if (event.target === ref.current) close()
      }}
    >
      <section>
        <header>
          <h2 id="controls-heading">App controls</h2>
          <button
            type="button"
            className="plain"
            aria-label="Close controls"
            onClick={close}
          >
            <X size={19} />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  )
}
