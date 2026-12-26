"use client"
import { webExperiences } from "@/features/web-experiences"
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
import { WorkspaceLoading } from "./workspace-loading"

function LoadingTracker() {
  return <WorkspaceLoading>Loading tracker…</WorkspaceLoading>
}
const EyeTrackingWorkspace = dynamic(
  () =>
    import("@/screens/eye-tracking-workspace").then(
      (module) => module.EyeTrackingWorkspace
    ),
  { ssr: false, loading: LoadingTracker }
)
const SceneStudio = dynamic(
  () =>
    import("@/features/scene-rig/scene-studio").then(
      (module) => module.SceneStudio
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
  if (mode === "scene") {
    return (
      <SceneStudio
        key={user.id}
        endpoint={getBackendBaseUrl()}
        onUnauthorized={() =>
          window.location.replace(signInPath(new URL(window.location.href)))
        }
      />
    )
  }
  if (mode !== "remote") {
    return <EyeTrackingWorkspace key={mode + user.id} />
  }
  const account = { id: user.id, label: user.email }
  const endpoint = getBackendBaseUrl()
  configurePreview({
    desktop: false,
    account,
    endpoint,
    ticket: () => trackingTicket(endpoint),
  })
  return <RemoteEyeTracking key={user.id} experiences={webExperiences} />
}
