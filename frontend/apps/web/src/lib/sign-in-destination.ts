const destinations = new Set([
  "/dashboard",
  "/trial/remote-eye-tracking",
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

export function signInPath(url: Pick<URL, "pathname">) {
  return "/auth?next=" + encodeURIComponent(signInDestination(url.pathname))
}
