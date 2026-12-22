// Cache only the catalog at the edge. Installers never pass through Vercel.
export async function GET() {
  try {
    const response = await fetch(
      "https://gaze-core-api.nodehq.in/api/releases/latest",
      {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(6000),
      }
    )
    if (!response.ok) throw Error("Catalog unavailable")
    const { version, downloads } = await response.json()
    if (version !== null && !/^\d+\.\d+\.\d+$/.test(version))
      throw Error("Invalid version")
    return Response.json(
      { version, downloads },
      {
        headers: {
          "Cache-Control":
            "public, max-age=30, s-maxage=90, stale-while-revalidate=30",
        },
      }
    )
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    })
  }
}
