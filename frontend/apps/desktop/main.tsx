import { androidClock, phone, mobileEvent, openDevice, output } from "./native"
import { Sharing } from "./share"
import { googleSignIn } from "./device"
import { frameClock } from "./clock"
import { createRoot } from "react-dom/client"
import { useState, useEffect, useRef, type FormEvent } from "react"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { RemoteEyeTrackingPage } from "@/screens/remote-eye-tracking-page"
import { ThemeProvider } from "@/components/theme-provider"
import { RootThemeStyles } from "@/features/tracking-ui/theme-styles"
import {
  AuthorizationError,
  configurePreview,
  preview,
  trackingTicket,
} from "@/features/remote-eye-tracking/preview"
import { startUpdates, trackingBusy } from "./updates"
import "@workspace/ui/globals.css"
import "./shell.css"

const endpoint = import.meta.env.VITE_API_URL || "http://localhost:4000"
const title =
  import.meta.env.VITE_CHANNEL === "stable" ? "GazeCore" : "GazeCore Preview"
function App() {
  const [sharing] = useState(() => new Sharing())
  const [shareCode, setShareCode] = useState("")
  const [permitted, setPermitted] = useState(false)
  const [overlay, setOverlay] = useState(false)
  const updateShare = (code: string) => {
    setShareCode(code)
    if (!phone) void invoke("set_sharing", { enabled: !!code })
  }
  const stopShare = () => {
    sharing.stop()
    updateShare("")
  }
  const stopCamera = () => {
    stopShare()
    setOverlay(false)
    if (phone) mobileEvent("stop")
    stageTo((current) => (current === "tracker" ? "camera" : current))
    setToken("")
    showSdk(false)
    trackingBusy(false)
    void output({ point: null, timestamp: 0, quality: 0 })
  }
  const login = useRef<AbortController | null>(null)
  const [code, setCode] = useState("")
  const session = useRef<string | null>(null)
  const [stage, stageTo] = useState("welcome")
  const [error, fail] = useState("")
  const [pending, setPending] = useState(false)
  const [sdk, showSdk] = useState(false)
  const [token, setToken] = useState("")
  const [update, report] = useState("")
  useEffect(() => {
    if (phone) {
      const stop = () => stopCamera()
      const permitted = () => setPermitted(true)
      const disabled = () => {
        setPermitted(false)
        setOverlay(false)
        report("Overlay unavailable. Check display permissions and try again.")
      }
      window.addEventListener("gaze-overlay-permitted", permitted)
      window.addEventListener("gaze-stop", stop)
      window.addEventListener("gaze-overlay-denied", disabled)
      return () => {
        window.removeEventListener("gaze-overlay-permitted", permitted)
        window.removeEventListener("gaze-stop", stop)
        window.removeEventListener("gaze-overlay-denied", disabled)
      }
    }
    if (import.meta.env.VITE_NATIVE_TEST !== "1") startUpdates(report)
    void listen("pause-camera", stopCamera)
    void listen("manage-sdk", () => {
      if (!preview()?.ticket) {
        fail("Sign in before enabling SDK access.")
        return
      }
      showSdk(true)
    })
    void listen("overlay-error", () =>
      report("Overlay unavailable on this desktop")
    )
  }, [])
  async function access(enabled: boolean) {
    try {
      setToken(await invoke<string>("sdk_access", { enabled }))
    } catch {
      report("SDK service unavailable. Please retry.")
    }
  }
  function signOut(message = "") {
    const bearer = session.current
    session.current = null
    configurePreview(undefined)
    if (bearer) {
      void fetch(endpoint + "/api/auth/sign-out", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + bearer,
          "Content-Type": "application/json",
        },
        body: "{}",
        credentials: "omit",
        signal: AbortSignal.timeout(8000),
      })
        .then((response) => {
          if (!response.ok)
            report("Signed out locally. Could not end the server session.")
        })
        .catch(() => report("Signed out locally. Could not reach GazeCore."))
    }
    trackingBusy(false)
    stopShare()
    setOverlay(false)
    if (phone) mobileEvent("stop")
    else void invoke("sdk_access", { enabled: false })
    void output({ point: null, timestamp: 0, quality: 0 })
    showSdk(false)
    setToken("")
    stageTo("welcome")
    fail(message)
  }
  function configure(secret: string) {
    configurePreview({
      desktop: true,
      phone,
      manageAccess: () => showSdk(true),
      clock:
        phone === "android" ? androidClock() : phone ? undefined : frameClock(),
      endpoint,
      ticket: () => trackingTicket(endpoint, secret),
      unauthorized: () => signOut("Your session expired. Sign in again."),
      busy: trackingBusy,
      publish: (sample) => {
        void output(sample)
          .then((point) => sharing.send({ ...sample, point }))
          .catch(() => report("Gaze output unavailable"))
      },
    })
    fail("")
    stageTo("camera")
  }
  async function google() {
    const attempt = new AbortController()
    login.current = attempt
    setPending(true)
    fail("")
    try {
      const secret = await googleSignIn(
        endpoint,
        phone ?? "desktop",
        attempt.signal,
        async (code) => {
          setCode(code)
          await openDevice(code)
        }
      )
      await trackingTicket(endpoint, secret)
      if (attempt.signal.aborted) return
      session.current = secret
      configure(secret)
    } catch (error) {
      if (!attempt.signal.aborted)
        fail(
          error instanceof Error
            ? error.message
            : "Could not open Google sign-in."
        )
    } finally {
      if (login.current === attempt) {
        login.current = null
        setCode("")
        setPending(false)
      }
    }
  }
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setPending(true)
    try {
      let secret = String(values.get("key") || "").trim()
      if (stage === "key" && !secret) throw Error()
      if (stage !== "key") {
        const response = await fetch(endpoint + "/api/auth/sign-in/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: values.get("email"),
            password: values.get("password"),
          }),
          signal: AbortSignal.timeout(10000),
        })
        if (response.status === 401 || response.status === 403) {
          fail("Check your email and password, then try again.")
          return
        }
        secret = response.headers.get("set-auth-token") || ""
        if (!response.ok || !secret) throw Error()
      }
      await trackingTicket(endpoint, secret)
      session.current = stage === "key" ? null : secret
      configure(secret)
    } catch (error) {
      fail(
        error instanceof AuthorizationError
          ? "Access denied. Check your GazeCore credentials."
          : "Could not reach GazeCore. Check your connection and try again."
      )
    } finally {
      setPending(false)
    }
  }
  async function allow() {
    setPending(true)
    try {
      const ticket = preview()?.ticket
      try {
        if (!ticket) throw Error()
        await ticket()
      } catch {
        signOut("Could not verify your session. Reconnect and sign in again.")
        return
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      })
      stream.getTracks().forEach((track) => track.stop())
      fail("")
      stageTo("tracker")
    } catch {
      fail("Check Camera in system privacy settings, then try again.")
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      {stage === "tracker" ? (
        <RemoteEyeTrackingPage />
      ) : (
        <main className="onboard">
          <section key={stage}>
            <small>{title}</small>
            {code ? (
              <>
                <h1>Check your browser</h1>
                <p>
                  Sign in with Google, then approve only if the code matches.
                </p>
                <code>{code}</code>
                <button
                  className="secondary"
                  onClick={() => {
                    login.current?.abort()
                    login.current = null
                    setCode("")
                    setPending(false)
                  }}
                >
                  Cancel
                </button>
              </>
            ) : stage === "camera" ? (
              <>
                <h1>Allow camera access</h1>
                {phone ? (
                  <p>
                    Your front camera measures your gaze. Video stays on this
                    device.{" "}
                    {phone === "android"
                      ? "For a floating bubble, allow display over other apps before starting the camera. Turn it on in App after calibration."
                      : "Keep GazeCore open while tracking."}
                  </p>
                ) : (
                  <p>
                    GazeCore needs your camera to find your eyes. Video stays on
                    your device. After calibration, choose Desktop gaze bubble
                    in the menu bar or system tray. Closing the window keeps
                    tracking while the bubble or SDK access is on. Stop camera
                    or Quit ends tracking.
                  </p>
                )}
                {phone === "android" && (
                  <button
                    disabled={pending || permitted}
                    className="secondary"
                    onClick={() => mobileEvent("permission")}
                  >
                    {permitted
                      ? "Display permission granted"
                      : "Allow floating bubble (optional)"}
                  </button>
                )}
                <button disabled={pending} onClick={allow}>
                  Allow camera
                </button>
                <button
                  className="secondary"
                  disabled={pending}
                  onClick={() => signOut()}
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <h1>Sign in to GazeCore</h1>
                <p>
                  Your camera video stays on this device. GazeCore uses your
                  measurements to calculate gaze coordinates.
                </p>
                {stage === "welcome" && (
                  <>
                    <button
                      type="button"
                      className="google"
                      disabled={pending}
                      onClick={google}
                    >
                      Continue with Google
                    </button>
                    <div className="separator">or</div>
                  </>
                )}
                <form onSubmit={signIn}>
                  {stage === "key" ? (
                    <input
                      required
                      autoComplete="off"
                      name="key"
                      type="password"
                      aria-label="API key"
                      placeholder="API key"
                    />
                  ) : (
                    <>
                      <input
                        required
                        name="email"
                        type="email"
                        aria-label="Email"
                        autoComplete="username"
                        placeholder="Email"
                      />
                      <input
                        required
                        name="password"
                        type="password"
                        aria-label="Password"
                        autoComplete="current-password"
                        placeholder="Password"
                      />
                    </>
                  )}
                  <button disabled={pending}>
                    {stage === "key" ? "Connect" : "Sign in"}
                  </button>
                </form>
                <button
                  disabled={pending}
                  className="secondary"
                  onClick={() => stageTo(stage === "key" ? "welcome" : "key")}
                >
                  {stage === "key" ? "Use email" : "Use an API key"}
                </button>
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </section>
        </main>
      )}
      {sdk && (stage === "camera" || stage === "tracker") && (
        <div className="onboard dialog">
          <section>
            <h1>{phone ? "App controls" : "SDK access"}</h1>
            {phone === "android" && (
              <button
                onClick={() => {
                  if (!overlay) {
                    setOverlay(true)
                    mobileEvent("overlay")
                  } else {
                    setOverlay(false)
                    mobileEvent("stop")
                  }
                }}
              >
                {overlay ? "Stop floating bubble" : "Enable floating bubble"}
              </button>
            )}
            {!phone && (
              <>
                <p>
                  Only share this code with a trusted app. Anyone with it on
                  this computer can read live gaze after webcam calibration.
                </p>
                {token && <code>{token}</code>}
                <button onClick={() => access(!token)}>
                  {token ? "Revoke access" : "Generate access code"}
                </button>
              </>
            )}
            <p>
              Share calibrated coordinates with a trusted app for up to 15
              minutes. The reader also needs a valid GazeCore API key or
              session.
            </p>
            {shareCode && <code className="grant">{shareCode}</code>}
            <button
              disabled={shareCode === "Connecting…"}
              onClick={() => {
                if (shareCode) {
                  stopShare()
                  return
                }
                setShareCode("Connecting…")
                void sharing.start(updateShare).catch(() => {
                  setShareCode("")
                  report("Could not start sharing")
                })
              }}
            >
              {shareCode ? "Stop sharing" : "Share across devices"}
            </button>
            {phone && (
              <button className="secondary" onClick={() => signOut()}>
                Sign out
              </button>
            )}
            <button className="secondary" onClick={() => showSdk(false)}>
              Done
            </button>
          </section>
        </div>
      )}
      {update && (
        <div role="status" className="update">
          {update}
        </div>
      )}
    </>
  )
}
document.title = title
document.documentElement.className = "dark " + RootThemeStyles
document.body.className =
  "min-h-svh bg-background font-sans text-foreground antialiased"
createRoot(document.getElementById("root")!).render(
  <ThemeProvider forcedTheme="dark">
    <App />
  </ThemeProvider>
)
if (import.meta.env.VITE_NATIVE_TEST === "1")
  void import("./smoke").then((m) => m.smoke())
