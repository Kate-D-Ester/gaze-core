# GazeCore Scene Camera Mobile App Design

## Intent

Build a standalone React Native Expo app in `mobile app/` that reproduces the
existing scene-camera eye-tracking workflow on Android and iOS mobile devices. It
must acquire eye and scene frames from built-in cameras, Android UVC cameras
connected over USB (including through a hub), UVC cameras on compatible iPads, and
supported network streams; run the existing scene calibration workflow on-device;
and keep measurements and recordings local.

The existing web scene-camera route and backend behavior stay unchanged. The only
web change is the requested user-facing label/helper copy for the existing HTTP(S)
stream source. This mobile project is a separate implementation that uses the
current web feature as its behavioral reference.

## User and primary task

The user mounts an eye-facing camera and an outward-facing scene camera together,
connects one source for each role, completes eye setup and scene calibration, then
uses and records live scene gaze. The scene preview is the primary surface; eye
tracking evidence, camera connection health, and calibration progress stay visible
without obscuring it.

## Goals

- Provide only the scene-camera eye-tracking workflow, including eye source setup,
  eye-region adjustment, manual and automatic eye-model setup, scene-source setup,
  hand/finger calibration, marker calibration, one-point estimation, independent
  validation, live gaze, delay/offset controls, saved scene profiles, recording,
  data exports, and heatmaps.
- Offer front and back phone/tablet cameras, Android UVC USB cameras, UVC cameras
  on compatible iPads, and the same HTTP(S) MJPEG or directly playable HTTP(S)
  video sources accepted by the web implementation.
- Label the URL source in both apps **MJPEG / video stream URL**, with helper text
  that explains it accepts an HTTP(S) MJPEG or platform-playable video URL. In the
  web app this is a copy-only change; its source handling stays unchanged.
- Allow eye and scene roles to use different supported source types. Detect and
  report duplicate-device selection, USB permission denial, disconnects, stream
  stalls, and unsupported simultaneous-camera combinations.
- Record actual eye and scene video, tracking coordinates/validity, calibration
  metadata, and the camera-image heatmap to device storage. Keep the web app's
  local-only behavior and existing limits.
- Adapt the dark GazeCore camera workspace to portrait and landscape layouts:
  preserve its near-black preview surfaces, restrained mint accent, clear stage
  progress, visible source/eye/hand status, and focused capture actions.

## Non-goals

- Changing, deleting, or redirecting the backend, route, API, or existing web
  behavior.
- Changing web functionality beyond the specifically requested user-facing label
  and helper copy for the existing HTTP(S) stream source.
- Adding screen calibration, remote eye tracking, head tracking, or unrelated
  GazeCore tools to the mobile app.
- Cloud processing or cloud storage.
- Claiming that calibration is depth-independent or that camera-image heatmaps
  track physical objects while the headset moves.
- Supporting arbitrary network protocols or cameras that expose no stream. The
  network-source contract follows the existing app: HTTP(S) MJPEG and HTTP(S)
  video URLs playable by the platform media decoder; RTSP and credential-bearing
  URLs remain unsupported.

## Constraints and evidence

- The app must use React Native Expo. Expo Go is insufficient because USB UVC and
  native image processing require custom native modules and a development build.
- Expo Camera documents one active camera preview at a time. The app therefore
  needs a camera-source layer that owns both roles and processes frames natively;
  standard Expo Camera components alone cannot provide the required dual-source
  pipeline.
- Android USB host support depends on the phone hardware. The app must check host
  support at runtime, request access for attached devices, listen for attach/detach,
  and show a clear explanation when a phone or hub cannot supply the requested
  cameras.
- Android built-in concurrent camera combinations are device-specific. Query
  capabilities before opening both built-in cameras and preserve a useful
  single-camera or mixed-source setup when a pair is unavailable.
- The existing web eye tracker uses a worker-based OpenCV.js pipeline and MediaPipe
  web hand tracking. Those browser workers and canvas APIs cannot be reused as-is
  in React Native. The mobile implementation needs native frame acquisition and
  native eye/hand/marker inference adapters, while calibration/session math should
  be ported as focused TypeScript modules where it is platform-independent.
- UVC USB cameras are supported by Android host stacks on compatible devices. On
  Apple platforms, system UVC camera discovery is available on compatible iPads
  running iPadOS 17 or later; generic UVC on iPhone is not assumed.
- At design review, the installed Bun version was 1.3.14. The current toolchain
  check confirms Bun 1.4.4, Xcode 27.2 with the iOS 27.2 SDK, and Android
  SDK/platform-tools. `xcode-select` points to Command Line Tools, so native iOS
  builds use `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`.

## Approaches

### Recommended: Expo development build with native camera and inference modules

