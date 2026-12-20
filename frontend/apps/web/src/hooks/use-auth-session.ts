import { getAuthClient } from "@/lib/auth-client"
import type { SessionData } from "@/lib/auth.types"
import { useCallback, useEffect, useState } from "react"
export function useAuthSession() {
  const [session, setSession] = useState<SessionData>(null)
  const [loadingSession, setLoadingSession] = useState(true)
  const isAuthenticated = Boolean(session?.user?.id)
  const loadSession = useCallback(async () => {
    setLoadingSession(true)
    try {
      const result = await getAuthClient().getSession()
      setSession(result.data?.user.emailVerified ? result.data : null)
    } catch {
      setSession(null)
    } finally {
      setLoadingSession(false)
    }
  }, [])
  const userId = session?.user.id
  useEffect(() => {
    if (!userId) {
      return
    }
    let active = true
    async function refresh() {
      try {
        const result = await getAuthClient().getSession()
        if (
          active &&
          (!result.data?.user.emailVerified || result.data.user.id !== userId)
        ) {
          setSession(null)
        }
      } catch {
        if (active) {
          setSession(null)
        }
      }
    }
    const timer = window.setInterval(refresh, 60000)
    window.addEventListener("focus", refresh)
    window.addEventListener("pageshow", refresh)
    window.addEventListener("storage", refreshSignOut)
    function refreshSignOut(event: StorageEvent) {
      if (event.key === "gazecore.signout") {
        void refresh()
      }
    }
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener("focus", refresh)
      window.removeEventListener("pageshow", refresh)
      window.removeEventListener("storage", refreshSignOut)
    }
  }, [userId])
  const signOut = useCallback(async () => {
    const result = await getAuthClient().signOut()
    if (result.error) {
      throw new Error("Sign out failed")
    }
    setSession(null)
    try {
      localStorage.setItem("gazecore.signout", String(Date.now()))
    } catch {
      /* Other tabs also recheck on focus. */
    }
  }, [])
  return {
    session,
    setSession,
    loadingSession,
    isAuthenticated,
    loadSession,
    signOut,
  }
}
