import {
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react"
import { EyeButtonStyles } from "../tracking-ui/control-styles"
import { ROLE_LABELS } from "./rig-profile"
import {
  detectRigBoard,
  missingSceneRegions,
  similarLensView,
  type RigRole,
} from "./rig-vision"
import { rigGridSpacingPx, viewMovement } from "./rig-setup-measurements"
import type { RigCapture, RigSetupCaptureProps } from "./rig-setup.types"

// An advisory for setup on low-resolution feeds. Fit validation uses the
// detected corners and the existing reprojection and consistency checks.
const PREVIEW_SMALL_SQUARE_PX = 24

function missingRegions(
  samples: Partial<RigCapture>[],
  roles: readonly RigRole[]
) {
  return roles.length === 1 && roles[0] === "scene"
    ? missingSceneRegions(
        samples.flatMap((sample) => (sample.scene ? [sample.scene] : []))
      )
    : []
}

export function RigSetupCapture({
  roles,
  boards,
  getImages,
  minimum = 0,
  onFit,
  disabled,
}: RigSetupCaptureProps) {
  const canvases = useRef<Partial<Record<RigRole, HTMLCanvasElement | null>>>(
    {}
  )
  const [samples, setSamples] = useState<Partial<RigCapture>[]>([])
  const [running, setRunning] = useState(false)
  const [fitting, setFitting] = useState(false)
  const [message, setMessage] = useState("")
  const [diagnostics, setDiagnostics] = useState<
    Partial<Record<RigRole, string>>
  >({})
  const [fitError, setFitError] = useState("")
  const [goal, setGoal] = useState(minimum)
  const previewOnly = !onFit
  const fitController = useRef<AbortController | null>(null)
  useLayoutEffect(
    () => () => {
      fitController.current?.abort()
    },
    [boards, roles, disabled]
  )
  const getFrames = useEffectEvent((requested: readonly RigRole[]) =>
    getImages(requested)
  )
  useEffect(() => {
    if (disabled) {
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    let previous: Partial<RigCapture> | null = null
    let accepted = samples
    async function tick() {
      try {
        const images = getFrames(roles)
        const frames = roles.flatMap((role) => {
          const img = images?.[role]
          return img ? [{ role, img }] : []
        })
        if (frames.length !== roles.length) {
          setDiagnostics({})
          for (const role of roles) {
            const canvas = canvases.current[role]
            if (canvas) {
              canvas
                .getContext("2d")
                ?.clearRect(0, 0, canvas.width, canvas.height)
            }
          }
          const missing = roles
            .filter((r) => !images?.[r])
            .map((r) => ROLE_LABELS[r])
            .join(", ")
          const guidance =
            roles.length > 1
              ? "Hold the fixture still and keep all three streams live and close in time."
              : "Keep this camera connected."
          throw new Error(
            `Waiting for fresh frames from ${missing}. ${guidance}`
          )
        }
        const current: Partial<RigCapture> = {}
        for (const { role, img } of frames) {
          const canvas = canvases.current[role]
          if (canvas) {
            if (canvas.width !== img.width || canvas.height !== img.height) {
              canvas.width = img.width
              canvas.height = img.height
            }
            canvas.getContext("2d")?.putImageData(img, 0, 0)
          }
        }
        const reports: Partial<Record<RigRole, string>> = {}
        const missing: string[] = []
        for (const { role: r, img } of frames) {
          try {
            current[r] = await detectRigBoard(img, boards[r])
          } catch (e) {
            if (stopped) {
              return
            }
            const reason =
              e instanceof Error ? e.message : "Adjust the board and try again."
            reports[r] = reason
            missing.push(ROLE_LABELS[r])
            continue
          }
          if (stopped) {
            return
          }
          const view = current[r]!
          const spacing = rigGridSpacingPx(view, boards[r])
          const detail =
            spacing === null
              ? ""
              : ` · about ${Math.round(spacing)} px per square`
          let warning = ""
          if (spacing !== null && spacing < PREVIEW_SMALL_SQUARE_PX) {
            warning =
              " Aim for 24 px per square. Move closer while sharp or raise resolution before fitting."
          } else if (view.ids.length < 12) {
            warning =
              " Few corners. Reduce glare or turn the print toward the lens."
          }
          reports[r] =
            `Board detected · ${view.ids.length} corners${detail} at ${view.width} × ${view.height}.${warning}`
          const ctx = canvases.current[r]?.getContext("2d")
          if (ctx) {
            ctx.fillStyle = "#27bd8c"
            for (const [x, y] of current[r]!.points) {
              ctx.fillRect(x - 2, y - 2, 4, 4)
            }
          }
        }
        setDiagnostics(reports)
        if (missing.length) {
          previous = null
          setMessage(
            "Waiting for a clear matching card · " + missing.join(", ")
          )
        } else if (running) {
          const still =
            previous &&
            roles.every((r) => viewMovement(previous![r]!, current[r]!) < 0.009)
          // Small prints can tilt substantially without moving across the image.
          // Match the lens solver's duplicate test. A whole rig needs more motion.
          const repeat = accepted.some((a) =>
            roles.every((r) => {
              if (roles.length === 1) {
                return similarLensView(a[r]!, current[r]!)
              }
              return viewMovement(a[r]!, current[r]!) < 0.035
            })
          )
          previous = current
          if (!still) {
            setMessage("Board found. Hold this pose still for a moment.")
          } else if (repeat) {
            setMessage(
              "Pose already captured. Move or tilt the board, then hold still."
            )
          } else {
            accepted = [...accepted, current]
            setSamples(accepted)
            setMessage("Pose captured. Move or tilt to the next position.")
            if (
              accepted.length >= goal &&
              !missingRegions(accepted, roles).length
            ) {
              setRunning(false)
              setMessage(
                "Enough views collected. Check the fit, or capture additional poses."
              )
              return
            }
          }
        } else if (previewOnly) {
          setMessage(
            roles.length > 1
              ? "All three cards detected together. Try moving the whole stand slightly."
              : ""
          )
        } else {
          const found = frames.map(
            ({ role }) =>
              `${ROLE_LABELS[role]}: ${current[role]!.ids.length} corners`
          )
          const next =
            samples.length >= minimum && !missingRegions(samples, roles).length
              ? "Check the fit or capture more poses."
              : "Start capture when ready."
          setMessage(`Board detected · ${found.join(" · ")}. ${next}`)
        }
      } catch (e) {
        previous = null
        if (!stopped) {
          setMessage(
            e instanceof Error
              ? e.message
              : "Camera unavailable. Reposition the board and retry."
          )
        }
      }
      if (!stopped) {
        timer = setTimeout(() => void tick(), 550)
      }
    }
    void tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
    // Samples are maintained by this capture run until it is paused or completes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles, boards, running, goal, disabled, previewOnly])
  async function fit() {
    if (!onFit || fitController.current || disabled) {
      return
    }
    const controller = new AbortController()
    fitController.current = controller
    setFitError("")
    setFitting(true)
    try {
      await onFit(samples, controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) {
        setFitError(
          e instanceof Error
            ? e.message
            : "Fit failed. Add new views or collect the poses again."
        )
      }
    } finally {
      fitController.current = null
      setFitting(false)
    }
  }
  const startLabel = samples.length
    ? "Capture more poses"
    : "Start automatic capture"
  const missing = previewOnly ? [] : missingRegions(samples, roles)
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {roles.map((r) => (
          <figure key={r} className="min-w-28 flex-1">
            <canvas
              aria-label={ROLE_LABELS[r] + " camera preview"}
              ref={(el) => {
                canvases.current[r] = el
              }}
              width="160"
              height="120"
              className="max-h-52 w-full rounded bg-black object-contain"
            />
            <figcaption className="text-xs">
              {ROLE_LABELS[r]} camera
              {diagnostics[r] && <p role="status">{diagnostics[r]}</p>}
            </figcaption>
          </figure>
        ))}
      </div>
      <div>
        {!previewOnly && (
          <strong>
            {samples.length} / {minimum} poses
          </strong>
        )}
        {missing.length > 0 && (
          <p className="text-xs">Still needed: {missing.join(", ")}.</p>
        )}
        <p role="status" className="text-xs">
          {message}
        </p>
      </div>
      {!previewOnly && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={EyeButtonStyles}
            disabled={disabled || fitting}
            onClick={() => {
              if (!running) {
                setGoal(Math.max(minimum, samples.length + 3))
                setFitError("")
              }
              setRunning(!running)
            }}
          >
            {running ? "Pause capture" : startLabel}
          </button>
          <button
            type="button"
            className={EyeButtonStyles}
            disabled={
              disabled ||
              running ||
              fitting ||
              samples.length < minimum ||
              missing.length > 0
            }
            onClick={() => void fit()}
          >
            {fitting ? "Checking…" : "Check fit and continue"}
          </button>
          {samples.length > 0 && (
            <button
              type="button"
              className={EyeButtonStyles}
              disabled={running || fitting || disabled}
              onClick={() => {
                setSamples([])
                setFitError("")
                setMessage("Ready to collect a new set.")
              }}
            >
              Retake this set
            </button>
          )}
        </div>
      )}
      {fitError && <p role="alert">{fitError}</p>}
    </div>
  )
}
