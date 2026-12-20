"use client"
import { signInPath } from "@/lib/sign-in-destination"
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
export function TrackingClient({ mode }: TrackingClientProps) {
  const { session, loadSession, loadingSession } = useAuthSession()
  useEffect(() => {
    void loadSession()
  }, [loadSession])
  const user = session?.user
  useEffect(() => {
    if (!loadingSession && !user) {
      window.location.replace(signInPath(new URL(window.location.href)))
    }
  }, [loadingSession, user])
  if (loadingSession || !user) {
    return <LoadingTracker />
  }
  if (mode !== "remote") {
    return (
      <EyeTrackingWorkspace key={mode + user.id} sceneMode={mode === "scene"} />
    )
  }
  const account = { id: user.id, label: user.email }
  const server =
    new URLSearchParams(window.location.search).get("processing") === "server"
  const endpoint = getBackendBaseUrl()
  configurePreview({
    desktop: false,
    account,
    ...(server && { endpoint, ticket: () => trackingTicket(endpoint) }),
  })
  return <RemoteEyeTracking key={user.id} />
}
