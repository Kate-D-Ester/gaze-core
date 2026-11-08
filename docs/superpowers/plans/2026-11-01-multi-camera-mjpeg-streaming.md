# Multi-Camera MJPEG Streaming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a five-source-cap MJPEG creator with separate URLs and background-safe Android streaming/eye recording, while preventing the camera workloads from overlapping.

**Architecture:** Add a dedicated source-keyed stream manager and per-source frame channels, coordinated by one native capture owner that arbitrates eye tracking versus MJPEG streaming. Android runs eligible active jobs in a camera foreground service; iOS pauses camera work in the background and resumes with a marked gap. Preserve the existing eye-tracking algorithm and persist gaze data in bounded batches.

**Tech Stack:** Expo SDK 58, React Native, TypeScript, Kotlin, Camera2, custom UVC JNI/libuvc, Swift, AVFoundation, Network framework, Bun.

**Spec:** `docs/superpowers/specs/2026-11-01-multi-camera-mjpeg-streaming-design.md`

## Global Constraints

- Support up to five selected cameras; only report three or more live streams when the device actually opens them.
- Keep one local HTTP server on port 8080 and expose a distinct route per live camera: `/camera/{encodedSourceId}/stream`.
- Android discovery includes built-in Camera2 devices, supported physical lenses, and UVC USB cameras; iOS only lists sources AVFoundation exposes.
- Use a dedicated stream manager; keep it separate from the eye/scene calibration capture pipeline.
- A single native capture owner arbitrates idle, eye tracking, and MJPEG streaming; never allow eye tracking and MJPEG streaming to run together.
- Android starts background jobs while the app is visible, requires camera and notification permission, shows an ongoing notification with Stop, holds only the CPU/Wi-Fi locks required for the active job, and stops when its task is removed from Recents.
- Android keeps capture ownership until Camera2 confirms `onClosed`; a timed-out close remains visibly stopping and is retried before another camera mode can open.
- Android eye recording consumes native Camera2/UVC/MJPEG frames and can detach preview surfaces while recording. Generic MediaPlayer video URLs are rejected for recording because they do not expose background frame callbacks.
- Android streaming and eye-recording continue when the screen is locked; unrecorded calibration preview stops when the app backgrounds.
- iOS capture pauses in the background and resumes in the foreground with an explicit gap; it does not promise an active URL while backgrounded.
- Preserve the current eye-tracking algorithm and recording schema; if the worker fails during Android eye recording, stop and finalize the partial recording.
- Keep the existing 640 × 480/highest reported FPS default per source; allow users to choose other modes reported by that source.
- Do not modify the web app or backend. Do not add or run test suites for this work; typecheck and native build commands are the verification scope.

## Review Focus

- **Unsupported concurrency sets:** start only the supported devices and show per-camera results; manually verify on the Redmi and the available camera set.
- **Aliased physical lenses:** avoid listing or opening the same sensor twice; inspect source discovery and device grouping before a device run.
- **UVC permission loss or detach mid-stream:** close only the detached feed and keep other URLs healthy; manually disconnect one USB camera from a running batch.
- **Android notification denial or screen lock:** require notification permission before background start and keep the accepted job active when locked; verify on a physical Android device.
- **iOS background interruption:** mark the capture gap and restore the retained session on foreground; verify with an iOS device because simulator builds cannot prove camera behavior.

---

### Task 1: Add shared capture-job contracts and native arbitration

