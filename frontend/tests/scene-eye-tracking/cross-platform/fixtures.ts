import { readRays } from "../../../apps/web/src/features/scene-rig/inputs"
import type { Hardware } from "../../../../backend/src/scene/solve"
import {
  camera,
  optics,
  renderEye,
  type Light,
  type Mount,
} from "../../../apps/web/scripts/rig-assembly/eye-camera"
import { TrackingEngine } from "../../../apps/web/src/features/eye-tracking/engine"
import type {
  Vector3,
  Point,
} from "../../../apps/web/src/features/eye-tracking/eye-tracking.types"
import type { CV } from "../../../apps/web/src/features/eye-tracking/opencv.types"
import { createEyeRayReader } from "../../../apps/web/src/features/scene-eye-tracking/rig-wearer"
import { renderBoardPixels } from "../../../apps/web/src/features/scene-eye-tracking/rig-vision-cv"
import {
  detectRigBoard,
  locateRigTarget,
} from "../../../apps/web/src/features/scene-eye-tracking/rig-vision"
import type {
  SceneMode,
  Inputs,
  SceneRig,
  EyeSide,
  SceneEye,
  SceneFrame,
} from "../../../apps/web/src/features/scene-rig/scene.types"

type Rates = Record<EyeSide | "scene", 3 | 5 | 30>
export type Scenario = {
  name: string
  mode: SceneMode
  width: number
  sceneWidth: number
  sceneX?: number
  eyeWidths?: Partial<Record<EyeSide, number>>
  rates: Rates
  mounts: [Mount, Mount]
  lighting: Partial<Record<keyof Rates, Light>>
  drop?: boolean
}
const clear: Scenario = {
  name: "clear",
  mode: "both",
  width: 320,
  sceneWidth: 640,
  rates: { left: 30, right: 30, scene: 30 },
  mounts: ["outer", "outer"],
  lighting: {},
}
const soft = { blur: 1.45 }
const dim = { exposure: 0.3, noise: 2, blur: 1, gradient: 0.5 }
export const scenarios: Scenario[] = [
  clear,
  ...(["left", "right", "scene"] as const).map((side) => ({
    ...clear,
    name: side + " blur",
    lighting: { [side]: soft },
  })),
  {
    ...clear,
    name: "both eyes blurred",
    lighting: { left: soft, right: soft },
  },
  {
    ...clear,
    name: "all blurred",
    lighting: { left: soft, right: soft, scene: soft },
  },
  { ...clear, name: "clear 5fps", rates: { left: 5, right: 5, scene: 5 } },
  {
    ...clear,
    name: "dim noisy 5fps",
    rates: { left: 5, right: 5, scene: 5 },
    lighting: { left: dim, right: dim, scene: dim },
  },
  {
    ...clear,
    name: "mixed with drops",
    rates: { left: 3, right: 5, scene: 30 },
    mounts: ["outer", "bottom"],
    drop: true,
  },
  {
    ...clear,
    name: "left low resolution",
    mode: "left",
    width: 256,
    sceneWidth: 320,
    rates: { left: 3, right: 30, scene: 3 },
    mounts: ["bottom", "outer"],
  },
  {
    ...clear,
    name: "right high resolution",
    mode: "right",
    width: 640,
    sceneWidth: 1280,
    mounts: ["outer", "nose"],
  },
]
export const targets: Vector3[] = [
  [0, 20, 600],
  [100, -45, 600],
  [-85, 40, 600],
  [60, 85, 600],
  [-50, -55, 600],
  [85, 15, 600],
  [-35, 70, 600],
]
export const sceneLens = (width: number) => optics(width, 480)
export function pixel(width: number, [x, y, z]: Vector3): Point {
  const { cx, cy, fx, fy } = sceneLens(width)
  return [cx + (fx * x) / z, cy + (fy * y) / z]
}
export async function cardPixels(
  cv: CV,
  width: number,
  target: Vector3,
  light: Light,
  second = false
) {
  const board = {
    role: second ? ("wearer-second" as const) : ("wearer-first" as const),
    columns: 7,
    rows: 5,
    squareMm: 50,
  }
  const source = await renderBoardPixels(board)
  const { height, fx } = sceneLens(width)
  const [cx, cy] = pixel(width, target)
  const square = (fx * board.squareMm) / target[2]
  const gray = new cv.Mat(height, width, cv.CV_8UC1)
  const blurred = new cv.Mat()
  const data = new Uint8ClampedArray(width * height * 4)
  try {
    const image = gray.data
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = Math.floor(((x - cx) / square + 3.5) * 100)
        const v = Math.floor(((y - cy) / square + 2.5) * 100)
        let value = 255
        if (u >= 0 && u < source.width && v >= 0 && v < source.height) {
          value = source.data[(v * source.width + u) * 4]
        }
        image[y * width + x] = Math.round(
          value *
            (light.exposure ?? 1) *
            (1 + (light.gradient ?? 0) * (x / width - 0.5))
        )
      }
    }
    if (light.blur) {
      cv.GaussianBlur(gray, blurred, new cv.Size(0, 0), light.blur)
    }
    const src = light.blur ? blurred.data : image
    let seed = 171
    for (let i = 0; i < src.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const value = src[i] + (seed / 2 ** 32 - 0.5) * 3.46 * (light.noise ?? 0)
      data.fill(value, 4 * i, 4 * i + 3)
      data[4 * i + 3] = 255
    }
    return { image: { data, width, height } as ImageData, board }
  } finally {
    gray.delete()
    blurred.delete()
  }
}
export async function observeCard(
  cv: CV,
  setup: Scenario,
  target: Vector3,
  index: number
) {
  const { image, board } = await cardPixels(
    cv,
    setup.sceneWidth,
    target,
    setup.lighting.scene ?? {},
    index === 1
  )
  const view = await detectRigBoard(image, board)
  return locateRigTarget(view, board, sceneLens(setup.sceneWidth))
}

