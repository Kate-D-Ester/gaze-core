import { useEffect, useId, useRef, type ReactNode } from "react"
import { X } from "lucide-react"

export function Controls({
  title = "App controls",
  close,
  children,
}: {
  title?: string
  close: () => void
  children: ReactNode
}) {
  const heading = useId()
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
      aria-labelledby={heading}
      onCancel={close}
      onClick={(event) => {
        if (event.target === ref.current) close()
      }}
    >
      <section>
        <header>
          <h2 id={heading}>{title}</h2>
          <button
            type="button"
            className="plain"
            aria-label="Close"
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
