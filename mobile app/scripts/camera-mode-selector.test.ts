import { describe, expect, it } from "bun:test"
import { frameRatesForResolution, selectCompatibleMode, formatCameraFps, customCameraMode, isCameraModeAvailable, resolveCameraMode } from "../src/cameras/modes"
import type { CameraMode } from "../src/cameras/types"

const modes: CameraMode[] = [
  { width: 1280, height: 720, fps: 29.97002997, format: "mjpeg", interval100ns: 333667 },
  { width: 1280, height: 720, fps: 15, format: "yuyv", interval100ns: 666667 },
  { width: 640, height: 480, fps: 60, format: "mjpeg", interval100ns: 166667 },
]

describe("camera mode selection", () => {
  it("shows only the frame rates offered for the chosen resolution", () => {
    expect(frameRatesForResolution(modes, 1280, 720)).toEqual([29.97002997, 15])
  })

  it("keeps the exact advertised interval and format when switching resolution", () => {
    const selected = selectCompatibleMode(modes.slice(0, 2), modes[2])
    expect(selected).toEqual(modes[0])
  })

  it("distinguishes different camera rates that round to the same value", () => {
    const rates = [10_000_000 / 333667, 10_000_000 / 333668]
    expect(formatCameraFps(rates[0]!, rates)).not.toBe(formatCameraFps(rates[1]!, rates))
  })

  it("snaps a custom FPS to an offered UVC frame interval", () => {
    const continuous = { ...modes[0]!, intervalRange100ns: { min: 300000, max: 700000, step: 1000, default: 333000 } }
    const selected = customCameraMode(continuous, 25)
    expect(selected?.interval100ns).toBe(400000)
    expect(selected?.fps).toBe(25)
    expect(isCameraModeAvailable(selected, [continuous])).toBe(true)
  })

  it("rejects a custom FPS outside the camera's interval range", () => {
    const continuous = { ...modes[0]!, intervalRange100ns: { min: 300000, max: 700000, step: 1000, default: 333000 } }
    expect(customCameraMode(continuous, 100)).toBeNull()
  })

  it("chooses the closest supported FPS for stepped UVC intervals", () => {
    const mode = { ...modes[0]!, intervalRange100ns: { min: 125257, max: 4741610, step: 200711, default: 125257 } }
    expect(customCameraMode(mode, 7)?.interval100ns).toBe(1530234)
  })

  it("accepts custom fractional FPS within a supported iOS range", () => {
    const continuous: CameraMode = { width: 1280, height: 720, fps: 30, format: "camera", fpsRange: { min: 15, max: 60 } }
    const selected = customCameraMode(continuous, 29.97)
    expect(selected?.fps).toBe(29.97)
    expect(isCameraModeAvailable(selected!, [continuous])).toBe(true)
    expect(customCameraMode(continuous, 61)).toBeNull()
  })

  it("preserves the selected supported range when changing frame rate", () => {
    const first: CameraMode = { width: 640, height: 480, fps: 30, format: "camera", fpsRange: { min: 1, max: 30 } }
    const second: CameraMode = { width: 640, height: 480, fps: 30, format: "camera", fpsRange: { min: 15, max: 60 } }
    const previous: CameraMode = { ...second, fps: 25 }
    expect(selectCompatibleMode([first, second], previous)).toEqual(second)
  })

  it("restores the same range when multiple ranges advertise the same FPS", () => {
    const first: CameraMode = { width: 640, height: 480, fps: 30, format: "camera", fpsRange: { min: 1, max: 30 } }
    const second: CameraMode = { width: 640, height: 480, fps: 30, format: "camera", fpsRange: { min: 15, max: 60 } }
    expect(resolveCameraMode(second, [first, second])).toEqual(second)
  })

  it("accepts a rounded displayed iOS range boundary and uses the exact endpoint", () => {
    const camera: CameraMode = { width: 640, height: 480, fps: 30, format: "camera", fpsRange: { min: 29.97002997, max: 60 } }
    expect(customCameraMode(camera, 29.97)?.fps).toBe(29.97002997)
  })

  it("accepts a rounded displayed UVC range boundary", () => {
    const camera: CameraMode = { width: 640, height: 480, fps: 10_000_000 / 333711, format: "mjpeg", interval100ns: 333711, intervalRange100ns: { min: 333711, max: 700000, step: 0, default: 333711 } }
    const displayed = Number(camera.fps.toFixed(2))
    expect(customCameraMode(camera, displayed)?.interval100ns).toBe(333711)
  })

  it("does not display a positive low frame rate as zero", () => {
    expect(Number(formatCameraFps(0.004))).toBeGreaterThan(0)
  })
})
