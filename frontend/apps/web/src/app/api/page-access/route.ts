import { NextResponse } from "next/server"
import { pageCookie } from "@/lib/page-access"
import { verifyPagePass } from "@/lib/verify-page-pass"

export async function POST(request: Request) {
  const pass = request.headers.get("x-gazecore-page") ?? ""
  const origin = request.headers.get("origin")
  if (!origin || URL.parse(origin)?.host !== request.headers.get("host")) {
    return new Response(null, { status: 403 })
  }
  try {
    if (!(await verifyPagePass(pass))) {
      return new Response(null, { status: 401 })
    }
    const response = new NextResponse(null, { status: 204 })
    response.cookies.set(pageCookie, pass, {
      path: "/",
      httpOnly: true,
      secure: origin.startsWith("https:"),
      sameSite: "lax",
      maxAge: 900,
    })
    return response
  } catch {
    return new Response(null, { status: 503 })
  }
}