**Files:**
- Modify: `mobile app/src/cameras/types.ts`
- Modify: `mobile app/modules/camera-runtime/src/index.ts`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraRuntimeModule.kt`
- Modify: `mobile app/modules/camera-runtime/ios/CameraRuntimeModule.swift`
- Create: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraCaptureHost.kt`
- Create: `mobile app/modules/camera-runtime/ios/AppleCaptureHost.swift`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraRuntimeCoordinator.kt`
- Modify: `mobile app/modules/camera-runtime/ios/AppleCameraRuntime.swift`

**Interfaces:**
- `CaptureJobState` is a discriminated union for `idle`, `eye-tracking` (including `recording` and `sessionId`), or `mjpeg` (including per-source statuses and URLs).
- `MjpegStreamSelection` contains a `CameraSource` and one `CameraMode`.
- `MjpegStreamStatus` contains `sourceId`, `label`, requested/actual mode, `CameraSourceStatus`, route URL, and an optional error.
- `CameraRuntime` adds `getCaptureJob(): Promise<CaptureJobState>`, `startMjpegBatch(selections: MjpegStreamSelection[]): Promise<MjpegStreamStatus[]>`, `stopMjpegBatch(): Promise<void>`, `appendRecordingBatch(sessionId: string, batchJson: string): Promise<void>`, and `loadRecordingSession(sessionId: string): Promise<string | null>`.
- Both native hosts reject a start when a different capture mode owns any camera and publish state changes through `onRuntimeEvent`.

- [x] **Step 1: Define the shared job and multi-source types** in `src/cameras/types.ts`, including per-source requested/actual modes and independent status/error fields.
- [x] **Step 2: Add the new runtime methods** to the TypeScript `CameraRuntime` wrapper and native module definitions; keep the existing eye APIs available.
- [x] **Step 3: Add one capture host per platform** that records the active mode, rejects overlapping starts, serializes Stop/finalize/release, and exposes the current state.
- [x] **Step 4: Route existing eye camera open/close and recording calls through the host** so opening an eye source claims the eye mode and fully closing it releases the mode.
- [x] **Step 5: Run `cd "mobile app" && bun run typecheck`**; resolve all contract mismatches before adding stream managers.

### Task 2: Implement Android multi-source capture and MJPEG routes

**Files:**
- Create: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraStreamManager.kt`
- Create: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/Camera2StreamFeed.kt`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraSourceManager.kt`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/MjpegServer.kt`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraRuntimeModule.kt`
- Modify: `mobile app/modules/droiduvc/src/main/java/com/mikimn/droiduvc/UvcCamera.kt`
- Modify: `mobile app/modules/droiduvc/src/main/java/com/mikimn/droiduvc/UvcNative.kt`
- Modify: `mobile app/modules/droiduvc/src/main/cpp/uvc_camera.cpp`

**Interfaces:**
- `CameraStreamManager.start(selections: List<MjpegStreamSelection>): List<MjpegStreamStatus>` preflights and opens supported sources independently; `stop()` reports whether every Camera2 feed has confirmed closure.
- `MjpegServer.publish(sourceId: String, jpeg: ByteArray)` updates only that camera's bounded latest-frame channel.
- The server returns URLs at `/camera/{encodedSourceId}/stream`; it supports twelve total clients and keeps frame/client state independent per source.
- Camera2 physical lenses sharing a logical device are grouped into a compatible session; separate groups open only when Camera2 reports the combination as concurrent.

- [x] **Step 1: Extend Android discovery** with logical-device grouping, physical lens IDs, and duplicate-sensor filtering; keep UVC sources as independent devices.
- [x] **Step 2: Add headless Camera2 stream feeds** using image outputs without requiring `CameraPreviewView`; configure each selected source at its requested mode and report its negotiated mode.
- [x] **Step 3: Add headless UVC frame delivery** so MJPEG packets can be published without RGB surface conversion; encode YUYV with bounded per-source work.
- [x] **Step 4: Replace the single latest-frame slot** in `MjpegServer.kt` with source-keyed channels and route each URL independently, retaining port 8080 and limiting the listener to twelve clients.
- [x] **Step 5: Implement stream preflight and partial success** in `CameraStreamManager`; unsupported groups receive per-source errors while successful feeds continue.
- [x] **Step 6: Connect the manager to `CameraCaptureHost` and the Expo runtime API**; a batch claims the MJPEG mode before opening resources and releases it only after all feeds/server stop.
- [x] **Step 7: Run `cd "mobile app/android" && ./gradlew :app:assembleDebug`.** Build passed; physical Redmi verification remains in Task 7.

### Task 3: Implement iOS multi-source capture and interruption handling

