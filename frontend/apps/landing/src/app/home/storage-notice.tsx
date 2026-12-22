"use client"

import { useEffect, useState } from "react"

const key = "gazecore.storage-notice.v1"

export function StorageNotice() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    try {
      setOpen(localStorage.getItem(key) !== "seen")
    } catch {
      setOpen(true)
    }
  }, [])

  function dismiss() {
    setOpen(false)
    try {
      localStorage.setItem(key, "seen")
    } catch {
      // The notice can still be dismissed when storage is blocked.
    }
  }

  return (
    <>
      <button
        type="button"
        className="gc-storage-link"
        onClick={() => setOpen(true)}
      >
        Cookies &amp; storage
      </button>
      {open && (
        <aside className="gc-notice" aria-label="Cookies and browser storage">
          <p>
            This site saves your theme and this notice’s dismissal in your
            browser. The GazeCore app uses cookies to keep you signed in.
          </p>
          <button type="button" onClick={dismiss}>
            Got it
          </button>
        </aside>
      )}
    </>
  )
}
