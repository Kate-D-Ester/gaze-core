import { ChevronDown, Usb, Wifi } from "lucide-react"
import { useState } from "react"
import {
  EyeButtonStyles,
  EyeDetailsStyles,
  EyeFieldStyles,
  EyeMutedStyles,
  EyeSourceTypeStyles,
} from "../../tracking-ui/control-styles"
import {
  applyCameraResolution,
  applyCameraFrameRate,
  cameraResolutionPresets,
  trackResolution,
} from "../video-source"
import type {
  CameraResolutionControlsProps,
  CameraResolutionPickerProps,
  CameraSourceTypeProps,
} from "./camera-source-type.types"
export function CameraSourceType({
  value,
  onChange,
  label = "Camera type",
}: CameraSourceTypeProps) {
  return (
    <div
      className={`eye-source-type ${EyeSourceTypeStyles}`}
      role="group"
      aria-label={label}
    >
      <button
        className={`eye-button ${EyeButtonStyles} secondary`}
        aria-label="USB camera"
        title="USB camera"
        data-tooltip="USB camera"
        aria-pressed={value === "usb"}
        onClick={() => onChange("usb")}
      >
        <Usb size={19} aria-hidden="true" />
      </button>
      <button
        className={`eye-button ${EyeButtonStyles} secondary`}
        aria-label="MJPEG / video stream URL"
        title="MJPEG / video stream URL"
        data-tooltip="MJPEG / video URL"
        aria-pressed={value === "network"}
        onClick={() => onChange("network")}
      >
        <Wifi size={19} aria-hidden="true" />
      </button>
    </div>
  )
}

export function CameraResolutionControls({
  label,
  track,
  dimensions,
  network = false,
  disabled = false,
  onApplied,
}: CameraResolutionControlsProps) {
  return (
    <details className={`eye-details group ${EyeDetailsStyles}`}>
      <summary aria-label={`${label} resolution settings`}>
        Resolution{" "}
        <ChevronDown
          aria-hidden="true"
          size={14}
          className="group-open:rotate-180"
        />
      </summary>
      {track?.applyConstraints ? (
        <CameraResolutionPicker
          key={track.id}
          track={track}
          label={label}
          disabled={disabled}
          onApplied={onApplied}
        />
      ) : (
        <p className={`eye-muted ${EyeMutedStyles}`}>
          {dimensions && (
            <span>
              Incoming size · {dimensions.width} × {dimensions.height}.{" "}
            </span>
          )}
          {network
            ? "Change the output size on the camera or streaming app."
            : "Connect a camera to see its resolution options."}
        </p>
      )}
    </details>
  )
}

