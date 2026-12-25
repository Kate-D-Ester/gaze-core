import { useEffect, useRef, useState } from "react"
import { X, RotateCcw, RotateCw } from "lucide-react"
import type { LiveExperienceProps } from "../../screens/remote-eye-tracking-page.types"
import { controls, parts } from "./controls"
import { CameraControl } from "../camera-mode"
import type { CameraMode } from "../camera-mode.types"
import { zero } from "./motion"
import { BulbInput } from "./input"
import styles from "./bulb.module.css"

export const bulbExperience = { label: "3D Bulb", View: BulbPreview }

function BulbPreview({ sample, point, maxAge, onClose }: LiveExperienceProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef(controls())
  const [input, setInput] = useState(() => new BulbInput())
  const [state, setState] = useState("Loading 3D Bulb…")
  const [hint, setHint] = useState("")
  const [mode, setMode] = useState<CameraMode>("both")
  const [spread, setSpread] = useState(true)
  const [reduced, setReduced] = useState(false)

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    let disposed = false
    let scene: ReturnType<typeof import("./scene").workshop> | undefined
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const change = () => {
      view.current.reduced = media.matches
      setReduced(media.matches)
    }
    change()
    media.addEventListener("change", change)
    import("./scene")
      .then(({ workshop }) => {
        if (disposed) {
          return
        }
        scene = workshop(canvas.current!, view.current)
        setState("")
      })
      .catch(() => {
        if (!disposed) {
          setState("3D Bulb needs WebGL 2. Your tracker is still running.")
        }
      })
    return () => {
      disposed = true
      scene?.dispose()
      modal.close()
      media.removeEventListener("change", change)
    }
  }, [])

  useEffect(() => {
    function refresh() {
      input.update(sample, point, performance.now(), maxAge)
      const eyes = mode !== "head"
      view.current.head = mode === "eyes" ? zero() : input.head
      view.current.gaze = eyes ? input.gaze : null
      view.current.eyeMode = eyes
      setHint(instruction(view.current, mode))
    }
    refresh()
    // Expire a stalled reading even when the tracker stops publishing frames.
    const timer = setInterval(refresh, 60)
    return () => clearInterval(timer)
  }, [sample, point, input, maxAge, mode])
  return (
    <dialog
      className={styles.bulb}
      ref={dialog}
      aria-label="3D Bulb"
      onCancel={onClose}
    >
      <canvas
        ref={canvas}
        aria-label="Optical assembly controlled by your live gaze and head position"
      />
      <header>
        <strong>GazeCore · 3D Bulb</strong>
        <button onClick={onClose}>
          <X size={16} /> Back to results
        </button>
      </header>
      {state ? (
        <p role="status">{state}</p>
      ) : (
        <footer>
          <p role="status">{hint}</p>
          <div>
            <CameraControl mode={mode} onChange={setMode} />
            <button onClick={() => setInput(new BulbInput())}>
              Center view
            </button>
            <button
              aria-label="Rotate left"
              onClick={() => (view.current.turn -= 0.32)}
            >
              <RotateCcw size={16} />
            </button>
            <button onClick={() => setSpread((view.current.explode = !spread))}>
              {spread ? "Reassemble" : "Explode"}
            </button>
            <button
              aria-label="Rotate right"
              onClick={() => (view.current.turn += 0.32)}
            >
              <RotateCw size={16} />
            </button>
            <label>
              Motion
              <input
                type="range"
                min=".25"
                max="1.8"
                step=".05"
                defaultValue="1"
                onChange={(e) =>
                  (view.current.sensitivity = Number(e.target.value))
                }
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={reduced}
                onChange={(e) =>
                  setReduced((view.current.reduced = e.target.checked))
                }
              />
              Reduced motion
            </label>
          </div>
        </footer>
      )}
    </dialog>
  )
}
function instruction(view: ReturnType<typeof controls>, mode: CameraMode) {
  if (!view.eyeMode) {
    return "Head only · Lean sideways to see behind the rings."
  }
  if (!view.gaze) {
    return "Waiting for live gaze. Keep both eyes in view."
  }
  if (mode === "eyes") {
    return "Look toward an edge to turn. Hold your gaze on a part to highlight it."
  }
  if (view.inspecting >= 0) {
    return (
      parts[view.inspecting] +
      " · Move sideways to inspect. Lean back to release."
    )
  }
  if (view.reduced || !view.explode) {
    return "Look at a surface to highlight it. Lean to change perspective."
  }
  if (view.focus >= 0) {
    return parts[view.focus] + " · Lean in for a close-up."
  }
  return "Look at a part to choose it, then lean in. Look toward an edge to turn."
}