export function sensor(
  cv: CV,
  setup: Scenario,
  side: EyeSide,
  fitted?: Hardware
) {
  const sign = side === "left" ? -1 : 1
  const mount = setup.mounts[side === "left" ? 0 : 1]
  const roll = { outer: 0, bottom: 45, nose: 90 }[mount]
  const widthPx = setup.eyeWidths?.[side] ?? setup.width
  const cam = camera(sign, mount, -sign * roll, widthPx, setup.sceneX ?? 0)
  const lens = fitted?.lenses[side] ?? cam.optics
  const { width, height } = cam.optics
  const engine = new TrackingEngine(cv)
  const readRay = createEyeRayReader()
  const latest: { current?: ReturnType<TrackingEngine["process"]> } = {}
  let id = 0
  function read(
    point: Vector3,
    time: number,
    locked = true,
    light = setup.lighting[side] ?? {}
  ): SceneEye | undefined {
    const image = renderEye(cv, cam, point, light, ++id * 79 + sign * 7193)
    const frame = engine.process(
      image.data,
      width,
      height,
      {
        roi: { x: 0, y: 0, width, height },
        format: "spatial",
        sceneRig: true,
        threshold: 0,
        thresholdMode: "auto",
        fov: 75,
        radiusMm: 12,
        corners: null,
        locked,
      },
      id,
      time,
      false
    )
    latest.current = frame
    const ray = readRay(frame, 12, lens, false)
    if (ray) {
      return { ...ray, time, confidence: frame.detection.ellipse!.confidence }
    }
  }
  const interval = 1000 / setup.rates[side]
  for (let i = 0; i < 125; i++) {
    const phase = i * 0.16
    if (
      read(
        [
          215 * Math.sin(phase) - (setup.sceneX ?? 0),
          22 + 185 * Math.sin(phase * 1.6),
          620,
        ],
        (i + 1) * interval,
        false
      )
    ) {
      return { read, cam, latest }
    }
  }
  throw new Error(side + " failed sweep")
}

