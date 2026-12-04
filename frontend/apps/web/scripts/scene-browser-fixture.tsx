import { EyeAppStyles } from "../src/features/tracking-ui/layout-styles"
import type {
  FixtureSceneClock,
  FixtureSceneIdentity,
  FixtureWorkerRequest,
} from "./scene-browser-fixture.types"
// Browser-only smoke fixture; synthetic sensors never touch the production route.
import { useCallback, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { DEFAULT_CAMERA_TRANSFORM } from "../src/features/eye-tracking/camera-transform"
import { CameraTransformControls } from "../src/features/eye-tracking/components/camera-transform-controls"
import type { TrackingFrame } from "../src/features/eye-tracking/eye-tracking.types"
import type { TrackerController } from "../src/features/eye-tracking/use-tracker.types"
import {
  CALIBRATION_TARGETS,
  VALIDATION_TARGETS,
} from "../src/features/scene-eye-tracking/calibration"
import { markerSvg } from "../src/features/scene-eye-tracking/marker-detector"
import { SceneWorkspace } from "../src/features/scene-eye-tracking/scene-workspace"
import { replayHandClip } from "./hand-replay"
declare const SCENE_MARKER_WORKER_URL: string
const points = [...CALIBRATION_TARGETS, ...VALIDATION_TARGETS]
let target = points[0]
let lost = false
let missingHand = false
let missingGaze = false
let intermittentLoss = false
let recoveryBursts = false
let cornerNoise = false
let perspectiveMapping = false
let badTopLeft = false
let handSpikes = false
let validationBias = false
let badValidationPoint = false
let printedMarker = false
let difficultMarker = false
let previewCopy = false
let sequence = 0
const raw = document.createElement("canvas")
raw.width = 960
raw.height = 540
const context = raw.getContext("2d")!
const eyeCanvas = document.createElement("canvas")
eyeCanvas.width = 640
eyeCanvas.height = 480
const eyeContext = eyeCanvas.getContext("2d")!
const markerImage = new Image()
markerImage.src = "data:image/svg+xml," + encodeURIComponent(markerSvg())
function drawMarkedScreen() {
  const screen = document.querySelector<HTMLDialogElement>(
    'dialog[open][aria-label="Marked screen gaze"]'
  )
  if (!screen?.clientWidth || !screen.clientHeight) {
    return
  }
  const scale =
    0.92 *
    Math.min(raw.width / screen.clientWidth, raw.height / screen.clientHeight)
  const left = (raw.width - screen.clientWidth * scale) / 2
  const top = (raw.height - screen.clientHeight * scale) / 2
  context.save()
  for (const [index, marker] of [...screen.querySelectorAll("img")].entries()) {
    if (marker.complete && marker.naturalWidth) {
      const displayFilter = marker.style.filter || "brightness(1)"
      let cameraFilter = ""
      if (difficultMarker) {
        cameraFilter =
          index === 0
            ? "blur(0.8px) brightness(1.5)"
            : "blur(1.5px) contrast(0.45) brightness(0.7)"
      }
      context.filter = `${displayFilter} ${cameraFilter}`.trim()
      context.drawImage(
        marker,
        left + marker.offsetLeft * scale,
        top + marker.offsetTop * scale,
        marker.offsetWidth * scale,
        marker.offsetHeight * scale
      )
    }
  }
  context.restore()
}
function draw() {
  context.fillStyle = "#182523"
  context.fillRect(0, 0, raw.width, raw.height)
  context.fillStyle = "#c9e8db"
  context.font = "24px sans-serif"
  context.fillText("SYNTHETIC SCENE · no physical cameras", 30, 36)
  context.fillStyle = "#ffa867"
  context.beginPath()
  context.arc(target[0] * 960, target[1] * 540, 12, 0, Math.PI * 2)
  context.fill()
  if (previewCopy) {
    const preview = document.querySelector<HTMLCanvasElement>(
      'canvas[aria-label="Scene camera preview with calibration marker and mapped gaze"]'
    )
    if (preview?.width && preview.height) {
      context.drawImage(preview, 600, 325, 350, 197)
    }
  }
  if (printedMarker && markerImage.complete) {
    context.save()
    if (difficultMarker) {
      context.filter = "blur(1.5px) contrast(0.45) brightness(0.7)"
    }
    context.drawImage(
      markerImage,
      target[0] * 960 - 55,
      target[1] * 540 - 55,
      110,
      110
    )
    context.restore()
  }
  drawMarkedScreen()
  requestAnimationFrame(draw)
}
draw()
Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
  configurable: true,
  value: async () => {
    const stream = raw.captureStream(30)
    const track = stream.getVideoTracks()[0]
    Object.defineProperties(track, {
      getCapabilities: {
        value: () => ({
          width: { min: 640, max: 960 },
          height: { min: 480, max: 540 },
          resizeMode: ["none"],
        }),
      },
      getSettings: {
        value: () => ({
          width: raw.width,
          height: raw.height,
          deviceId: "fixture-scene",
        }),
      },
      applyConstraints: {
        value: async (constraints: MediaTrackConstraints) => {
          const width = (constraints.width as ConstrainULongRange | undefined)
            ?.exact
          const height = (constraints.height as ConstrainULongRange | undefined)
            ?.exact
          if (width === 640 && height === 480) {
            raw.width = width
            raw.height = height
          } else if (width === 960 && height === 540) {
            raw.width = width
            raw.height = height
          } else {
            throw new Error("Fixture supports 640 × 480 and 960 × 540.")
          }
        },
      },
    })
    return stream
  },
})
Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
  configurable: true,
  value: async () => [],
})
const NativeWorker = window.Worker
let markerEvidence = "Not started"
class FixtureWorker {
  constructor(url?: string | URL) {
    if (String(url).includes("marker.worker")) {
      const worker = new NativeWorker(SCENE_MARKER_WORKER_URL, {
        type: "module",
      })
      worker.addEventListener("message", ({ data }) => {
        if (data.type === "result") {
          markerEvidence = data.marker.position
            ? data.marker.position
                .map((value: number) => value.toFixed(3))
                .join(", ")
            : data.marker.reason
        } else if (data.type === "surface") {
          markerEvidence = `${data.surface.markers.length} of 4 screen markers`
        }
      })
      return worker as unknown as FixtureWorker
    }
  }
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror = null
  onmessageerror = null
  closed = false
  postMessage(message: FixtureWorkerRequest) {
    if (this.closed) {
      return
    }
    if (message.type === "init") {
      queueMicrotask(() =>
        this.onmessage?.({
          data: { type: "ready", generation: message.generation },
        } as MessageEvent)
      )
    }
    if (message.type === "frame") {
      const joints = Array.from({ length: 21 }, (_, i) => ({
        x: target[0] + (i === 8 ? 0 : (i % 4) * 0.01),
        y: target[1] + (i === 8 ? 0 : 0.05 + Math.floor(i / 4) * 0.008),
        z: 0,
      }))
      if (handSpikes && (message.scene as FixtureSceneIdentity).id % 8 === 0) {
        joints[8].x += 0.25
      }
      message.bitmap?.close()
      queueMicrotask(() => {
        if (!this.closed) {
          this.onmessage?.({
            data: {
              type: "result",
              generation: message.generation,
              scene: message.scene,
              landmarks:
                missingHand ||
                (recoveryBursts &&
                  (message.scene as FixtureSceneClock).timestamp % 2600 <
                    700) ||
                (intermittentLoss &&
                  (message.scene as FixtureSceneIdentity).id % 4 === 0)
                  ? []
                  : [joints],
              worldLandmarks: [joints],
              handedness: ["Right"],
            },
          } as MessageEvent)
        }
      })
    }
  }
  terminate() {
    this.closed = true
  }
}
window.Worker = FixtureWorker as unknown as typeof Worker
const audioStats = {
  state: "not started",
  capturing: false,
  locked: 0,
  saved: 0,
  lost: 0,
}
const NativeAudioContext = window.AudioContext
class FixtureAudioContext extends NativeAudioContext {
  constructor() {
    super()
    this.onstatechange = () => {
      audioStats.state = this.state
    }
  }
  createOscillator() {
    const oscillator = super.createOscillator()
    const start = oscillator.start.bind(oscillator)
    const stop = oscillator.stop.bind(oscillator)
    oscillator.start = (when) => {
      const frequency = oscillator.frequency.value
      if (frequency === 660) {
        audioStats.capturing = true
      }
      if (frequency === 520) {
        audioStats.locked++
      }
      if (frequency === 880) {
        audioStats.saved++
      }
      if (frequency === 140) {
        audioStats.lost++
      }
      start(when)
    }
    oscillator.stop = (when) => {
      if (oscillator.frequency.value === 660) {
        audioStats.capturing = false
      }
      stop(when)
    }
    return oscillator
  }
}
window.AudioContext = FixtureAudioContext
export function Fixture() {
  const [step, setStep] = useState(0)
  const [eyeTransform, setEyeTransform] = useState(DEFAULT_CAMERA_TRANSFORM)
  const [reference, setReference] = useState(0)
  const [frame, setFrame] = useState<TrackingFrame | null>(null)
  const [runtime, setRuntime] = useState("Not tested")
  const [sceneVideo, setSceneVideo] = useState<string | null>(null)
  const [eyeVideo, setEyeVideo] = useState<string | null>(null)
  const [artifact, setArtifact] = useState("")
  const latest = useRef<TrackingFrame | null>(null)
  const status = useCallback(() => {}, [])
  useEffect(() => {
    const timer = setInterval(() => {
      const scale = cornerNoise ? 3.4 : 1
      const perspective = perspectiveMapping ? 1 + 1.5 * (target[0] - 0.5) : 1
      const x =
        ((target[0] - 0.5) * scale) / perspective +
        (badTopLeft && target === points[1] ? 0.2 : 0) +
        (validationBias ? 0.06 : 0) +
        (badValidationPoint && target === points[11] ? 0.14 : 0)
      const y =
        ((target[1] - 0.5) * scale) / perspective - (validationBias ? 0.04 : 0)
      // A front-facing eye is opposite the outward scene horizontally.
      // The fixture represents a normal view after correcting the raw mount;
      // correction metadata must not transform these adjusted slopes again.
      const eyeX = -x
      // A front-facing eye is opposite the outward scene horizontally.
      // The fixture represents a normal view after correcting the raw mount;
      // correction metadata must not transform these adjusted slopes again.
      const eyeY = y
      let yaw = 0
      if (cornerNoise) {
        yaw = sequence % 2 ? 0.007 : -0.007
      }
      const center: [number, number] = [
        320 - (target[0] - 0.5) * 180,
        240 + (target[1] - 0.5) * 120,
      ]
      eyeContext.fillStyle = "#1f2524"
      eyeContext.fillRect(0, 0, 640, 480)
      eyeContext.fillStyle = "#9ba8a3"
      eyeContext.beginPath()
      eyeContext.ellipse(320, 240, 190, 90, 0, 0, Math.PI * 2)
      eyeContext.fill()
      eyeContext.fillStyle = "#101614"
      eyeContext.beginPath()
      eyeContext.ellipse(...center, 30, 24, 0, 0, Math.PI * 2)
      eyeContext.fill()
      eyeContext.fillStyle = "#c9e8db"
      eyeContext.font = "20px sans-serif"
      eyeContext.fillText("SYNTHETIC EYE", 24, 36)
      const value: TrackingFrame = {
        id: ++sequence,
        timestamp: performance.now(),
        width: 640,
        height: 480,
        roi: { x: 0, y: 0, width: 640, height: 480 },
        processingMs: 5,
        model: {
          center: [320, 240],
          radius: 100,
          residual: 1,
          samples: 90,
          coverage: 0.8,
          ready: true,
        },
        detection: {
          ellipse: lost
            ? null
            : {
                center,
                major: 30,
                minor: 24,
                angle: 0,
                confidence: syntheticPupilConfidence(cornerNoise, sequence),
              },
          tracking: lost ? "lost" : "tracking",
          seed: null,
          contour: [],
          refined: [],
          previews: [],
          selected: 0,
          reason: lost ? "Synthetic pupil loss" : "",
        },
        gaze:
          lost || missingGaze
            ? null
            : {
                origin: [0, 0, 0],
                pupil: [0, 0, -1],
                direction: [
                  eyeX * Math.cos(yaw) - Math.sin(yaw),
                  eyeY,
                  -eyeX * Math.sin(yaw) - Math.cos(yaw),
                ],
              },
      }
      latest.current = value
      setFrame(value)
    }, 30)
    return () => clearInterval(timer)
  }, [eyeTransform])
  async function testRuntime() {
    setRuntime("Loading real MediaPipe worker…")
    const worker = new NativeWorker("/vision-runtime/scene-hand.worker.js")
    const timeout = setTimeout(() => {
      setRuntime("FAIL: worker timeout")
      worker.terminate()
    }, 30000)
    worker.onerror = (event) => {
      clearTimeout(timeout)
      setRuntime(`FAIL: ${event.message}`)
      worker.terminate()
    }
    worker.onmessage = async ({ data }) => {
      if (data.type === "ready") {
        const bitmap = await createImageBitmap(raw)
        worker.postMessage(
          {
            type: "frame",
            generation: 1,
            scene: {
              id: 1,
              generation: 1,
              width: 960,
              height: 540,
              timestamp: performance.now(),
            },
            bitmap,
          },
          [bitmap]
        )
      } else {
        clearTimeout(timeout)
        setRuntime(
          data.type === "result"
            ? `PASS: real worker/model/WASM inference; ${data.landmarks.length} hands on synthetic image`
            : `FAIL: ${data.error}`
        )
        worker.terminate()
      }
    }
    worker.postMessage({ type: "init", generation: 1 })
  }
  const tracker = {
    transform: eyeTransform,
    frame,
    latest,
    dimensions: { width: 640, height: 480 },
    source: { kind: "camera", name: "Synthetic eye", deviceId: "fixture-eye" },
    settings: {
      format: "spatial",
      locked: true,
      roi: { x: 0, y: 0, width: 640, height: 480 },
      threshold: 60,
      fov: 60,
      radiusMm: 12,
      corners: null,
    },
    sourceCanvas: { current: eyeCanvas },
  } as TrackerController
  return (
    <main className={`eye-app ${EyeAppStyles}`}>
      <h1 style={{ fontSize: 16, margin: "12px 4% 0" }}>
        Synthetic scene-camera browser fixture
      </h1>
      <p style={{ fontSize: 12, margin: "4px 4%" }}>
        No physical cameras. Synthetic accuracy only.
      </p>
      <details>
        <summary>Fixture tools</summary>
        <CameraTransformControls
          label="Synthetic eye"
          value={eyeTransform}
          onChange={setEyeTransform}
        />
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            padding: "12px 0",
          }}
        >
          <button
            onClick={() => {
              printedMarker = !printedMarker
            }}
          >
            Toggle printed marker
          </button>
          <button
            onClick={() => {
              difficultMarker = !difficultMarker
            }}
          >
            Toggle marker blur and low contrast
          </button>
          <button
            onClick={() => {
              previewCopy = !previewCopy
            }}
          >
            Toggle recursive camera preview
          </button>
          <button onClick={() => void testRuntime()}>
            Test real MediaPipe worker
          </button>
          <button
            onClick={() =>
              void replayHandClip(NativeWorker, setRuntime).catch((error) =>
                setRuntime(`Replay failed: ${error.message}`)
              )
            }
          >
            Replay local hand clip
          </button>
          <button
            onClick={() => {
              const next = (reference + 1) % points.length
              target = points[next]
              setReference(next)
            }}
          >
            Next reference ({reference + 1}/14)
          </button>
          <button
            onClick={() => {
              lost = !lost
            }}
          >
            Toggle pupil loss
          </button>
          <button
            onClick={() => {
              missingHand = !missingHand
            }}
          >
            Toggle hand loss
          </button>
          <button
            onClick={() => {
              missingGaze = !missingGaze
            }}
          >
            Toggle gaze vector loss
          </button>
          <button
            onClick={() => {
              intermittentLoss = !intermittentLoss
            }}
          >
            Toggle intermittent hand loss
          </button>
          <button
            onClick={() => {
              recoveryBursts = !recoveryBursts
            }}
          >
            Toggle hand recovery bursts
          </button>
          <button
            onClick={() => {
              cornerNoise = !cornerNoise
            }}
          >
            Toggle corner eye noise
          </button>
          <button
            onClick={() => {
              perspectiveMapping = !perspectiveMapping
            }}
          >
            Toggle perspective geometry
          </button>
          <button
            onClick={() => {
              badTopLeft = !badTopLeft
            }}
          >
            Toggle bad top-left sample
          </button>
          <button
            onClick={() => {
              handSpikes = !handSpikes
            }}
          >
            Toggle isolated hand spikes
          </button>
          <button
            onClick={() => {
              target = points[1]
              setReference(1)
            }}
          >
            Top-left reference
          </button>
          <button
            onClick={() => {
              target = points[CALIBRATION_TARGETS.length]
              setReference(CALIBRATION_TARGETS.length)
            }}
          >
            First validation reference
          </button>
          <button
            onClick={() => {
              validationBias = !validationBias
            }}
          >
            Toggle validation bias
          </button>
          <button
            onClick={() => {
              badValidationPoint = !badValidationPoint
            }}
          >
            Toggle one bad validation point
          </button>
          <button onClick={() => setStep(0)}>Scene source controls</button>
          <button
            onClick={async () => {
              const link = document.querySelector<HTMLAnchorElement>(
                "a[download^='scene-gaze']"
              )
              if (!link) {
                setArtifact("Finalize a video first.")
                return
              }
              const blob = await (await fetch(link.href)).blob()
              setArtifact(`Tracking video: ${blob.size} bytes; ${blob.type}`)
              setSceneVideo(link.href)
              const eyeLink = document.querySelector<HTMLAnchorElement>(
                "a[download^='eye-tracking']"
              )
              setEyeVideo(eyeLink?.href ?? null)
            }}
          >
            Inspect completed tracking videos
          </button>
        </div>
      </details>
      <output role="status">{runtime}</output>
      <output role="status">Marker pixels: {markerEvidence}</output>
      <output role="status" style={{ display: "block", fontSize: 12 }}>
        Audio {audioStats.state} · Capture tone{" "}
        {audioStats.capturing ? "playing" : "silent"} · Locks{" "}
        {audioStats.locked} · Saved {audioStats.saved} · Interruptions{" "}
        {audioStats.lost}
      </output>
      <p role="status">{artifact}</p>
      <div className="flex items-start gap-4">
        {eyeVideo && (
          <video
            aria-label="Completed eye tracking video"
            src={eyeVideo}
            controls
            className="w-1/2 max-w-[640px] min-w-0"
          />
        )}
        {sceneVideo && (
          <video
            aria-label="Completed scene gaze video"
            src={sceneVideo}
            controls
            style={{ width: "50%", maxWidth: 640, minWidth: 0 }}
            onLoadedMetadata={(e) => {
              const video = e.currentTarget
              setArtifact(
                (current) =>
                  `${current}; decoded ${video.videoWidth} × ${video.videoHeight}`
              )
            }}
          />
        )}
      </div>
      <SceneWorkspace
        tracker={tracker}
        secondTracker={
          new URLSearchParams(location.search).has("dual")
            ? {
                ...tracker,
                source: {
                  kind: "camera",
                  name: "Synthetic right eye",
                  deviceId: "fixture-right-eye",
                },
              }
            : undefined
        }
        step={step}
        onStepChange={setStep}
        onStatus={status}
        eyeRevision={0}
      />
    </main>
  )
}
createRoot(document.getElementById("root")!).render(<Fixture />)

function syntheticPupilConfidence(noisy: boolean, frameNumber: number): number {
  if (noisy && frameNumber % 5 === 0) {
    return 0.68
  }
  return 0.95
}
