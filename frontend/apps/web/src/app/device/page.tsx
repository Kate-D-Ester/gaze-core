"use client"

import { useEffect, useRef, useState } from "react"
import { getAuthClient } from "@/lib/auth-client"
import { getAuthBaseUrl } from "@/lib/backend-base-url"
import { Button } from "@workspace/ui/components/button"

const clients = new Map([
  ["gazecore-desktop", "desktop app"],
  ["gazecore-android", "Android app"],
  ["gazecore-ios", "iOS app"],
])

export default function DevicePage() {
  const started = useRef(false)
  const [message, setMessage] = useState("Opening Google sign-in…")
  const [code, setCode] = useState("")
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (started.current) {
      return
    }
    started.current = true
    async function begin() {
      const query = new URLSearchParams(location.search)
      const userCode = query.get("user_code") || ""
      if (!/^[A-Z0-9]{8}$/.test(userCode) || query.has("error")) {
        throw Error()
      }
      if (!query.has("confirm")) {
        const callback = new URL("/device", location.origin)
        callback.searchParams.set("user_code", userCode)
        callback.searchParams.set("confirm", "1")
        const result = await getAuthClient().signIn.social({
          provider: "google",
          callbackURL: callback.href,
          errorCallbackURL: location.origin + "/device?error=1",
        })
        if (result.error) {
          throw Error()
        }
        return
      }
      const { data } = await getAuthClient().getSession()
      if (!data?.user.emailVerified) {
        throw Error()
      }
      const response = await fetch(
        getAuthBaseUrl() + "/device?user_code=" + userCode,
        { credentials: "include", cache: "no-store" }
      )
      const device = await response.json()
      const client = clients.get(device.client_id)
      if (!response.ok || !client || device.status !== "pending") {
        throw Error()
      }
      setMessage(
        "Sign in to the GazeCore " +
          client +
          " as " +
          data.user.email +
          "? Only approve if this code matches the one shown in your app."
      )
      setCode(userCode)
    }
    void begin().catch(() =>
      setMessage(
        "Sign-in could not be completed. Return to the app and start again."
      )
    )
  }, [])
  async function decide(action: "approve" | "deny") {
    setPending(true)
    try {
      const response = await fetch(getAuthBaseUrl() + "/device/" + action, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userCode: code }),
      })
      if (!response.ok) {
        throw Error()
      }
      setMessage(
        action === "approve"
          ? "Approved. Return to the GazeCore app to continue."
          : "Request declined. You can close this tab."
      )
    } catch {
      setMessage("Request unavailable or expired. Start again from GazeCore.")
    } finally {
      setCode("")
      setPending(false)
    }
  }
  return (
    <main className="grid min-h-svh place-items-center bg-[#181411] p-6 text-[#fff5ec]">
      <section className="w-full max-w-md">
        <p className="text-sm text-[#edbf93]">GazeCore</p>
        <h1 className="my-4 font-serif text-4xl">
          {code ? "Confirm your device" : "Device sign-in"}
        </h1>
        <p role="status" className="leading-relaxed text-[#dbccbf]">
          {message}
        </p>
        {code && (
          <>
            <p className="my-7 font-mono text-3xl tracking-[.18em]">{code}</p>
            <div className="flex gap-4">
              <Button disabled={pending} onClick={() => void decide("approve")}>
                Approve sign-in
              </Button>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => void decide("deny")}
              >
                Decline
              </Button>
            </div>
          </>
        )}
      </section>
    </main>
  )
}
