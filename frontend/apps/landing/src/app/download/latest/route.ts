import { builds, installer, releases } from "../platform"

const api = "https://gaze-core-api.nodehq.in/api/releases/latest"
const manifest = releases + "/latest/download/latest.json"

async function catalog(source: string) {
  const response = await fetch(source, {
    cache: "no-store",
    redirect: source === api ? "error" : "follow",
    signal: AbortSignal.timeout(3000),
  })
  if (!response.ok) throw Error("Catalog unavailable")
  const data = await response.json()
  const version = data.version
  if (source === api && version === null) return { version, downloads: [] }
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
    throw Error("Invalid version")

  const downloads = Object.values(builds).map(([, file]) =>
    installer(version, file)
  )
  if (source === api) {
    if (
      !Array.isArray(data.downloads) ||
      !downloads.every((url) => data.downloads.includes(url))
    )
      throw Error("Incomplete catalog")
  } else {
    // Mac updaters use tarballs. Fresh installs use the matching DMGs.
    const assets = Object.values(data.platforms ?? {}).map(
      (entry) => (entry as { url: string }).url
    )
    if (
      data.channel !== "stable" ||
      !downloads.every((url) =>
        assets.includes(url.replace(/\.dmg$/, ".app.tar.gz"))
      )
    )
      throw Error("Incomplete manifest")
  }
  return { version, downloads }
}

// Only metadata passes through the edge. All file links go directly to GitHub.
export async function GET() {
  try {
    const result = await catalog(api).catch(() => catalog(manifest))
    return Response.json(result, {
      headers: {
        "Cache-Control":
          "public, max-age=30, s-maxage=90, stale-while-revalidate=30",
      },
    })
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    })
  }
}
