# Multi-camera MJPEG streaming design

## Intent

Expand the GazeCore mobile app's MJPEG creator from one camera to a batch of up to five cameras, with an independently usable MJPEG URL for each live camera. The user wants at least three simultaneous streams where the phone and attached cameras support them. This makes the phone a practical multi-camera source for the existing GazeCore web workflow.

The creator must report real device capability. A selection limit of five is an app limit, not a promise that every Android phone or iPhone can run five cameras. Android will combine UVC cameras with Camera2 cameras and exposed physical lenses where the hardware supports the requested sessions. iOS will use only the camera combinations AVFoundation reports as supported. The UVC path remains Android-specific unless iOS exposes an attached camera as a usable AVFoundation device.

## Goals

- Select and start up to five cameras together in the MJPEG creator.
- Return one stable, source-specific stream URL per camera, using the existing fixed port 8080.
- Show each source's selected mode, live/error status, and copyable URL independently.
- Read supported modes for each camera and allow its resolution and frame rate to be configured.
- Keep healthy streams running if another selected source fails, with an actionable per-camera status.
- Bound frame buffering and JPEG work per camera so one slow encoder or viewer does not block other streams.
- On Android, keep an active MJPEG batch or eye-tracking recording alive after the app is backgrounded or the screen locks, with a persistent notification identifying the active job and a Stop action.
- Enforce one camera workload at a time: eye tracking/calibration and MJPEG streaming cannot own cameras simultaneously.
- Preserve the eye-tracking calibration pipeline, its two roles, recordings, and algorithms.
- Use five as the target and attempt three or more when the selected hardware combination permits it.

## Non-goals

- Guarantee five simultaneous cameras on every handset.
- Guarantee uninterrupted iOS camera capture while the app is backgrounded; iOS will pause capture and resume it when the app returns to the foreground.
- Change the web app, backend, eye-tracking calibration flow, or gaze algorithms.
- Add a cloud relay, authentication, synchronized capture, audio, or video recording to the MJPEG creator.
- Replace the Expo/React Native UI with Sightline's Compose UI or add unrelated Sightline services.

## Current implementation

The GazeCore creator selects one source, opens it in the `scene` role, starts one MJPEG server, and publishes every frame into that server's single latest-frame slot. Its URL ends in `/stream`. The native runtime's capture maps and preview views are keyed by the fixed `eye` and `scene` roles.

The Android and iOS camera modules currently close their capture runtime when the app enters the background. Camera video writers are native, but gaze rows and hand observations are appended in `SceneApp.tsx` from eye/scene events and held in React state until export. The background recording path must preserve the existing tracker algorithm while making capture ownership, session state, and data persistence survive screen backgrounding. Camera-preview views must not be required for an active background job.

The Sightline mobile app in the supplied repository provides a close Android reference. Its `PhoneCameraCatalog` exposes readable physical lenses behind logical Camera2 devices, `PhoneCameraEngine` opens supported device groups before configuring concurrent sessions, `UsbCameraEngine` manages multiple UVC sessions and sequential USB permission prompts, and `FrameHub`/`MjpegServer` maintain an independent latest-frame channel and URL for each source. Sightline caps selection at five, but documents that actual concurrency depends on the handset, USB hub, bandwidth, power, and thermal limits.

Android's `CameraManager.getConcurrentCameraIds()` reports guaranteed concurrent Camera2 device combinations, and Android 11+ can validate the actual session configurations before opening them. Physical lenses behind a logical camera need a shared session and physical output IDs. ([Android concurrent camera API](https://developer.android.com/reference/android/hardware/camera2/CameraManager#getConcurrentCameraIds()), [Android multi-camera API](https://developer.android.com/media/camera/camera2/multi-camera))

