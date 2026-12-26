import { TrackingEngine } from "../../../apps/web/src/features/eye-tracking/engine"
import type {
  FrameSettings,
  Point,
  Vector3,
} from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type { CV } from "../../../apps/web/src/features/eye-tracking/opencv.types"
import { measuredEyeRay } from "../../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import type { WearerRig } from "../../../apps/web/src/features/scene-eye-tracking/rig-wearer.types"
import type {
  SceneFrame,
  SceneHold,
} from "../../../apps/web/src/features/scene-rig/scene.types"
import {
  fitWearer,
  projectScene,
  type Hardware,
  type Wearer,
} from "../../../../backend/src/scene/solve"
import { projectRigPoint } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import {
  angle,
  rotate,
} from "../../../apps/web/src/features/scene-eye-tracking/rig-vision-geometry"
import {
  camera,
  optics,
  renderEye,
  type Light,
} from "../../../apps/web/scripts/rig-assembly/eye-camera"
import type { Case } from "./cases"

export const sceneLens = optics(640, 430)
const rms = (values: number[]) =>
  values.length
    ? Math.sqrt(values.reduce((s, n) => s + n * n, 0) / values.length)
    : null
function eyeView(
  cv: CV,
  cam: ReturnType<typeof camera>,
  setup: Case,
  side: "left" | "right",
  rig: WearerRig
) {
  const engine = new TrackingEngine(cv)
  const { width, height } = cam.optics
  const settings: FrameSettings = {
    roi: { x: 0, y: 0, width, height },
    format: "spatial",
    sceneRig: true,
    threshold: 0,
    thresholdMode: "auto",
    fov: 75,
    radiusMm: 12,
    corners: null,
    locked: false,
  }
  const seed = (setup.seed ?? 619) + (side === "left" ? 0 : 7193)
  return (target: Vector3, id: number, locked: boolean, light: Light) => {
    const image = renderEye(cv, cam, target, light, seed + id * 79)
    settings.locked = locked
    const frame = engine.process(
      image.data,
      width,
      height,
      settings,
      id,
      (id * 1000) / setup.fps,
      false
    )
    const ray = measuredEyeRay(frame, 12, rig.lenses[side], false)
    const ellipse = frame.detection.ellipse
    const error = ellipse
      ? Math.hypot(
          ellipse.center[0] - image.center[0],
          ellipse.center[1] - image.center[1]
        )
      : null
    const vector = ray ? rotate(rig.poses[side].rotation, ray.direction) : null
    return {
      data: image.data,
      ellipse,
      ready: frame.model?.ready,
      ray,
      vector,
      error,
    }
  }
}

