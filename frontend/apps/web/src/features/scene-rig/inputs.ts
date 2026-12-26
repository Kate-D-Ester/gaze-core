import {
  measuredEyeRay,
  type createEyeRayReader,
} from "../scene-eye-tracking/rig-wearer"
import type { RigRole } from "../scene-eye-tracking/rig-vision.types"
import type {
  EyeSide,
  Inputs,
  SceneFrame,
  SceneMode,
  SceneRig,
  SceneCapture,
} from "./scene.types"

export function sides(mode: SceneMode): EyeSide[] {
  return mode === "both" ? ["left", "right"] : [mode]
}
export function cameraFrame(inputs: Inputs, role: RigRole) {
  if (role === "scene") {
    const { scene } = inputs
    return {
      canvas: scene.rawCanvas,
      time: scene.latest?.timestamp,
      transform: scene.getSnapshot().transform,
    }
  }
  const eye = inputs[role]
  return {
    canvas: eye.sourceCanvas.current,
    time: eye.latest.current?.timestamp,
    transform: eye.transform,
  }
}

export function captureCards(inputs: Inputs, roles: RigRole[]): SceneCapture {
  const images: SceneCapture = {}
  for (const role of roles) {
    const { canvas, time, transform } = cameraFrame(inputs, role)
    if (!canvas || time === undefined || performance.now() - time > 250) {
      continue
    }
    let image = canvas
    if (transform.mirrorX !== transform.mirrorY) {
      image = document.createElement("canvas")
      image.width = canvas.width
      image.height = canvas.height
      const context = image.getContext("2d")
      if (!context) {
        throw new Error("Camera canvas unavailable.")
      }
      context.translate(canvas.width, 0)
      context.scale(-1, 1)
      context.drawImage(canvas, 0, 0)
    }
    images[role] = {
      time,
      jpeg: image.toDataURL("image/jpeg", 0.96).split(",")[1],
    }
  }
  return images
}

// Construct observations in camera coordinates only. The server owns
// camera-to-scene transforms, wearer offsets, vergence and projection.
export function readRays(
  inputs: Inputs,
  rig: SceneRig,
  seq: number,
  now: number,
  readers?: Record<EyeSide, ReturnType<typeof createEyeRayReader>>
) {
  const scene = inputs.scene.latest
  if (
    !scene ||
    inputs.scene.getSnapshot().connection !== "live" ||
    now - scene.timestamp > 250 ||
    scene.timestamp > now
  ) {
    return null
  }
  const lens = rig.lenses.scene
  if (scene.width !== lens.width || scene.height !== lens.height) {
    return null
  }
  const frame: SceneFrame = {
    seq,
    now,
    scene: { time: scene.timestamp, width: scene.width, height: scene.height },
  }
  const times = [scene.timestamp]
  for (const side of sides(rig.mode)) {
    const tracker = inputs[side]
    const eye = tracker.latest.current
    const optics = rig.lenses[side]
    if (
      !eye ||
      !optics ||
      !tracker.settings.locked ||
      tracker.connection !== "live" ||
      eye.timestamp > now ||
      now - eye.timestamp > 250
    ) {
      return null
    }
    const { mirrorX, mirrorY } = tracker.transform
    const read = readers?.[side] ?? measuredEyeRay
    const ray = read(
      eye,
      tracker.settings.radiusMm,
      optics,
      mirrorX !== mirrorY
    )
    if (!ray || !eye.detection.ellipse) {
      return null
    }
    times.push(eye.timestamp)
    frame[side] = {
      time: eye.timestamp,
      confidence: eye.detection.ellipse.confidence,
      ...ray,
    }
  }
  if (Math.max(...times) - Math.min(...times) > 100) {
    return null
  }
  return frame
}
export function frameTimes(frame: SceneFrame) {
  const times = [frame.scene.time]
  if (frame.left) {
    times.push(frame.left.time)
  }
  if (frame.right) {
    times.push(frame.right.time)
  }
  return times
}
