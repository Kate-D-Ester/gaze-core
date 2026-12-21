"use client"

import { useEffect } from "react"
import { clearLegacySignInCredentials } from "@/lib/legacy-sign-in-cleanup"

/** Applies one-time browser data migrations on every route, including public pages. */
export function BrowserMaintenance() {
  useEffect(() => {
    clearLegacySignInCredentials()
    const url = new URL(window.location.href)
    if (url.searchParams.get("__gc_upgrade") === "1") {
      url.searchParams.delete("__gc_upgrade")
      window.history.replaceState(window.history.state, "", url.href)
    }
  }, [])
  return null
}
