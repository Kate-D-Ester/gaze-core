# GazeCore Scene Mobile

An Expo development-build app for the scene-camera eye-tracking flow. It keeps
calibration profiles, gaze rows, hand observations, and camera recordings on the
device. The existing web app and backend are not used by this mobile workflow.

## Setup

Use Expo SDK 58 with Bun 1.4.4 or newer and Node 22.13 or newer. Expo Go cannot
run this app: it includes native camera, USB UVC, vision, and video encoding
modules. A matching Expo SDK version does not add those modules to Expo Go.
Install the GazeCore Scene development build once, then use that app to open the
Metro QR code for JavaScript updates.

For the first launch, install and build the native development app:

```sh
bun install
bun run android --device
```

Select the target emulator or phone. This builds and installs GazeCore Scene,
which includes the native camera and USB UVC module. Open **GazeCore Scene** on
the device. In the Expo terminal, keep the development build selected; if it
prints `Switching to --go` or says the QR opens in Expo Go, restart with
`bun run dev` and open the QR from GazeCore Scene.

### Install on a physical Android phone

The phone must be visible to Android Debug Bridge before it can be selected.
Connect it by USB, enable **Developer options → USB debugging**, unlock it, and
accept the authorization prompt. Check the connection from the mobile app
folder:

```sh
adb devices -l
bun run android --device
```

The phone should appear with the state `device`. Select the phone by its model
name. If only `Medium_Phone_API_37.0` appears, the build will install on the
emulator; it has not been installed on the phone. After installation, start
Metro with `bun run dev` and open its QR code from **GazeCore Scene**, not Expo
Go.

For later JavaScript changes, start Metro with `bun run dev` and open the
installed GazeCore Scene development app. Rebuild with `bun run android --device`
after changing native code, native configuration, or the Expo SDK. The local
camera module is under `modules/camera-runtime/`; rerun prebuild after changing
its native configuration. `bun run typecheck` and `bun run lint` check the app.

On macOS, if Expo cannot find `simctl` because `xcode-select` points to Command
Line Tools, pass the full Xcode directory when starting Expo or building iOS:

```sh
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer bun run dev
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer bun run ios
```

For an iOS first build, run `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer bun run ios`.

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
- Pupil detection uses the shared OpenCV tracker bundled in the mobile app.
  Marker detection is an on-device contrast detector for the printed nested-circle
  marker. Validate accuracy with the independent check on the intended camera
  mount before using recorded gaze as valid data.
- Physical USB cameras, hubs, and simultaneous-camera combinations must be
  verified on the target hardware; simulator builds cannot confirm them.

See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for native USB and vision
licenses.

## Local pupil benchmark

`bun run scripts/benchmark-eye-tracker.ts /path/to/manifest.json` replays each
video locally through the shared tracker and reports missed, incorrect, and
correct pupil positions, plus processing-time percentiles. It requires `ffmpeg`.
Coordinates and tolerances are pixels in the benchmark's output dimensions;
label only frames whose pupil visibility can be judged. An absent label
(`"visible": false`) measures false positives. For example:

```json
{
  "width": 640, "height": 360, "fps": 5,
  "videos": [{
    "path": "/path/to/eye-video.mov",
    "roi": { "x": 48, "y": 27, "width": 544, "height": 306 },
    "labels": [{ "timeMs": 2000, "visible": true, "x": 160, "y": 250, "tolerancePx": 16 }]
  }]
}
```

Results describe the machine running the benchmark, not phone performance.
Keep private videos and labels outside the repository.
