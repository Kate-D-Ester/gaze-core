import { TrackingEngine } from "../../../apps/web/src/features/eye-tracking/engine"
import type {
  FrameSettings,
  Point,
  Vector3,
} from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type { CV } from "../../../apps/web/src/features/eye-tracking/opencv.types"
import {
  measuredEyeRay,
  fitWearerHold,
  validateWearerHold,
  advanceWearerHold,
  isNewWearerFrame,
} from "../../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import type {
  RigWearerSample,
  WearerRig,
} from "../../../apps/web/src/features/scene-eye-tracking/rig-wearer.types"
import { SceneSession } from "../../../apps/web/src/features/scene-eye-tracking/scene-session"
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
  function hold(index: number, defaultPoint: Vector3) {
    const point = fixations?.[index].physical ?? defaultPoint
    for (let i = 0; i < Math.ceil(fps * 0.9); i++) read(point, true)
    const samples: RigWearerSample[] = []
    for (let i = 0; i < fps * 10; i++) {
      const { rays } = read(point, true)
      if (!rays) continue
      const t = (id * 1000) / fps
      const sample: RigWearerSample = {
        sceneId: id,
        sceneTimestamp: t,
        eyeIds: [id, id],
        eyeTimestamps: [t, t],
        target: fixations?.[index].measured ?? point,
        sampledAt: t + 1,
        rays,
        directionOnly: true,
      }
      if (!isNewWearerFrame(sample, samples.at(-1) ?? null, t + 1)) continue
      if (advanceWearerHold(samples, sample) === "steady") return samples
    }
    return []
  }
  const fit = fitWearerHold(rig, hold(0, target(0, 0)))
  if (!fit.ok) return { lock, reason: fit.reason }
  const validation = validateWearerHold(fit.value, hold(1, target(104, -68)))
  if (!validation.ok) return { lock, reason: validation.reason }
  const session = new SceneSession()
  session.setBinocular(true)
  session.acceptMeasuredWearer(fit.value.model, validation.value)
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
    const { l, r, rays } = read(point, true, condition, other)
    const timestamp = (id * 1000) / fps
    const confidence = Math.min(
      l.ellipse?.confidence ?? 0,
      r.ellipse?.confidence ?? 0
    )
    session.addEye(
      {
        id,
        timestamp,
        valid: !!rays,
        confidence,
        feature: null,
        measuredEyeTimes: [timestamp, timestamp],
        measuredRays: rays ?? undefined,
      },
      timestamp + 1
    )
    session.measure(
      { id, timestamp, width: 640, height: 480, generation: 1 },
      timestamp + 1
    )
    const result = session.getSnapshot().measurement
    const gaze = result?.valid ? result.pixels : null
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
    validation: validation.value.angularRmsDegrees,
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
