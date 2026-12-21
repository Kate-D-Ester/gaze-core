import { useState, useEffect } from "react"
const THEME_KEY = "gazecore.theme"

function readRemoteTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"
  } catch {
    return "dark"
  }
}

export function useRemoteTheme() {
  const [theme, setTheme] = useState(readRemoteTheme)
  useEffect(() => {
    document.documentElement.dataset.workspaceTheme = theme
  }, [theme])
  useEffect(() => {
    function syncTheme(event: StorageEvent) {
      if (!event.key || event.key === THEME_KEY) {
        setTheme(readRemoteTheme())
      }
    }
    window.addEventListener("storage", syncTheme)
    return () => window.removeEventListener("storage", syncTheme)
  }, [])
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark"
    setTheme(next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      return
    }
  }
  return { theme, toggleTheme }
}