**Files:**
- Create: `mobile app/modules/camera-runtime/ios/AppleMultiCameraStreamManager.swift`
- Modify: `mobile app/modules/camera-runtime/ios/MjpegServer.swift`
- Modify: `mobile app/modules/camera-runtime/ios/AppleCameraRuntime.swift`
- Modify: `mobile app/modules/camera-runtime/ios/CameraRuntimeModule.swift`

**Interfaces:**
- `AppleMultiCameraStreamManager.start(selections: [[String: Any]], completion:)` reports one independent `MjpegStreamStatus` per source; `stop()` releases its `AVCaptureMultiCamSession` and server.
- Each source publishes a JPEG into the matching route channel in `MjpegServer`.
- The iOS capture host reports active state and interruption/resume events to React Native.

- [x] **Step 1: Generalize the iOS stream server** to per-source routes/channels, the fixed port 8080, and twelve total clients.
- [x] **Step 2: Build multi-source preflight** from AVFoundation discovery and `supportedMultiCamDeviceSets`; reject combinations or formats the device does not advertise.
- [x] **Step 3: Open selected iOS sources** with source-specific output delegates and publish frames to their matching routes; preserve independent status/errors.
- [x] **Step 4: Integrate with `AppleCaptureHost`** so MJPEG and eye capture cannot overlap.
- [x] **Step 5: Handle AVFoundation background interruptions** by pausing capture/serving, recording an interruption marker, and resuming the same job on foreground when supported.
- [x] **Step 6: Run the iOS Simulator Xcode build.** Build passed; physical camera and multi-camera behavior remains a device check in Task 7.

### Task 4: Add Android foreground service and screen-off support