function CameraResolutionPicker({
  label,
  track,
  disabled,
  onApplied,
}: CameraResolutionPickerProps) {
  const [selection, setSelection] = useState("")
  const [width, setWidth] = useState("")
  const [height, setHeight] = useState("")
  const [fps, setFps] = useState("")
  const [customFps, setCustomFps] = useState("")
  const [busy, setBusy] = useState(false)
  const [resolutionMessage, setResolutionMessage] = useState("")
  const [fpsMessage, setFpsMessage] = useState("")
  const actual = trackResolution(track)
  const options = cameraResolutionPresets(track)
  const currentFps = track.getSettings?.().frameRate
  const currentResize = (
    track.getSettings?.() as
      (MediaTrackSettings & { resizeMode?: string }) | undefined
  )?.resizeMode
  const fpsRange = track.getCapabilities?.().frameRate
  const frameRates = [
    ...new Set([15, 24, 25, 30, 50, 60, 90, 120, fpsRange?.max, currentFps]),
  ]
    .filter(
      (rate): rate is number =>
        typeof rate === "number" &&
        rate > 0 &&
        (!fpsRange?.min || rate >= fpsRange.min) &&
        (!fpsRange?.max || rate <= fpsRange.max)
    )
    .sort((a, b) => a - b)
  async function applyFps() {
    setBusy(true)
    setFpsMessage("")
    try {
      await applyCameraFrameRate(
        track,
        Number(fps === "custom" ? customFps : fps)
      )
      setFpsMessage(
        `Frame rate applied · ${track.getSettings?.().frameRate ?? (fps === "custom" ? customFps : fps)} fps.`
      )
    } catch (error) {
      setFpsMessage(
        error instanceof Error ? error.message : "Could not change frame rate."
      )
    } finally {
      setBusy(false)
    }
  }
  async function apply() {
    const size =
      selection === "custom"
        ? { width: Number(width), height: Number(height) }
        : options.find(
            (option) => `${option.width}x${option.height}` === selection
          )
    if (!size) {
      return
    }
    setBusy(true)
    setResolutionMessage("")
    try {
      if (await applyCameraResolution(track, size)) {
        onApplied?.()
        const settings = track.getSettings?.() as
          (MediaTrackSettings & { resizeMode?: string }) | undefined
        setResolutionMessage(
          settings?.resizeMode === "crop-and-scale"
            ? "Resolution applied using browser crop and scale. The camera view may be cropped."
            : "Resolution applied."
        )
      } else {
        setResolutionMessage("The camera is already using this resolution.")
      }
    } catch (error) {
      setResolutionMessage(
        error instanceof Error
          ? error.message
          : "Could not change camera resolution."
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-2">
      {actual && (
        <small>
          Current · {actual.width} × {actual.height}
          {currentFps ? ` · ${currentFps} fps` : ""}
          {currentResize === "crop-and-scale" ? " · browser crop/scale" : ""}
        </small>
      )}
      {disabled && (
        <small>Resolution is unavailable while the camera is busy.</small>
      )}
      <label className={`eye-field ${EyeFieldStyles}`}>
        <select
          aria-label={`${label} resolution`}
          value={selection}
          disabled={disabled || busy}
          onChange={(event) => setSelection(event.target.value)}
        >
          <option value="">Choose a size to try</option>
          {options.map((size) => (
            <option
              key={`${size.width}x${size.height}`}
              value={`${size.width}x${size.height}`}
            >
              {size.width} × {size.height}
            </option>
          ))}
          <option value="custom">Custom size</option>
        </select>
      </label>
      <small>
        Listed sizes are options to try. Portrait modes may need rotation; the
        browser may crop when a native mode is unavailable.
      </small>
      {selection === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <label className={`eye-field ${EyeFieldStyles}`}>
            Width{" "}
            <input
              type="number"
              min={1}
              max={16384}
              disabled={disabled || busy}
              value={width}
              onChange={(event) => setWidth(event.target.value)}
            />
          </label>
          <label className={`eye-field ${EyeFieldStyles}`}>
            Height{" "}
            <input
              type="number"
              min={1}
              max={16384}
              disabled={disabled || busy}
              value={height}
              onChange={(event) => setHeight(event.target.value)}
            />
          </label>
        </div>
      )}
      <button
        type="button"
        className={`eye-button ${EyeButtonStyles} secondary`}
        disabled={disabled || busy || !selection}
        onClick={() => void apply()}
      >
        {busy ? "Applying…" : "Apply resolution"}
      </button>
      {resolutionMessage && <small role="status">{resolutionMessage}</small>}
      <label className={`eye-field ${EyeFieldStyles}`}>
        Frame rate
        <select
          aria-label={`${label} frame rate`}
          value={fps}
          disabled={disabled || busy}
          onChange={(event) => setFps(event.target.value)}
        >
          <option value="">Choose fps to try</option>
          {frameRates.map((rate) => (
            <option key={rate} value={rate}>
              {rate} fps
            </option>
          ))}
          <option value="custom">Custom frame rate</option>
        </select>
      </label>
      {fps === "custom" && (
        <label className={`eye-field ${EyeFieldStyles}`}>
          Frames per second
          <input
            type="number"
            min={1}
            max={1000}
            step="any"
            value={customFps}
            disabled={disabled || busy}
            onChange={(event) => setCustomFps(event.target.value)}
          />
        </label>
      )}
      <button
        type="button"
        className={`eye-button ${EyeButtonStyles} secondary`}
        disabled={disabled || busy || !fps}
        onClick={() => void applyFps()}
      >
        Apply frame rate
      </button>
      {fpsMessage && <small role="status">{fpsMessage}</small>}
    </div>
  )
}