Keep the app UI, workflow state, calibration/session logic, exports, and profile
management in TypeScript/React Native. Add local Expo native modules for platform
camera discovery, previews, concurrent streams, frame timestamps, USB permission
and UVC capture, native eye/hand/marker inference, and native video recording.
Android uses CameraX/Camera2 for phone cameras and a pinned, license-reviewed UVC
engine behind an app-owned adapter. iOS/iPadOS uses AVFoundation for built-in
cameras; compatible iPads use AVFoundation external UVC discovery. iPhone UVC is
not assumed. Native runtime capability checks determine which camera pairs can be
opened. Android checks CameraX/Camera2 concurrent combinations; Apple devices
check `AVCaptureMultiCamSession` support and supported device sets.

This respects the Expo requirement and keeps high-rate pixel work off the JS bridge.
It has the most native integration work but is the only option considered that can
meet the stated Expo, dual-camera, and generic UVC requirements together.

### Expo Go with JavaScript camera handling

This has the smallest initial setup, but Expo Go cannot include the custom UVC
implementation, and the standard camera component only allows one active preview.
It does not meet the required two-camera UVC workflow.

### Fully native Android application

This provides direct control over Android USB, CameraX/Camera2, OpenCV, MediaPipe,
and recording. It avoids the Expo-to-native adapter layer but does not follow the
requested Expo/React Native stack and would make later iOS/iPadOS support a
separate application.

## Functional design

### Camera sources

Each role (eye and scene) has its own source selector for built-in front/back,
attached UVC where the platform exposes it, and HTTP(S) network sources. UVC
entries show a stable display name,
supported sizes/rates after opening the device, permission state, and disconnect
state. USB attach/detach refreshes the choices. Hub use is supported through the
host USB API, subject to the device's power and bandwidth limits. No camera frame
is transferred as a full-resolution JS event; native processors consume frames and
emit bounded measurement objects with monotonic timestamps.

#### Detection path

- **Android built-in cameras:** enumerate with CameraX/Camera2, label front- and
  back-facing devices, then query the device-reported concurrent configurations
  before opening a pair.
- **Android USB cameras:** check `FEATURE_USB_HOST`, enumerate attached devices
  through `UsbManager.getDeviceList()`, and observe attach/detach events. Inspect
  interfaces/descriptors for the USB Video Class (video class `0x0E`, with Video
  Control and Video Streaming interfaces); do not rely only on device name or a
  vendor/product allowlist. Composite devices and vendor descriptor quirks need
  descriptor-aware handling, with explicit unsupported-device feedback when the
  UVC engine cannot parse or open them. Request Android camera permission and the
  per-device USB permission before opening a source. The USB permission is temporary
  and must be requested again after disconnect.
- **UVC stream start:** USB enumeration only says a device is attached and appears
  to be a UVC device. A native UVC engine must claim its USB interfaces, negotiate
  a supported format, resolution, and frame interval, then receive and decode
  frames. Only after that succeeds is the camera marked live. The app-owned native
  module will wrap the UVC engine and report attach, permission, mode, live, stall,
  and detach states to React Native.
- **iOS/iPadOS cameras:** use AVFoundation device discovery. On compatible iPads
  running iPadOS 17 or later, discover external UVC cameras through the system
  external-device type; iPhone support is built-in cameras only. Check
  `AVCaptureMultiCamSession` and supported device sets before opening simultaneous
  streams.
- **Network cameras:** the existing web workflow does not scan the LAN. It asks
  the user for an HTTP(S) stream URL, then connects directly and classifies the
  response as MJPEG or a platform-playable video stream. Preserve reconnect and
  timeout behavior. RTSP, credential-bearing URLs, and automatic ONVIF/mDNS network
  discovery are outside this replica's current scope. Present this source in the
  web and mobile UIs as **MJPEG / video stream URL**; the web change is label and
  helper copy only.

Detection therefore has three distinct outcomes in the UI: a device is visible,
permission is granted and a mode can be opened, and fresh frames are actually live.
The source can then be assigned to either the eye or scene role. The eye stream feeds
the pupil detector; the scene stream feeds hand/marker detection and scene recording.
Timestamped results are paired for calibration and gaze mapping.

The source manager prevents the same physical camera from being selected for both
roles. Before opening a pair it checks platform/device capability. It reports the
actual pair limitation and offers a compatible source change rather than silently
closing a stream. Network sources preserve the web app's HTTP(S), MJPEG/video,
reconnect, timeout, and stale-frame behavior. Android and iOS support built-in and
network sources; UVC availability is Android USB-host hardware or compatible iPad
hardware on iPadOS 17+.

### Eye setup and tracking

The app reproduces the current web setup stages for camera, eye region, eye model,
scene camera, calibration, and live scene gaze. It preserves both manual and
automatic eye-model formats, pupil evidence and reacquisition states, model lock,
camera transforms, and the scene calibration's eye readiness gates. Frame formats
and calibration thresholds should match the current implementation unless a native
camera format requires an explicitly documented conversion.

### Scene calibration and live gaze

