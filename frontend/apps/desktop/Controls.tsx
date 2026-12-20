import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Copy, Eye, EyeOff, X } from "lucide-react"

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

export function AccessCode({ value, label }: { value: string; label: string }) {
  const [shown, reveal] = useState(false)
  const [result, setResult] = useState("")
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(""), 3000)
    return () => clearTimeout(timer)
  }, [result])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setResult("Copied")
    } catch {
      reveal(true)
      setResult("Select the code to copy it manually.")
    }
  }
  return (
    <div className="access-code">
      <code>{shown ? value : "•••• •••• ••••"}</code>
      <button
        className="plain"
        aria-label={(shown ? "Hide " : "Show ") + label}
        onClick={() => reveal(!shown)}
      >
        {shown ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
      <button className="plain" aria-label={"Copy " + label} onClick={copy}>
        {result === "Copied" ? <Check size={17} /> : <Copy size={17} />}
      </button>
      {result && <small role="status">{result}</small>}
    </div>
  )
}
