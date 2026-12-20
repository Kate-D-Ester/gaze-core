"use client"
import * as React from "react"
import type {
  ResolvedTheme,
  Theme,
  ThemeProviderProps,
  ThemeProviderState,
} from "./theme-provider.types"

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)"

const ThemeProviderContext = React.createContext<
  ThemeProviderState | undefined
>(undefined)

function isTheme(value: string | null): value is Theme {
  if (value === null) {
    return false
  }

  return value === "dark" || value === "light" || value === "system"
}

function getSystemTheme(): ResolvedTheme {
  if (window.matchMedia(COLOR_SCHEME_QUERY).matches) {
    return "dark"
  }

  return "light"
}

function readTheme(storageKey: string, fallback: Theme): Theme {
  try {
    const stored = localStorage.getItem(storageKey)
    return isTheme(stored) ? stored : fallback
  } catch {
    return fallback
  }
}

function createThemePreference(storageKey: string, defaultTheme: Theme) {
  let current = readTheme(storageKey, defaultTheme)
  const listeners = new Set<() => void>()
  function update(next: Theme) {
    current = next
    for (const listener of listeners) {
      listener()
    }
  }
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) {
      update(isTheme(event.newValue) ? event.newValue : defaultTheme)
    }
  }
  return {
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener)
      window.addEventListener("storage", onStorage)
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          window.removeEventListener("storage", onStorage)
        }
      }
    },
    save(next: Theme) {
      update(next)
      try {
        localStorage.setItem(storageKey, next)
      } catch {
        return
      }
    },
  }
}

export function ThemeProvider({
  children,
  defaultTheme = "dark",
  forcedTheme,
  storageKey = "gazecore-theme",
  ...props
}: ThemeProviderProps) {
  const preference = React.useMemo(
    () => createThemePreference(storageKey, defaultTheme),
    [defaultTheme, storageKey]
  )
  const preferredTheme = React.useSyncExternalStore(
    preference.subscribe,
    preference.snapshot,
    () => defaultTheme
  )
  const theme = forcedTheme ?? preferredTheme

  const setTheme = React.useCallback(
    (nextTheme: Theme) => {
      if (forcedTheme) {
        return
      }
      preference.save(nextTheme)
    },
    [forcedTheme, preference]
  )

  const applyTheme = React.useCallback((nextTheme: Theme) => {
    const root = document.documentElement
    const resolvedTheme = nextTheme === "system" ? getSystemTheme() : nextTheme
    root.classList.remove("light", "dark")
    root.classList.add(resolvedTheme)
  }, [])

  React.useEffect(() => {
    applyTheme(theme)

    if (theme !== "system") {
      return undefined
    }

    const mediaQuery = window.matchMedia(COLOR_SCHEME_QUERY)
    const handleChange = () => {
      applyTheme("system")
    }

    mediaQuery.addEventListener("change", handleChange)

    return () => {
      mediaQuery.removeEventListener("change", handleChange)
    }
  }, [theme, applyTheme])

  const value = React.useMemo(
    () => ({
      theme,
      setTheme,
    }),
    [theme, setTheme]
  )

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  )
}

export const useTheme = () => {
  const context = React.useContext(ThemeProviderContext)

  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider")
  }

  return context
}