Port the existing TypeScript scene pairing, quality gates, stable-hold collector,
calibration fits, profile validation, live mapping, trace, and recovery behaviors.
Keep the three existing calibration choices: physical fingertip, printable marker,
and one-point estimate. Preserve nine-region hand/marker coverage, five fresh
accuracy holds, current accuracy labels, saved local scene profiles, relative
camera-delay adjustment, live X/Y pixel offset, and stale/loss suppression.

The app must keep camera-image coordinates in native scene pixels, mark predictions
outside calibration coverage as extrapolated, and never clamp out-of-frame
measurements to the edge.

### Recording and exports

Store recordings and exports locally. Reproduce the web flow's scene video, eye
video, session JSON/CSV, calibration/profile metadata, hand/reference observations,
validity/loss reasons, timestamps, and dwell-weighted camera-image heatmap. Preserve
the existing cap of 10 minutes or 128 MiB, stop cleanly at either limit, retain
completed/partial artifacts on camera failure, and show unsupported codec or file
permission errors without losing available coordinate exports.

The coordinate CSV includes elapsed session milliseconds, monotonic eye/scene
timestamps and frame IDs, confidence, normalized and scene-pixel coordinates,
validity, loss reason, extrapolation, estimate quality, and unverified-preview
status. Session JSON includes calibration pairs/holds, independent validation and
its offset, the applied gaze offset, camera/settings/model metadata, network delay,
time origin, video start offsets, gaze measurements, and image/world hand landmarks.
Each video is capped at 64 MiB, with 18,000 gaze rows and 18,000 hand observations
per session. Videos retain the web app's annotated scene and eye views; the heatmap
uses the raw scene image, excludes invalid/out-of-frame intervals and gaps over
250 ms, and is labeled as camera-image density.

### Mobile interface

Use a six-stage setup with visible progress and accessible back/continue controls.
In portrait, keep the unmirrored scene preview dominant, put the eye preview in a
compact secondary tile, and place step-specific controls in a scrollable lower
panel. In landscape, use a scene-first preview area with a compact eye preview and
control column. Include permission, loading, no-source, reconnecting, stale/lost
tracking, calibration progress, pass/fail, recording, export, and retry states.
Use the existing GazeCore dark visual language and concise status copy; do not add
generic camera/gallery functions.

## Data and privacy

All eye frames, scene frames, calibration samples, profile files, gaze logs, and
recordings remain on the device. Any frame sent to the React Native UI is a rendered
preview; raw pixel processing remains native. Network sources connect directly to
the entered camera URL and are not proxied through the GazeCore backend.

## Acceptance and verification

- Expo project lives under the exact repo path `mobile app/` and can be started and
  built with Bun/Expo development-build scripts.
- The backend and web behavior are unchanged; only the existing web source label
  and helper copy change to **MJPEG / video stream URL**.
- Source discovery covers built-in front/back, attachable UVC devices, and supported
  HTTP(S) network streams on Android and iOS/iPadOS. UVC discovery covers Android
  USB-host devices and compatible iPads running iPadOS 17 or later. Each source can
  occupy either role; different source classes can be paired when the hardware
  allows it. No fixed hardware model matrix is assumed; support is determined from
  runtime capability data, and physical compatibility is reported only after
  testing on actual devices/cameras/hubs.
- Camera permission, USB permission, camera attach/detach, late connection replies,
  duplicate sources, unsupported pairings, network stalls, and app backgrounding
  all have explicit recoverable UI states and resource cleanup.
- Eye setup, all three calibration methods, independent accuracy check, live gaze,
  local profiles, recordings, data exports, and heatmap match existing web behavior.
- Type checking, lint, production/native build, and screen-state inspection are
  completed. Do not claim physical camera compatibility or gaze accuracy without
  actual device testing. Test coverage is not added as part of this design unless
  separately requested.

## Primary references

- Expo custom native code and development builds:
  https://docs.expo.dev/workflow/customizing/
- Expo Camera API and its single-active-preview limitation:
  https://docs.expo.dev/versions/latest/sdk/camera/
- Android USB host support and hardware dependency:
  https://developer.android.com/develop/connectivity/usb
- Android USB device enumeration and per-device permission API:
  https://developer.android.com/reference/android/hardware/usb/UsbManager
- Android USB video class constant:
  https://developer.android.com/reference/android/hardware/usb/UsbConstants
- USB-IF Video Class specifications:
  https://www.usb.org/documents?items_per_page=50&search=Video
- UVC interface subclass constants (Video Control and Video Streaming):
  https://github.com/microsoft/Windows-driver-samples/blob/main/usb/usbview/uvcdesc.h
- Android CameraX concurrent-camera support:
  https://developer.android.com/media/camera/camerax/configuration
- Android UVC engine candidate (Apache-2.0; integration must pin/review a release):
  https://github.com/phunb/android-usb-camera-2
- Apple external UVC camera support on iPad:
  https://developer.apple.com/documentation/avfoundation/avcapturedevice/devicetype-swift.struct/external
- Apple simultaneous camera capability:
  https://developer.apple.com/documentation/avfoundation/avcapturemulticamsession