The current iOS implementation checks pairs using `AVCaptureMultiCamSession` and `supportedMultiCamDeviceSets`; the batch API must generalize the check to the selected set and reject unsupported combinations before capture. ([AVCaptureMultiCamSession](https://developer.apple.com/documentation/avfoundation/avcapturemulticamsession))

## Approaches considered

### 1. Expand the existing eye/scene coordinator

Replace the fixed role keys with arbitrary sources and extend the existing role coordinator to own the creator's camera batch and URLs. This reuses more current capture code, but couples stream-only operation to calibration previews, observations, and recording lifecycle, increasing regression risk in the eye workflow.

### 2. Add a dedicated source-keyed stream manager — selected

Add a multi-stream manager and per-source frame hub inside the existing native Expo camera module. It will use the existing UVC transport, adapt Sightline's Camera2 grouping and per-source cleanup, and leave calibration's role-based coordinator intact. A single HTTP server will route each source to its own channel. This follows the chosen architecture and limits changes to the creator and native streaming APIs.

## User decisions

- Platform scope: Android and iOS where each platform reports the required camera combination as supported.
- Architecture: a dedicated multi-stream manager, separate from the eye/scene calibration coordinator.
- Capacity target: five selected cameras, with three as the requested minimum when supported by the hardware.

## Proposed behavior

### Camera selection and configuration

- The creator lists available camera sources and permits selecting up to five.
- Android discovery includes public Camera2 devices, readable physical lenses behind logical cameras, and UVC USB cameras. Sources sharing hardware are identified so the same sensor cannot be selected twice.
- iOS discovery lists the capture devices exposed by AVFoundation. Its USB support is limited to devices the OS exposes to the app.
- Each selected source has its own resolution and frame-rate selection, populated from that source's supported modes. A safe initial setting is 640 × 480 with the highest reported rate at that size; users can choose other supported combinations per source.
- When multiple physical lenses share one logical Camera2 device, their configured outputs must use a compatible common mode. iOS modes must be supported for multi-camera capture, not only for single-camera capture.
- Start performs platform preflight checks. Android validates Camera2 device sets and actual session configurations, then opens all concurrent Camera2 devices before configuring sessions. UVC permissions are requested one device at a time. iOS verifies the selected set against supported multi-camera device sets and the session's input/output and hardware budgets.
- The native module remains the exclusive owner of camera sessions. Starting the creator closes the calibration coordinator first; returning to calibration stops the stream manager first. Android replacement opens wait for prior Camera2 `onClosed` callbacks to avoid the camera-resource race already fixed for single-camera reconnects.
- A selected source that cannot open or produce frames receives its own error and is stopped without tearing down successful sources. The screen reports how many streams became live. It does not claim that a device meets the three-stream target if fewer than three actually start.
- Stop closes all creator streams and the server. Switching back to calibration releases creator-owned camera resources before calibration opens its two roles.

### Stream routes and frame handling

- Keep one listener on port 8080 and add a source-keyed route: `/camera/{encodedSourceId}/stream`.
- Maintain a separate latest-JPEG channel, frame counter, client tracking, and watchdog per source. A slow client consumes bounded resources and cannot stall another channel.
- Support at least twelve concurrent HTTP clients across the listener, enough for five receivers plus a few status/dashboard connections. Reject excess clients cleanly.
- On Android, use bounded per-source frame conversion/encoding work. Camera2 physical outputs share a session per logical camera group; separate Camera2 groups are opened only when the OS advertises the combination. UVC cameras keep independent sessions and permission state.
- UVC MJPEG packets should pass through as JPEG without RGB preview conversion or re-encoding. UVC YUYV frames are encoded to JPEG using bounded work. Camera2 capture uses image outputs without rendering a local preview for every source.
- On iOS, use a multi-camera capture session only for a supported device set. Camera output callbacks publish to the matching source channel.
- Existing camera IDs are encoded in URL paths and are stable only while the device's source enumeration remains stable. The port stays fixed; the phone's local IP may still change between Wi-Fi networks or DHCP leases.

### Background capture and exclusive ownership

- Add one app-wide native capture owner with three states: idle, eye tracking, or MJPEG streaming. It owns all open camera resources and rejects a start request while another state is active. Switching features requires an explicit Stop, then finalization/release, then a separate Start; it never silently overlaps the two workloads.
- On Android, run the active job in a camera foreground service started while the app is visible and camera permission is granted. Request notification permission before starting a background job; if it is denied, explain that the job cannot start until the ongoing notification can be shown. Show that notification with the active feature and stream count/session, plus a Stop action. Keep camera capture, the MJPEG listener, and recording writers independent of the React screen and preview surfaces. Stop and finalize on the in-app or notification Stop action, USB/camera failure, or removal of the task from Recents (`stopWithTask`). Do not automatically restart a job after process death.
- When GazeCore returns to the foreground, reconnect the UI to the service's actual active state, elapsed time, stream URLs, errors, and recording artifacts instead of creating a second camera runtime.
- Eye-tracking recording must continue collecting the current gaze/scene records and video after backgrounding. Its session data needs durable, bounded writes and recovery/finalization on explicit stop or service shutdown; a React state array alone is not a background recording store. Preserve the current gaze algorithm and recording schema.
- Keep the existing gaze algorithm running in its long-lived hidden WebView worker while an Android foreground job is active; do not port or fork the algorithm as part of this change. Persist observation batches through the native owner so the UI can detach and recover the active or finalized session. If the tracker worker fails, stop eye recording and finalize the partial session instead of silently recording video without gaze rows. Unrecorded calibration/live preview is not a background job and closes when the app backgrounds.
- Android eye recording uses headless Camera2 image outputs, UVC frame callbacks, or MJPEG URL frame callbacks for gaze and video input. Generic MediaPlayer video URLs do not expose decoded background frames and are refused for recording. Preview surfaces detach while backgrounded and are rebound on foreground; if a source does not resume frames, finalize recording and release the camera owner.
- For screen-off Android operation, the service holds only the CPU wake lock and Wi-Fi lock needed by its active camera job, and releases both on every stop/error path. The persistent notification continues to show either the active MJPEG camera count or eye-recording state and exposes Stop.
- On iOS, follow AVFoundation's background interruption: suspend camera capture and serving while backgrounded, retain the active mode/session, and resume when the app becomes active. Record an explicit gap/interruption marker; do not claim frames or gaze samples were captured during that interval. iOS does not show an Android-style ongoing foreground-service notification.
- The native owner applies the same exclusion to calibration camera use, eye-tracking recording, and the MJPEG creator. A failed stop/finalize prevents the next mode from acquiring cameras until the runtime confirms resources are released.

### Creator UI

- Keep the existing GazeCore screen styling and controls.
- Change camera selection from a single choice to a multi-select list with a visible 0–5 count.
- Show each selected camera in a compact row/card with its mode controls, live/error status, URL, and copy action. Do not render five decoded local previews in the initial version, because doing so adds avoidable decode work on the phone that is already capturing and encoding the streams.
- Keep a single Start/Stop control for the batch and a concise live count. Unsupported combinations and camera-specific errors remain attached to the affected source.

## Constraints and risks

- Android's advertised concurrent sets cover Camera2 devices, not UVC host-controller bandwidth or hub power. Three or five USB streams may still exceed the phone's USB bandwidth, power budget, encoder throughput, or thermal budget.
- Android foreground camera services must be started while the app is visible and have the required service type/permissions. ([Foreground service types](https://developer.android.com/develop/background-work/services/fgs/service-types), [background-start restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)) The service uses `stopWithTask` so removing GazeCore from Recents stops it. ([Service manifest element](https://developer.android.com/guide/topics/manifest/service-element?hl=en)) Battery, thermal, user stop, and operating-system resource policy can still interrupt a service.
- Android's Camera2 APIs do not guarantee extra combinations beyond the platform-reported sets; physical lens support and format combinations vary by manufacturer and Android version.
- The existing UVC renderer converts each frame to RGB for an on-device surface before forwarding it. The multi-stream path needs an optional headless callback mode so five UVC feeds do not pay that preview conversion cost.
- iOS multi-camera support is device-specific and may support fewer than three devices. The app must show that limit instead of implying a universal count.
- iOS interrupts camera use when the app backgrounds, so its MJPEG URLs pause and video/gaze recording contains a marked gap until capture resumes in the foreground. ([AVCaptureSession interruption reason](https://developer.apple.com/documentation/avfoundation/avcapturesession/interruptionreason/videodevicenotavailableinbackground)) It cannot match Android's background continuation behavior.
- High resolution and high frame rate across five inputs can produce heat, dropped frames, and network congestion. Per-camera modes and bounded queues reduce avoidable pressure but cannot add hardware capacity.
- URLs remain local-network URLs. Fixed port 8080 avoids random port changes; stable use on one Wi-Fi requires a stable phone IP such as a router DHCP reservation.
- The phone model and exact USB hub/camera combination used for acceptance must be checked on physical hardware; simulator builds cannot establish camera concurrency.

## Acceptance checks

- Android and iOS simulator builds compile with the new native API and creator screen.
- Android discovery can list phone devices, readable physical lenses, and attached UVC sources without duplicate aliases.
- The creator can select up to five sources and presents a distinct path for every source that reaches live state.
- A supported Android Camera2 set is opened using the required open-all-before-configure ordering; unsupported sets fail with an explanation.
- iOS only offers a batch when the selected set is advertised by AVFoundation and the session can add its inputs/outputs.
- A camera failure does not close other live channels; Stop releases every source and makes the fixed port available for another start.
- While an Android stream is active, pressing Home or locking the screen leaves its URLs serving and shows an ongoing notification with the live camera count; notification Stop and Recents swipe both release all streams. Returning to the app reflects the same live batch.
- While Android eye recording is active, pressing Home or locking the screen continues gaze rows and video writes; Stop finalizes all data, and Recents swipe stops the service cleanly. Returning to the app can recover the active/finalized session state.
- Starting MJPEG streaming while an eye-tracking camera session is active, or starting eye tracking while the stream manager is active, is rejected until the current job is stopped and finalized.
- On iOS, backgrounding pauses capture/recording and marks the gap; foregrounding resumes the retained session when AVFoundation allows it.
- Validate 3- and 5-camera batches on physical Android hardware where available, starting with 640 × 480 and increasing modes while checking sustained frames and phone heat. iOS physical validation is limited to the device's advertised multi-camera set.

## Hardware validation assumptions

- Primary Android target: Kate's Redmi Note 8, with the built-in camera and the previously detected Sonix CNF9055 and Chicony HP HD Webcam [Fixed] UVC sources. The first target is one built-in plus both UVC sources (three feeds), subject to the hub's power and bandwidth.
- Five-feed validation can use the friend's handset that was reported to work, but its model and attached camera set are not yet known. Runtime capability checks remain authoritative; the app must not encode the friend's result as a device-wide promise.
- iOS simulator builds validate compilation only. Physical iPhone/iPad behavior is validated against the exact supported set reported by that device when one is available.
