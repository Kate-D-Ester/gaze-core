export function configuredBackend() {
  // Runtime server settings must precede NEXT_PUBLIC's build-time fallback.
  // Next replaces public environment references in compiled server routes too.
  const configured =
    process.env.GAZECORE_BACKEND_URL ??
    process.env.VITE_GAZECORE_BACKEND_URL ??
    process.env.NEXT_PUBLIC_GAZECORE_BACKEND_URL ??
    "http://localhost:4000"
  const url = URL.parse(configured)
  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return null
  }
  return url.href.replace(/\/+$/, "")
}
