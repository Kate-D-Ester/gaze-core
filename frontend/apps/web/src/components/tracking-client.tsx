"use client"
import { useEffect } from "react"
import { useAuthSession } from "@/hooks/use-auth-session"
import {
  configurePreview,
  trackingTicket,
} from "@/features/remote-eye-tracking/preview"
import { getBackendBaseUrl } from "@/lib/backend-base-url"
import dynamic from "next/dynamic"
import type { TrackingClientProps } from "./tracking-client.types"
function LoadingTracker() {
  return (
    <main
      className="grid min-h-svh place-items-center bg-[#090b09] text-sm text-[#a8d8c6]"
      role="status"
    >
      Loading tracker…
    </main>
  )
}
const EyeTrackingWorkspace = dynamic(
  () =>
    import("@/screens/eye-tracking-workspace").then(
      (module) => module.EyeTrackingWorkspace
    ),
  { ssr: false, loading: LoadingTracker }
)
const RemoteEyeTracking = dynamic(
  () =>
    import("@/screens/remote-eye-tracking-page").then(
      (module) => module.RemoteEyeTrackingPage
    ),
  { ssr: false, loading: LoadingTracker }
)
function RemoteClient() {
  const { session, loadSession, loadingSession } = useAuthSession()
  useEffect(() => {
    void loadSession()
  }, [loadSession])
  if (loadingSession) {
    return <LoadingTracker />
  }
  const user = session?.user
  const account = user ? { id: user.id, label: user.email } : undefined
  const server =
    new URLSearchParams(window.location.search).get("processing") === "server"
  if (server && !account) {
    return <main role="alert">Sign in to use server tracking.</main>
  }
  const endpoint = getBackendBaseUrl()
  configurePreview({
    desktop: false,
    account,
    ...(server && { endpoint, ticket: () => trackingTicket(endpoint) }),
  })
  return <RemoteEyeTracking key={user?.id ?? "trial"} />
}
export function TrackingClient({ mode }: TrackingClientProps) {
  if (mode === "remote") {
    return <RemoteClient />
  }
  return <EyeTrackingWorkspace key={mode} sceneMode={mode === "scene"} />
}
