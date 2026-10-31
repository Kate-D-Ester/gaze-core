# GazeCore Scene Mobile

An Expo development-build app for the scene-camera eye-tracking flow. It keeps
calibration profiles, gaze rows, hand observations, and camera recordings on the
device. The existing web app and backend are not used by this mobile workflow.

## Setup

Use Bun 1.4.4 or newer and Node 22.13 or newer. Expo Go is not supported because
the app includes native camera, USB UVC, vision, and video-encoding modules.

```sh
bun install
bun run prebuild
bun run dev
```

The local camera module is under `modules/camera-runtime/`. Re-run prebuild after
changing native module configuration. `bun run dev` and `bun run start` start the
Expo development client server. `bun run typecheck` and `bun run lint` check the
React Native app.

On macOS, if Expo cannot find `simctl` because `xcode-select` points to Command
Line Tools, pass the full Xcode directory when starting Expo or building iOS:

```sh
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer bun run dev
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer bun run ios
```

Build the native apps with `bun run android` or `bun run ios`.

## Camera sources

Choose a separate eye source and scene source. The app supports:

- Built-in front and back cameras exposed by the device camera API.
- UVC USB cameras on Android devices with USB-host support. Attach a camera
  directly or through a powered USB hub, then grant the per-device Android USB
  permission. A device appears as live only after the app opens a supported
  format and receives frames.
- External UVC cameras exposed by AVFoundation on compatible iPads running
  iPadOS 17 or newer. iPhone UVC support is not assumed.
- A manually entered **MJPEG / video stream URL**, such as
  `http://192.168.1.20:81/stream`. Enter an HTTP(S) MJPEG URL or a video URL that
  the phone's media decoder can play. RTSP, automatic network discovery, and
  URLs with embedded usernames or passwords are not supported.

Two-camera availability depends on the phone/tablet's simultaneous capture
capabilities. Android reports supported built-in combinations; Apple devices
must expose the pair through `AVCaptureMultiCamSession`. USB hubs also depend on
available power and USB bandwidth. Refresh the source list after attaching or
removing a USB camera.

## Calibration and data

The app includes eye/scene source selection, adjustable eye-region detection,
pupil sample setup, fingertip and printed-marker reference capture, a one-point
estimate, a five-point accuracy check, saved local profiles, live gaze offset,
and camera-delay adjustment. Fingertip and marker samples are accepted only when
the scene and eye frames are fresh and within the configured pairing window.

Recording saves separate eye and scene MP4 files, gaze/pupil rows, detected hand
observations, calibration and validation samples, source metadata, and offsets.
The MP4 files contain the camera images; screen controls and gaze overlays are
not burned into the videos. JSON and CSV exports include measurements and loss
reasons. The heatmap is a dwell-weighted camera-image view, and excludes invalid
samples and intervals longer than 250 ms. Use the share actions to export files
from the app-private recording folder.

Local sessions stop at ten minutes, 18,000 gaze rows, or the configured local
storage limits. Each camera video is bounded to 64 MiB; the combined video limit
is 128 MiB. Keep the app in the foreground during calibration and recording;
camera resources are released when it enters the background.

## Platform and verification notes

- Android native: Camera2 built-in sources, USB-host/UVC discovery and capture,
  Android MediaPipe hand landmarks, pupil-region processing, MJPEG/video URL
  preview, and local MP4 encoding.
- iOS/iPadOS native code uses AVFoundation, Vision hand-pose observations,
  Core Image marker processing, AVPlayer/URLSession stream sources, and
  AVAssetWriter MP4 encoding. Xcode 27.2 and the iOS 27.2 SDK are installed on
  the current host. `xcode-select` points to Command Line Tools, so use
  `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` for local builds.
- Pupil detection is a native dark-ellipse heuristic; it is not the web app's
  OpenCV eye-model implementation. Marker detection is an on-device contrast
  detector for the printed nested-circle marker. Validate accuracy with the
  independent check on the intended camera mount before using recorded gaze as
  valid data.
- Physical USB cameras, hubs, and simultaneous-camera combinations must be
  verified on the target hardware; simulator builds cannot confirm them.

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for native USB and vision
licenses.