**Files:**
- Create: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraCaptureService.kt`
- Create: `mobile app/modules/camera-runtime/android/src/main/AndroidManifest.xml`
- Modify: `mobile app/plugins/with-camera-runtime.js`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraCaptureHost.kt`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraRuntimeModule.kt`

**Interfaces:**
- `CameraCaptureService` starts only from the visible app after required permissions are granted; it delegates lifecycle to `CameraCaptureHost` and renders a Stop notification action.
- The notification reports `MJPEG · N cameras` or `Eye recording` and sends an explicit stop intent to the host.
- Service removal from Recents stops active capture through `android:stopWithTask="true"`.

- [x] **Step 1: Declare foreground-service, camera, connected-device, notification, and wake-lock permissions/types** in the library manifest/config plugin as required by the source types and supported Android API levels.
- [x] **Step 2: Implement service start/stop actions** and notification state, including a notification-permission check before starting any background job.
- [x] **Step 3: Acquire bounded CPU/Wi-Fi locks** while the service owns a live stream or eye recording; explicit Stop and task removal retry a delayed Camera2 close and keep the foreground service until release is confirmed.
- [x] **Step 4: Keep capture detached from screen/view lifetime**; stream eye/scene frames through native Camera2, UVC, or MJPEG callbacks, detach/rebind preview surfaces during recording, and close unrecorded calibration preview on background.
- [x] **Step 5: Restore active job state when the app resumes** without opening a duplicate camera session or changing the server routes.
- [x] **Step 6: Run `cd "mobile app/android" && ./gradlew :app:assembleDebug`.** Build passed; lock-screen, notification Stop, and Recents checks remain in Task 7.

### Task 5: Persist background eye-recording data and recover session state

**Files:**
- Create: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/RecordingSessionStore.kt`
- Create: `mobile app/modules/camera-runtime/ios/RecordingSessionStore.swift`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraRuntimeCoordinator.kt`
- Modify: `mobile app/modules/camera-runtime/ios/AppleCameraRuntime.swift`
- Modify: `mobile app/modules/camera-runtime/android/src/main/java/expo/modules/cameraruntime/CameraRuntimeModule.kt`
- Modify: `mobile app/modules/camera-runtime/ios/CameraRuntimeModule.swift`
- Modify: `mobile app/src/app/SceneApp.tsx`
- Modify: `mobile app/src/domain/scene/session.ts`
- Modify: `mobile app/src/domain/scene/export.ts`

**Interfaces:**
- `RecordingSessionStore.begin(sessionId: String, metadataJson: String)`, `append(sessionId: String, batchJson: String)`, `load(sessionId: String)`, and `finish(sessionId: String, finalMetadataJson: String)` persist a manifest and bounded JSONL observation batches in app-private storage.
- `SceneApp` batches gaze and hand observations to `appendRecordingBatch`; the existing `TrackingEngine`/WebView worker remains the source of observations.
- When the app returns, the session loader merges persisted rows and native video artifacts into the existing `LocalSession` export model.

- [x] **Step 1: Implement native append-only session storage** with explicit begin/append/load/finalize operations and bounded chunk sizes.
- [x] **Step 2: Add the recorder bridge methods** on Android and iOS and emit finalized/partial session state when Stop, a limit, a camera failure, or worker failure ends a recording.
- [x] **Step 3: Batch gaze/hand rows from `SceneApp.tsx`** instead of relying on a React state array as the durable store; preserve timestamps, calibration metadata, row limits, and JSON/CSV export shape.
- [x] **Step 4: Recover the active or finalized session on app foreground/recreation** and keep the existing hidden tracker worker mounted for the full lifetime of an Android recording job; reject generic MediaPlayer video sources that lack a headless frame callback.
- [x] **Step 5: Stop and finalize an eye recording if the tracker worker fails**; do not continue video-only recording under an eye-recording state.
- [x] **Step 6: Run `cd "mobile app" && bun run typecheck` and native builds.** All passed; exported rows after screen lock remain a Task 7 device check.

### Task 6: Update the MJPEG screen and app navigation for multi-camera jobs

**Files:**
- Modify: `mobile app/src/app/MjpegStreamScreen.tsx`
- Modify: `mobile app/src/app/SceneApp.tsx`
- Modify: `mobile app/src/app/HomeScreen.tsx`
- Modify: `mobile app/App.tsx`
- Modify: `mobile app/src/cameras/types.ts`

**Interfaces:**
- The screen calls `startMjpegBatch(selections)` and displays each returned `MjpegStreamStatus`; per-camera errors are reflected without hiding healthy streams, with one batch Stop action.
- The UI exposes a maximum of five selectable cameras, individual modes, each live URL/copy action, and one batch Stop action.
- App navigation asks the native capture host for the current mode and cannot silently mount a competing camera workflow.

- [x] **Step 1: Replace the single-camera picker** with a compact multi-select list capped at five and show the actual selected/live count.
- [x] **Step 2: Add independent resolution/FPS selectors and URL/status cards** for each selected source, using only reported modes and preserving each camera's live/error state; do not add a five-preview grid.
- [x] **Step 3: Start and stop the batch through the shared capture API**; render per-source URL `/camera/{encodedSourceId}/stream` and keep healthy source cards visible if another source fails.
- [x] **Step 4: Restore the active stream batch or eye recording on return** and prevent route changes from calling `close()` on a background-service-owned job.
- [x] **Step 5: Enforce explicit Stop-before-switch UI** between eye tracking and MJPEG; keep multiple streams valid within the MJPEG mode, but never overlap either with eye tracking.
- [x] **Step 6: Run `cd "mobile app" && bun run typecheck`, `cd "mobile app/android" && ./gradlew :app:assembleDebug`, and the iOS simulator build from Task 3.** All passed. No physical phone was installed.

### Task 7: Final build and manual acceptance

**Files:**
- Modify as needed: Android/iOS native modules, TypeScript runtime contracts, and mobile screens from Tasks 1–6.

- [x] **Step 1: Run `cd "mobile app" && bun run typecheck`.** Passed.
- [x] **Step 2: Run Android `:app:assembleDebug` and the iOS simulator `xcodebuild` command.** Both passed.
- [ ] **Step 3: On supported Android hardware, check three-source operation first, then five if the phone advertises/opens that set; confirm each route independently serves frames.**
- [ ] **Step 4: Manually verify screen-off continuation, notification Stop, Recents swipe, and mutual exclusion for both streaming and eye recording.**
- [ ] **Step 5: On a physical iOS device, verify background pause, marked interruption gap, and foreground resume for an exposed supported camera set.**
- [x] **Step 6: Report device coverage accurately.** No physical device combinations or stream counts were tested in this implementation pass; the simulator builds verify compilation only.
