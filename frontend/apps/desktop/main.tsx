import { androidClock, phone, mobileEvent, openDevice, output } from "./native"
import { SlidersHorizontal, Eye, LogOut, VideoOff } from "lucide-react"
import { StudioLandscape } from "@/features/remote-eye-tracking/components/remote-mode-picker"
import { SdkControls } from "./SdkControls"
import { CameraHelp } from "./CameraHelp"
import { Controls } from "./Controls"
import { Sharing, type Grant } from "./share"
import { googleSignIn } from "./device"
import { frameClock } from "./clock"
import { createRoot } from "react-dom/client"
import { TrackingChoice } from "./TrackingChoice"
import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useRef,
  type FormEvent,
} from "react"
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
  trackingKeys,
  trackingAccount,
} from "@/features/remote-eye-tracking/preview"
import { startUpdates, trackingBusy } from "./updates"
import "@workspace/ui/globals.css"
import "./shell.css"

const SceneStudio = lazy(async () => {
  const studio = await import("@/features/scene-rig/scene-studio")
  return { default: studio.SceneStudio }
})

const endpoint = import.meta.env.VITE_API_URL || "http://localhost:4000"
const privacy = phone
  ? "Video stays on your device. Only measurements are sent for gaze prediction."
  : "Live video stays on your device. Gaze prediction uses measurements. Scene calibration also sends board snapshots you capture."
const title =
  import.meta.env.VITE_CHANNEL === "stable" ? "GazeCore" : "GazeCore Preview"
