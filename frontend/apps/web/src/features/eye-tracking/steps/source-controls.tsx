import { LoaderCircle, Plug, RefreshCw, X } from "lucide-react"
import { CameraSpinnerStyles } from "../../tracking-ui/camera-styles"
import {
  EyeActionIconStyles,
  EyeButtonStyles,
  EyeFieldStyles,
  EyeMutedStyles,
  EyeSourceActionsStyles,
} from "../../tracking-ui/control-styles"
import {
  CameraResolutionControls,
  CameraSourceType,
} from "../components/camera-source-type"
import { SavedCameraOption } from "../components/saved-camera-option"
import { isExcludedStreamUrl } from "../network-source"
import { useCameraSourcePreferences } from "../use-camera-source-preferences"
import { isExcludedCameraDevice } from "../video-source"
import type { SourceControlsProps } from "./source-controls.types"
export function SourceControls({
  tracker,
  role = "eye",
  resetSource,
  excludedDeviceId,
  excludedUrls,
  label,
  disabled = false,
  devices = tracker.devices,
}: SourceControlsProps) {
  const {
    deviceId,
    setDeviceId,
    kind,
    setKind,
    url: streamUrl,
    setUrl: setStreamUrl,
  } = useCameraSourcePreferences(role, tracker.source)
  const cameras = devices.filter((device) => device.deviceId)
  const excludedLabel =
    typeof excludedDeviceId === "string" ? " (scene camera)" : " (in use)"
  let previewButtonLabel = "Connect"
  if (tracker.source) {
    previewButtonLabel = "Reconnect"
  }
  if (tracker.busy) {
    previewButtonLabel = "Connecting…"
  }
  if (tracker.connection === "reconnecting") {
    previewButtonLabel = "Reconnecting…"
  }
  let ConnectionIcon = tracker.source ? RefreshCw : Plug
  if (tracker.busy) {
    ConnectionIcon = LoaderCircle
  }
  function startPreview() {
    if (
      kind === "network" &&
      excludedUrls &&
      isExcludedStreamUrl(streamUrl, excludedUrls)
    ) {
      tracker.setError("Choose a different stream for each camera.")
      return
    }
    const source = tracker.source
    const sameUsbCamera =
      kind === "usb" &&
      source?.kind === "camera" &&
      (!deviceId || source.deviceId === deviceId)
    const sameNetworkCamera =
      kind === "network" &&
      source?.kind === "network" &&
      source.url === streamUrl.trim()
    if (!sameUsbCamera && !sameNetworkCamera) {
      resetSource()
    }
    if (kind === "usb") {
      void tracker.startCamera(deviceId, excludedDeviceId)
    } else {
      void tracker.startNetworkStream(streamUrl)
    }
  }
  return (
    <div className="camera-source-form">
      <CameraSourceType
        value={kind}
        onChange={setKind}
        label={label ? `${label} type` : undefined}
      />

      {kind === "usb" ? (
        <label className={`eye-field ${EyeFieldStyles}`}>
          <select
            aria-label={label ?? "Eye camera"}
            value={deviceId}
            onChange={(event) => setDeviceId(event.target.value)}
          >
            <option value="">Default camera</option>
            <SavedCameraOption deviceId={deviceId} devices={cameras} />
            {cameras.map((device, index) => (
              <option
                key={device.deviceId}
                value={device.deviceId}
                disabled={isExcludedCameraDevice(
                  device.deviceId,
                  excludedDeviceId
                )}
              >
                {device.label.trim() || `Camera ${index + 1}`}
                {isExcludedCameraDevice(device.deviceId, excludedDeviceId) &&
                  excludedLabel}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label className={`eye-field ${EyeFieldStyles}`}>
          <input
            aria-label={
              label ? `${label} stream URL` : "MJPEG / video stream URL"
            }
            type="url"
            value={streamUrl}
            onChange={(event) => setStreamUrl(event.target.value)}
            placeholder="http://camera.local/stream"
          />
          <small className={`eye-muted ${EyeMutedStyles}`}>
            Paste an HTTP(S) MJPEG URL or a video stream URL this browser can
            play.
          </small>
        </label>
      )}

      <CameraResolutionControls
        label={label ?? "Eye camera"}
        track={tracker.cameraTrack}
        dimensions={tracker.source?.captureSize}
        network={
          tracker.source?.kind === "network" ||
          (!tracker.source && kind === "network")
        }
        disabled={disabled || tracker.busy}
      />
      <div className={`eye-source-actions ${EyeSourceActionsStyles}`}>
        <button
          className={`eye-button ${EyeButtonStyles} primary`}
          disabled={
            disabled ||
            tracker.busy ||
            !tracker.engineReady ||
            (kind === "network" && !streamUrl.trim())
          }
          onClick={startPreview}
        >
          <ConnectionIcon
            className={
              tracker.busy ? `camera-spinner ${CameraSpinnerStyles}` : undefined
            }
            size={16}
            aria-hidden="true"
          />
          {previewButtonLabel}
        </button>
        {tracker.busy && (
          <button
            className={`eye-button ${EyeButtonStyles} secondary eye-action-icon ${EyeActionIconStyles}`}
            aria-label="Cancel connection"
            title="Cancel connection"
            data-tooltip="Cancel connection"
            onClick={tracker.stop}
          >
            <X size={17} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  )
}