export async function capture(
  cv: CV,
  setup: Scenario,
  knownTargets?: Vector3[],
  fitted?: Hardware
) {
  const sensors: Partial<Record<EyeSide, ReturnType<typeof sensor>>> = {}
  const sides: EyeSide[] =
    setup.mode === "both" ? ["left", "right"] : [setup.mode]
  for (const side of sides) {
    sensors[side] = sensor(cv, setup, side, fitted)
  }
  const rig: SceneRig = {
    id: "fixture",
    name: setup.name,
    revision: 1,
    active: true,
    mode: setup.mode,
    ready: true,
    depth: false,
    rmsPx: 0,
    worstDegrees: null,
    lenses: { scene: fitted?.lenses.scene ?? sceneLens(setup.sceneWidth) },
  }
  const trackers: Partial<Record<EyeSide, unknown>> = {}
  for (const side of sides) {
    const eye = sensors[side]!
    rig.lenses[side] = fitted?.lenses[side] ?? eye.cam.optics
    trackers[side] = {
      latest: eye.latest,
      settings: { locked: true, radiusMm: 12 },
      connection: "live",
      transform: { mirrorX: false, mirrorY: false },
    }
  }
  const holds = []
  let seq = 0
  const sequence = knownTargets ?? targets
  const readers = { left: createEyeRayReader(), right: createEyeRayReader() }
  for (const [index, target] of sequence.entries()) {
    // The studio accepts a selected pixel and a measured axial distance.
    // Keep this option independent of the separate card-localisation tests.
    const measured = knownTargets
      ? target
      : await observeCard(cv, setup, target, index)
    const frames: SceneFrame[] = []
    const latest: Partial<Record<EyeSide, SceneEye>> = {}
    // Collect synchronous calibration holds, then change cadence during live playback.
    const live = index === sequence.length - 1
    const rates = setup.drop && !live ? clear.rates : setup.rates
    const step = 30 / rates.scene
    const start = step * Math.ceil(15 / step)
    const duration = live && setup.drop ? 50 : Math.max(24, step * 8)
    for (let tick = 0; tick <= start + duration; tick++) {
      const time = 60000 + ((index * 150 + tick) * 1000) / 30
      for (const side of sides) {
        if (tick % (30 / rates[side])) {
          continue
        }
        if (live && setup.drop && side === "left" && tick === 30) {
          continue
        }
        const eye = sensors[side]!.read(target, time)
        if (eye) {
          latest[side] = eye
        } else {
          delete latest[side]
        }
      }
      if (tick < start || tick % step) {
        continue
      }
      const { width, height } = sceneLens(setup.sceneWidth)
      const raw: SceneFrame = {
        seq: ++seq,
        now: time + 1,
        scene: { time, width, height },
        ...latest,
      }
      // Only the controller fields consumed by the shared web/Tauri reader.
      const inputs = {
        ...trackers,
        scene: {
          latest: { timestamp: time, width, height },
          getSnapshot: () => ({ connection: "live" }),
        },
      } as unknown as Inputs
      const adapted = readRays(inputs, rig, seq, raw.now, readers)
      const stale = sides.some(
        (side) => !raw[side] || time - raw[side]!.time > 100
      )
      if (Boolean(adapted) === stale) {
        throw Error(
          "Unexpected web/desktop synchronization decision at " + time
        )
      }
      // Preserve rejected pairs for a separate server-side rejection check.
      frames.push(adapted ?? raw)
    }
    holds.push({ target, measured, frames })
  }
  const hardware: Hardware = {
    mode: setup.mode,
    lenses: rig.lenses,
    poses: {},
    rmsPx: 0,
  }
  for (const side of sides) {
    hardware.poses[side] = sensors[side]!.cam.pose
  }
  return { sensors, sides, holds, hardware: fitted ?? hardware }
}