type Eye = ReturnType<ReturnType<typeof eyeView>>
export type Observation = {
  left: Eye
  right: Eye
  reference: Point
  gaze: Point | null
  event: string
}
export const targets = [
  [-85, 20],
  [-62, -60],
  [40, -72],
  [86, 12],
  [55, 74],
  [-58, 65],
]
export function simulate(
  cv: CV,
  setup: Case,
  record?: (frame: Observation) => void,
  measured?: WearerRig,
  fixations?: { physical: Vector3; measured: Vector3 }[]
) {
  const { fps, width, light, sceneX = 33, roll = [0, 0] } = setup
  const left = camera(-1, setup.left ?? "outer", roll[0], width, sceneX)
  const right = camera(1, setup.right ?? "outer", roll[1], width, sceneX)
  const rig = measured ?? {
    id: "synthetic",
    lenses: { left: left.optics, right: right.optics, scene: sceneLens },
    poses: { left: left.pose, right: right.pose },
  }
  const readLeft = eyeView(cv, left, setup, "left", rig)
  const readRight = eyeView(cv, right, setup, "right", rig)
  let id = 0
  function read(
    target: Vector3,
    locked: boolean,
    condition = light,
    other = condition
  ) {
    id++
    const l = readLeft(target, id, locked, condition)
    const r = readRight(target, id, locked, other)
    const rays = l.ray && r.ray ? { first: l.ray, second: r.ray } : null
    return { l, r, rays }
  }
  const target = (x: number, y: number): Vector3 => [x - sceneX, y + 22, 620]
  // Lock only on measured pupil sweeps. No ideal ellipse or direction is supplied.
  let lock = 0
  for (let i = 0; i < 125; i++) {
    const phase = i * 0.16
    const { l, r, rays } = read(
      target(215 * Math.sin(phase), 185 * Math.sin(phase * 1.6)),
      false
    )
    if (l.ready && r.ready && rays) {
      lock = id
      break
    }
  }
  if (!lock) return { reason: "Insufficient eye sweep" }
  const hardware: Hardware = {
    mode: "both",
    lenses: rig.lenses,
    poses: rig.poses,
    rmsPx: 0,
  }
  function timed(l: Eye, r: Eye): SceneFrame {
    const time = (id * 1000) / fps
    const frame: SceneFrame = {
      seq: id,
      now: time + 1,
      scene: { time, width: 640, height: 480 },
    }
    if (l.ray && l.ellipse)
      frame.left = { time, confidence: l.ellipse.confidence, ...l.ray }
    if (r.ray && r.ellipse)
      frame.right = { time, confidence: r.ellipse.confidence, ...r.ray }
    return frame
  }
  function hold(point: Vector3, bearing?: Vector3): SceneHold {
    const pixel = projectRigPoint(
      bearing ? rig.lenses.scene : sceneLens,
      bearing ?? point
    )
    if (!pixel) throw Error("Target is outside the scene.")
    for (let i = 0; i < Math.ceil(fps * 0.9); i++) read(point, true)
    const frames: SceneFrame[] = []
    for (let i = 0; i < fps * 10; i++) {
      const { l, r, rays } = read(point, true)
      if (!rays) continue
      const frame = timed(l, r)
      const previous = frames.at(-1)
      if (previous && frame.scene.time - previous.scene.time > 350)
        frames.length = 0
      frames.push(frame)
      if (frames.length >= 8 && frame.scene.time - frames[0].scene.time >= 720)
        return { pixel, frames }
    }
    throw Error("Insufficient synchronized frames for a steady hold")
  }
  let wearer: Wearer
  try {
    // Use the same five training targets and final independent check protocol
    // as the app. The six live targets below never supply correction data.
    const first = fixations?.[0]
    const last = fixations?.[1]
    const holds = [hold(first?.physical ?? target(0, 0), first?.measured)]
    for (const [x, y] of [
      [-105, -83],
      [106, 81],
      [-102, 82],
      [72, -89],
    ])
      holds.push(hold(target(x, y)))
    holds.push(hold(last?.physical ?? target(104, -35), last?.measured))
    wearer = fitWearer(hardware, holds)
  } catch (error) {
    return {
      lock,
      reason: error instanceof Error ? error.message : "Calibration failed",
    }
  }
  const errors: number[] = []
  const degrees: number[] = []
  const pupilErrors: number[] = []
  let total = 0
  let unsafe = 0
  let recovered = 0
  const { cx, cy, fx, fy } = sceneLens
  function observe(
    point: Vector3,
    event: string,
    condition = light,
    other = condition
  ) {
    const { l, r } = read(point, true, condition, other)
    const gaze = projectScene(hardware, wearer, timed(l, r)).pixel
    const reference: Point = [
      cx + (fx * point[0]) / point[2],
      cy + (fy * point[1]) / point[2],
    ]
    record?.({ left: l, right: r, reference, gaze, event })
    if (event === "Fixation") {
      total++
      for (const eye of [l, r])
        if (eye.error !== null) pupilErrors.push(eye.error)
      if (!gaze) return
      errors.push(Math.hypot(reference[0] - gaze[0], reference[1] - gaze[1]))
      degrees.push(angle([(gaze[0] - cx) / fx, (gaze[1] - cy) / fy, 1], point))
    } else if (event === "Recovery") {
      if (gaze) recovered++
    } else if (gaze) unsafe++
  }
  for (const [x, y] of targets) {
    for (let i = 0; i < 5; i++) observe(target(x, y), "Fixation")
  }
  const [lastX, lastY] = targets[targets.length - 1]
  const last = target(lastX, lastY)
  observe(last, "Blink", { ...light, blink: true })
  observe(last, "One eye lost", { black: true }, light)
  observe(last, "No signal", { black: true })
  for (let i = 0; i < 5; i++) observe(last, "Recovery")
  return {
    lock,
    validation: wearer.rmsDegrees,
    validationWorst: wearer.worstDegrees,
    total,
    shown: errors.length,
    px: rms(errors),
    degrees: rms(degrees),
    max: degrees.length ? Math.max(...degrees) : null,
    pupils: pupilErrors.length,
    pupilPx: rms(pupilErrors),
    unsafe,
    recovered,
  }
}