function App() {
  const [sharing] = useState(() => new Sharing())
  const [grant, setGrant] = useState<Grant | null>(null)
  const [permitted, setPermitted] = useState(false)
  const [overlay, setOverlay] = useState(false)
  const updateShare = (next: Grant | null) => {
    setGrant(next)
    if (!phone) void invoke("set_sharing", { enabled: !!next })
  }
  const stopShare = () => {
    sharing.stop()
    updateShare(null)
  }
  const [generation, reset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [changing, setChanging] = useState(false)

  const authGeneration = useRef(0)
  const stopCamera = (resetTracker = true) => {
    authGeneration.current++
    stopShare()
    setOverlay(false)
    if (phone) mobileEvent("stop")
    else {
      void invoke("desktop_bubble", { enabled: false }).catch(() =>
        report("Could not close overlay")
      )
    }
    if (resetTracker) reset((n) => n + 1)
    setBusy(false)

    showSdk(false)
    trackingBusy(false)
    void output({ point: null, timestamp: 0, quality: 0 })
  }
  const login = useRef<AbortController | null>(null)
  const [code, setCode] = useState("")
  const webcam = useRef<ReturnType<typeof preview>>(undefined)
  const session = useRef<string | null>(null)
  const [stage, stageTo] = useState("welcome")
  const [error, fail] = useState("")
  const [pending, setPending] = useState(false)
  const [sdk, showSdk] = useState(false)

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
    const stopUpdates =
      import.meta.env.VITE_NATIVE_TEST !== "1"
        ? startUpdates(report)
        : undefined
    void listen<boolean>("bubble-state", (event) => setOverlay(event.payload))
    void listen("pause-camera", () => {
      if (preview()) stopCamera()
      else if (webcam.current) chooseTracking()
    })
    void listen("manage-sdk", () => {
      if (!preview()?.ticket) {
        report("Open webcam tracking to enable SDK access.")
        return
      }
      showSdk(true)
    })
    void listen("overlay-error", () =>
      report("Overlay unavailable on this desktop")
    )
    return stopUpdates
  }, [])
  async function toggleBubble() {
    const generation = authGeneration.current
    setChanging(true)
    try {
      if (phone) mobileEvent(overlay ? "stop" : "overlay")
      else await invoke("desktop_bubble", { enabled: !overlay })
      if (authGeneration.current === generation) setOverlay(!overlay)
    } catch {
      report("Could not change the floating bubble.")
    } finally {
      setChanging(false)
    }
  }
  function signOut(message = "") {
    const bearer = session.current
    session.current = null
    webcam.current = undefined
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
    stopCamera()
    stageTo("welcome")
    fail(message)
  }
  function configure(
    secret: string,
    account: Awaited<ReturnType<typeof trackingAccount>>
  ) {
    let clock = phone ? undefined : frameClock()
    if (phone === "android") clock = androidClock()
    webcam.current = {
      desktop: true,
      openDashboard: phone
        ? undefined
        : () => {
            void invoke("open_dashboard").catch(() =>
              report("Could not open the dashboard.")
            )
          },
      account,
      phone,
      onStop: () => stopCamera(false),
      captureDisplay: phone
        ? undefined
        : () => {
            void invoke("capture_display").catch(() =>
              report(
                "Display unavailable. Recalibrate on the selected monitor."
              )
            )
          },
      clock,
      endpoint,
      keys: () => trackingKeys(endpoint, secret),
      ticket: (publishTo) => trackingTicket(endpoint, secret, publishTo),
      unauthorized: () => signOut("Your session expired. Sign in again."),
      busy: (active) => {
        trackingBusy(active)
        setBusy(active)
      },
      publish: (sample) => {
        const sink = sharing.sink()
        void output(sample)
          .then((result) => {
            if (result) sink?.(sample, result)
          })
          .catch(() => report("Gaze output unavailable"))
      },
    }
    fail("")
    if (phone) openWebcam()
    else stageTo("choose")
  }
  function openWebcam() {
    configurePreview(webcam.current)
    stageTo("tracker")
  }
  function chooseTracking() {
    configurePreview(undefined)
    stopCamera()
    stageTo("choose")
  }
  function openScene() {
    if (!session.current) return
    trackingBusy(true)
    stageTo("scene")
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
      const account = await trackingAccount(endpoint, secret)
      if (attempt.signal.aborted) return
      session.current = secret
      configure(secret, account)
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
      const account = await trackingAccount(endpoint, secret)
      session.current = stage === "key" ? null : secret
      configure(secret, account)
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
  const bearer = session.current
  if (stage === "scene" && bearer) {
    return (
      <Suspense fallback={<p role="status">Loading scene tracking…</p>}>
        <SceneStudio
          endpoint={endpoint}
          bearer={bearer}
          guideUrl="/calibration/assembly.html"
          onBack={chooseTracking}
          onUnauthorized={() => {
            if (session.current === bearer)
              signOut("Your session expired. Sign in again.")
          }}
        />
      </Suspense>
    )
  }
  if (stage === "choose") {
    return (
      <TrackingChoice
        account={webcam.current?.account?.label ?? title}
        onWebcam={openWebcam}
        onScene={bearer ? openScene : undefined}
        onSignOut={() => signOut()}
      />
    )
  }
  const signInLabel = stage === "key" ? "Connect" : "Sign in"
  const shared = !!grant
  return (
    <>
      {stage === "tracker" ? (
        <RemoteEyeTrackingPage
          key={generation}
          cameraHelp={
            phone ? undefined : (retry) => <CameraHelp retry={retry} />
          }
          permission={
            phone === "android" &&
            !busy && (
              <button
                type="button"
                className="bubble-permission"
                disabled={permitted}
                onClick={() => mobileEvent("permission")}
              >
                {permitted
                  ? "Display permission granted"
                  : "Allow floating bubble (optional)"}
              </button>
            )
          }
          controls={(settings) => (
            <>
              <button
                className="control-trigger"
                data-active={shared || overlay}
                aria-haspopup="dialog"
                aria-label="App controls"
                onClick={() => showSdk(true)}
              >
                <SlidersHorizontal size={17} />
                <span>{shared ? "Sharing" : "Controls"}</span>
              </button>
              {sdk && (
                <Controls close={() => showSdk(false)}>
                  {!phone && <p>GazeCore {import.meta.env.VITE_APP_VERSION}</p>}
                  <div className="account-label">
                    Signed in as <strong>{preview()?.account?.label}</strong>
                  </div>
                  <p>
                    Video stays on this device. GazeCore uses measurements to
                    calculate gaze coordinates.
                  </p>
                  {phone !== "ios" && (
                    <div className="control-row">
                      <div>
                        <strong>Floating bubble</strong>
                        <p>
                          {phone
                            ? "Keep tracking over other apps after calibration."
                            : "After calibration, close the window to keep the bubble on your desktop."}
                        </p>
                      </div>
                      <button
                        role="switch"
                        aria-label="Floating bubble"
                        aria-checked={overlay}
                        disabled={changing || (phone === "android" && !busy)}
                        onClick={toggleBubble}
                      >
                        {overlay ? "On" : "Off"}
                      </button>
                    </div>
                  )}
                  {settings}
                  <SdkControls
                    grant={grant}
                    stop={stopShare}
                    start={(selection) => {
                      updateShare({ ...selection, connecting: true })
                      void sharing
                        .start(selection, (value, issue) => {
                          updateShare(value)
                          report(issue ?? "")
                        })
                        .catch(() => {
                          updateShare(null)
                          report(
                            "Could not share. Refresh your API keys and try again."
                          )
                        })
                    }}
                  />
                  {!phone && (
                    <button onClick={chooseTracking}>Switch tracking</button>
                  )}
                  <footer>
                    {busy && (
                      <button onClick={() => stopCamera()}>
                        <VideoOff size={16} /> Stop camera
                      </button>
                    )}
                    <button onClick={() => signOut()}>
                      <LogOut size={16} /> Sign out
                    </button>
                  </footer>
                  {update && <p role="status">{update}</p>}
                </Controls>
              )}
            </>
          )}
        />
      ) : (
        <main className="onboard">
          <section key={stage}>
            <header>
              <strong>
                <Eye size={20} />
                {title}
              </strong>
              <small>Account</small>
            </header>
            <div className="auth-view">
              <StudioLandscape vignette />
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
              ) : (
                <>
                  <h1>
                    {stage === "key"
                      ? "Connect with an API key"
                      : "Sign in to GazeCore"}
                  </h1>
                  <p>
                    {stage === "key"
                      ? "Use a key from your GazeCore dashboard."
                      : privacy}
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
                          placeholder="Email address"
                          inputMode="email"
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
                      {pending ? "Connecting…" : signInLabel}
                    </button>
                  </form>
                  <button
                    disabled={pending}
                    className="secondary"
                    onClick={() => {
                      fail("")
                      stageTo(stage === "key" ? "welcome" : "key")
                    }}
                  >
                    {stage === "key" ? "Use email" : "Use an API key"}
                  </button>
                </>
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          </section>
        </main>
      )}
      {update && !sdk && (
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
