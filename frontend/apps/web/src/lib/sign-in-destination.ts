const destinations = new Set([
  "/dashboard",
  "/trial/remote-eye-tracking",
  "/trial/remote-eye-tracking?processing=server",
  "/trial/screen-eye-tracking",
  "/trial/scene-camera-eye-tracking",
])

export function signInDestination(value: string | null) {
  return value && destinations.has(value) ? value : "/dashboard"
}

export function afterSignIn() {
  return signInDestination(
    new URLSearchParams(window.location.search).get("next")
  )
}

export function signInPath(url: {
  pathname: string
  searchParams: URLSearchParams
}) {
  const server =
    url.pathname === "/trial/remote-eye-tracking" &&
    url.searchParams.get("processing") === "server"
  const next = signInDestination(
    url.pathname + (server ? "?processing=server" : "")
  )
  return "/auth?next=" + encodeURIComponent(next)
}
