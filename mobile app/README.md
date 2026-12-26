# GazeCore Scene Mobile

Expo development build for authenticated scene rigs and standalone MJPEG streaming.
Install the workspace dependencies in `../frontend` for the shared OpenCV worker
and server client, and in `../backend` for the contract tests. Use frozen Bun lockfiles.
Set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_SITE_URL` to trusted bare HTTPS origins
before starting Metro or exporting. Never put credentials in these public values.
Local development also accepts HTTP loopback and Android emulator host 10.0.2.2.
Android WebSockets send the API origin. For separate hosts, allow that HTTPS
origin via the backend's `GAZECORE_MOBILE_ORIGIN` or proxy the API through the site.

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

1. Approve Better Auth device sign-in in the browser and return to the app.
   The signed session stays in memory. Leaving Eye tracking clears it locally.
2. Open a saved rig or choose left, right or stereo. Open the 3D assembly guide,
   assign cameras and connect. Keep the same lens, resolution and orientation
   each time. Changing source settings starts a fresh setup.
3. Upload ten or more varied explicit card captures per lens, then four or more
   synchronized Y poses. Enter printed square sizes and measured wire geometry.
   Tap the eye icons for placement help. The server reads these photos in
   memory and stores the fitted rig in PostgreSQL.
4. Remove the stand. Open **3D assembly** on a saved rig to see **Near & far**.
   Look around and lock each fitted eye model. Enter distances before tapping.
   Tap the target in the preview, then hold gaze on the physical dot.
   Tap **Check saved fit** after one or more holds. This leaves the rig unchanged.
   To replace the fit choose **New fit** before recording. With two holds the
   first sets the offset and the second tests it. Enter forward distance
   for each stereo target or a single known working plane with one eye.
   See [near and far checks](../docs/three-camera/README.md#check-near-and-far).
5. Once the check passes, start tracking. The app sends timed numeric eye rays and scene
   dimensions. Only server predictions place the gaze overlay. Backgrounding
   stops gaze streaming. The standalone MJPEG workspace is separate.

## Verification

Run `bun run scripts/build-eye-tracker.ts` before direct Expo exports. Run
`bun run typecheck` to generate declarations from the shared web contract and
check the app. Run `bun run lint` and `bun test scripts`. Rebuild the installed
native app for the in-memory scene card API and full-resolution timestamps.
Verify USB cameras, hubs and simultaneous camera combinations on real hardware.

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
