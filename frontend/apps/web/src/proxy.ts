import { pageCookie } from "./lib/page-access"
import { verifyPagePass } from "./lib/verify-page-pass"
import { NextResponse, type NextRequest } from "next/server"
import { signInPath } from "./lib/sign-in-destination"
import { configuredBackend } from "./lib/configured-backend"

export const config = { matcher: ["/dashboard/:path*", "/trial/:path*"] }

async function verifiedSession(request: NextRequest) {
  const pass = request.cookies.get(pageCookie)?.value
  if (pass && (await verifyPagePass(pass))) {
    return true
  }
  const token =
    request.cookies.get("__Secure-better-auth.session_token") ??
    request.cookies.get("better-auth.session_token")
  if (!token?.value) {
    return false
  }
  const base = configuredBackend()
  if (!base) {
    throw new Error("Invalid backend configuration")
  }
  const result = await fetch(base + "/api/auth/get-session", {
    headers: { cookie: token.name + "=" + encodeURIComponent(token.value) },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  })
  if (result.status === 401 || result.status === 403) {
    return false
  }
  if (!result.ok) {
    throw new Error("Session check unavailable")
  }
  const session = await result.json()
  return Boolean(
    session?.user?.id &&
    session.user.emailVerified === true &&
    session.session?.userId === session.user.id
  )
}

export async function proxy(request: NextRequest) {
  try {
    const response = (await verifiedSession(request))
      ? NextResponse.next()
      : NextResponse.redirect(new URL(signInPath(request.nextUrl), request.url))
    response.headers.set("Cache-Control", "private, no-store")
    return response
  } catch {
    return new NextResponse(
      "Could not verify your session. Refresh to try again.",
      { status: 503, headers: { "Cache-Control": "no-store" } }
    )
  }
}
