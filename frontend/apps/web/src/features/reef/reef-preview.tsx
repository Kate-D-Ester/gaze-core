import { useEffect, useRef, useState } from "react"
import { X, Scan, Pause, Play } from "lucide-react"
import type { LiveExperienceProps } from "../../screens/remote-eye-tracking-page.types"
import { CameraControl } from "../camera-mode"
import { BulbInput } from "../bulb/input"
import { zero } from "../bulb/motion"
import type { DiveInput, DiveStatus } from "./reef.types"
import styles from "./reef.module.css"

export const reefExperience = { label: "Reef Catch", View: ReefPreview }
const initial = { seconds: 60, score: 0, lost: false }

function ReefPreview({ sample, point, maxAge, onClose }: LiveExperienceProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const glass = useRef<HTMLCanvasElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const reward = useRef<HTMLSpanElement>(null)
  const tracker = useRef(new BulbInput())
  const input = useRef<DiveInput>({
    mode: "both",
    angles: zero(),
    head: zero(),
    gaze: null,
    timestamp: 0,
    playing: false,
    round: 0,
  })
  const [mode, setMode] = useState<DiveInput["mode"]>("both")
  const [status, setStatus] = useState<DiveStatus>(initial)
  const [phase, setPhase] = useState<
    | "practice"
    | "loading"
    | "ready"
    | "playing"
    | "paused"
    | "finished"
    | "error"
  >("loading")

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    let disposed = false
    let cleanup: (() => void) | undefined
    import("./scene")
      .then(async ({ dive, loadReef }) => {
        const images = await loadReef()
        if (disposed) {
          return
        }
        cleanup = dive(
          images,
          canvas.current!,
          glass.current!,
          ring.current!,
          reward.current!,
          input.current,
          (next) => {
            setStatus(next)
            if (!next.seconds) {
              setPhase("finished")
            }
          }
        )
        setPhase("ready")
      })
      .catch(() => {
        if (!disposed) {
          setPhase("error")
        }
      })
    function hide() {
      if (document.hidden && input.current.playing) {
        input.current.playing = false
        setPhase("paused")
      }
    }
    document.addEventListener("visibilitychange", hide)
    return () => {
      disposed = true
      cleanup?.()
      document.removeEventListener("visibilitychange", hide)
      modal.close()
    }
  }, [])
  useEffect(() => {
    function refresh() {
      tracker.current.update(sample, point, performance.now(), maxAge)
      input.current.angles = tracker.current.angles
      input.current.head = tracker.current.head
      input.current.gaze = tracker.current.gaze
      input.current.timestamp = sample?.timestamp ?? 0
    }
    refresh()
    const timer = setInterval(refresh, 60)
    return () => clearInterval(timer)
  }, [sample, point, maxAge])
  function play() {
    if (phase !== "paused") {
      input.current.round++
      setStatus(initial)
    }
    input.current.playing = true
    setPhase("playing")
  }
  const playing = phase === "playing"
  const finished = phase === "finished"
  const title = phase === "paused" ? "Dive paused" : "Reef Catch"
  const action = phase === "paused" ? "Resume dive" : "Start dive"
  function changeMode(next: DiveInput["mode"]) {
    input.current.mode = next
    setMode(next)
  }
  const cameraControl = <CameraControl mode={mode} onChange={changeMode} />
  const practice = phase === "practice"
  const instructions = {
    head: "Turn your head toward a side window, then lean to see past its frame.",
    eyes: "Keep your head still. Look toward either edge, then back to the center.",
    both: "Turn and look together. Start a dive when you’re ready to catch fish.",
  }
  return (
    <dialog
      className={styles.dive}
      aria-label="Reef Catch"
      ref={dialog}
      onCancel={onClose}
    >
      <canvas
        ref={canvas}
        aria-label="Moving reef fish seen through a submarine window"
      />
      <canvas ref={glass} className={styles.glass} aria-hidden="true" />
      <div ref={ring} hidden className={styles.ring} />
      <span ref={reward} hidden className={styles.reward}>
        +1
      </span>
      <header>
        {playing || practice ? cameraControl : <strong>Reef Catch</strong>}
        <button onClick={onClose}>
          <X size={16} /> Back to results
        </button>
      </header>
      {practice && (
        <footer className={styles.guide}>
          <span role="status">
            {status.lost ? "Bring both eyes into view" : instructions[mode]}
          </span>
          <button
            onClick={() => {
              tracker.current = new BulbInput()
            }}
          >
            Center view
          </button>
          {mode !== "both" && (
            <button
              onClick={() => changeMode(mode === "head" ? "eyes" : "both")}
            >
              {mode === "head" ? "Try eyes" : "Try both"}
            </button>
          )}
          <button onClick={play}>Start dive</button>
        </footer>
      )}
      {playing && (
        <>
          <div className={styles.readout}>
            <span>
              Fish <b>{status.score}</b>
            </span>
            <span>
              Time <b>{status.seconds}s</b>
            </span>
          </div>
          <footer>
            <button
              onClick={() => {
                tracker.current = new BulbInput()
              }}
            >
              <Scan size={16} />
              Center view
            </button>
            <span role="status">
              {status.lost
                ? "Tracking paused · Bring both eyes into view"
                : "Follow a fish until its ring fills"}
            </span>
            <button
              onClick={() => {
                input.current.playing = false
                setPhase("paused")
              }}
            >
              <Pause size={16} />
              Pause
            </button>
          </footer>
        </>
      )}
      {!playing && !practice && (
        <section>
          <small>SUBMERSIBLE 07 &nbsp; / &nbsp; CORAL SHELF</small>
          {phase === "loading" && <p>Preparing the dive…</p>}
          {phase === "error" && (
            <p>
              Couldn’t load the reef. Check your connection and WebGL 2 support.
              Your tracker is still running.
            </p>
          )}
          {phase !== "loading" && phase !== "error" && (
            <>
              <h2>{finished ? `${status.score} fish caught` : title}</h2>
              <p>
                {finished
                  ? "Dive again to beat your score."
                  : "Follow fish with your eyes to catch them in 60 seconds. Camera movement only changes your view."}
              </p>
              {cameraControl}
              <button autoFocus onClick={play}>
                <Play size={16} />
                {finished ? "Dive again" : action}
              </button>
              {phase === "ready" && (
                <button
                  className={styles.practice}
                  onClick={() => {
                    changeMode("head")
                    setPhase("practice")
                  }}
                >
                  Try camera controls
                </button>
              )}
            </>
          )}
        </section>
      )}
    </dialog>
  )
}
