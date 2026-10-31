# Scene Camera Mobile App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone Expo scene-camera eye-tracking app under `mobile app/` for Android and iOS, plus a copy-only stream-source label update in the existing web UI.

**Architecture:** React Native owns the six-stage flow, local session state, calibration math, profile storage, and exports. A local Expo native module owns camera discovery, permissions, dual-source capture, native vision, and video recording; TypeScript receives timestamped measurements instead of high-rate raw frames. Network URLs are entered manually and use the current web source contract.

**Tech Stack:** Expo SDK 58 development builds, React Native, TypeScript, Bun, local Expo Modules, Android CameraX/Camera2 and UVC engine, iOS AVFoundation, native OpenCV/MediaPipe processing, platform media encoders.

**Spec:** `docs/superpowers/specs/2026-10-31-scene-camera-mobile-app-design.md` (approved 2026-10-31).

## Global Constraints

- Create the app in the exact directory `mobile app/`; use package name `gazecore-scene-mobile`.
- Support Android and iOS built-in cameras and HTTP(S) MJPEG/playable video URLs; UVC is supported on Android USB-host devices and compatible iPads running iPadOS 17+.
- Keep the backend unchanged. In the existing web app, change only user-facing stream-source labels/helper copy to `MJPEG / video stream URL`; keep source handling unchanged.
- Keep raw camera frames in native processing; send measurement objects and rendered previews across the React Native boundary.
- Pin Android USB capture to `io.github.mikimn:droiduvc:0.2.1`; include its Apache notice and document bundled LGPL-2.1-or-later `libusb` obligations for distribution review.
- Keep data and recordings local; preserve 10-minute/128-MiB session limits, 64-MiB per-video limit, 18,000 gaze rows, and 18,000 hand observations.
- Use Bun >=1.4.2 as required by the repo. The current shell reports Bun 1.3.14; resolve the toolchain mismatch before claiming successful app builds.
- Xcode is not installed on this host (`xcode-select -p` points to Command Line Tools), so author iOS code but mark native iOS build verification pending until full Xcode is available.
- Do not add or run tests unless requested. Use type checks, lint, native builds, and rendered workflow inspection for verification.

## Review Focus

- USB attachment without USB-host support, denied permission, or detach during startup must result in a recoverable source state and release the claimed interface.
- Non-UVC or descriptor-quirky devices must not be shown as live until a supported mode opens and fresh frames arrive.
- Built-in/built-in, built-in/UVC, UVC/UVC, and built-in/network pairs must be capability-checked independently; no universal concurrent-camera promise.
- Invalid URL, credentials, non-MJPEG/non-playable responses, connection timeout, and stalled streams must show actionable errors and stop reconnecting after cancellation.
- Pupil loss, hand/marker loss, stale frames, app backgrounding, and source replacement must stop collecting stale samples and finalize available recording data.

## File Map

Under `mobile app/`:

- `package.json`, `app.json`, `tsconfig.json`, `bun.lock`: Expo project and platform build configuration; generate the lockfile with the pinned Bun version.
- `src/app/`: navigation and six-stage workflow shell.
- `src/cameras/`: source contracts, role assignment, network URL validation, connection state.
- `src/domain/eye/`: eye setup, readiness, and measurement contracts adapted from the web implementation.
- `src/domain/scene/`: sample pairing, calibration, validation, profile persistence, session log, exports, heatmap.
- `src/features/`: camera selection, eye setup, scene calibration, live gaze, and recording screens.
- `modules/camera-runtime/`: local Expo module, `android/build.gradle`, Android Kotlin implementations, the iOS podspec, and Swift implementations for native cameras, USB UVC, frame inference, and recording.
- `assets/models/`: pinned hand-landmarker/model assets and license notices.

Existing web files modified only for copy:

- `frontend/apps/web/src/features/eye-tracking/components/camera-source-type.tsx`
- `frontend/apps/web/src/features/eye-tracking/steps/source-controls.tsx`
- `frontend/apps/web/src/screens/eye-tracking-workspace.tsx`
- `frontend/apps/web/src/features/scene-eye-tracking/scene-controls.tsx`
- `frontend/apps/web/src/features/scene-eye-tracking/scene-workspace.tsx`

### Task 1: Expo app scaffold and native module contract

**Files:**
- Create: `mobile app/package.json`, `mobile app/app.json`, `mobile app/tsconfig.json`, `mobile app/babel.config.js`, `mobile app/App.tsx`
- Create: `mobile app/modules/camera-runtime/expo-module.config.json`, `mobile app/modules/camera-runtime/src/index.ts`, `mobile app/src/cameras/types.ts`
- Create: `mobile app/src/theme/tokens.ts`, `mobile app/src/app/SceneApp.tsx`

**Interfaces:**
- `CameraRole = "eye" | "scene"`.
- `CameraSource = { id: string; kind: "builtin" | "uvc" | "stream"; label: string; facing?: "front" | "back"; url?: string; modes?: Array<{ width: number; height: number; fps: number }> }`.
- `CameraRuntimeEvent` is a discriminated union for role-scoped source state, eye observations, scene observations, and recoverable errors; each observation has a monotonic frame ID and timestamp.
- `CameraRuntime.discoverSources(): Promise<CameraSource[]>`.
- `CameraRuntime.requestPermission(sourceId: string): Promise<boolean>`.
- `CameraRuntime.canOpenPair(eye: CameraSource, scene: CameraSource): Promise<{ supported: boolean; reason?: string }>`; it rejects assigning one physical source to both roles.
- `CameraRuntime.openPair(input: { eye: CameraSource; scene: CameraSource }): Promise<void>`; `CameraRuntime.close(): Promise<void>`.
- `CameraRuntime.subscribe(listener: (event: CameraRuntimeEvent) => void): () => void` returns an unsubscribe function; raw full-resolution frames remain native.

- [ ] Create an Expo 58 development-build project with the `gazecore-scene-mobile` package name and scripts for start, Android, iOS, typecheck, lint, and local builds.
- [ ] Register the local Expo module and define `CameraSource`, `CameraRuntimeEvent`, and `CameraRuntime` with the signatures above; network URL creation is a source factory in Task 3.
- [ ] Add a dark GazeCore app shell with portrait and landscape layout roots and no unrelated tracking routes.
- [ ] Run `bun run --cwd "mobile app" typecheck` and `bun run --cwd "mobile app" android --no-bundler` after resolving the Bun version requirement; expected: native app shell builds.

### Task 2: Platform camera discovery, permissions, and dual-source capture

**Files:**
- Create under `mobile app/modules/camera-runtime/android/`: camera enumeration, USB monitor/UVC adapter, CameraX/Camera2 capture, preview view, native source-pair manager.
- Create under `mobile app/modules/camera-runtime/ios/`: AVFoundation discovery/capture, external UVC support, preview view, native source-pair manager.
- Modify: `mobile app/app.json` and local config plugin for camera, USB-host, and iOS privacy declarations.

**Consumes:** Task 1 `CameraSource` and `CameraRuntime` contracts.

**Produces:** `discoverSources`, `requestPermission`, `canOpenPair`, `openPair`, and `close` implementations on Android and iOS.

- [ ] Implement Android built-in enumeration through CameraX/Camera2, including facing and device-reported concurrent combinations.
- [ ] Implement Android USB attach/detach monitoring; inspect USB Video Class interfaces, request camera plus per-device USB permission, and expose UVC modes only after the library opens the device.
- [ ] Pin `io.github.mikimn:droiduvc:0.2.1`; wrap its `UvcCamera` API behind the app-owned adapter so library APIs do not leak into React Native screens.
- [ ] Implement iOS built-in discovery and iPadOS 17+ external-UVC discovery through AVFoundation; gate multi-source capture on `AVCaptureMultiCamSession` and supported device sets.
- [ ] Render native previews for both roles, handle device removal/permission denial/late open responses, and close every camera/interface on replacement or app background.
- [ ] Run Android and iOS native builds; inspect built-in-only and UVC discovery states on available hardware, recording unavailable hardware combinations.

### Task 3: Network stream URL sources

**Files:**
- Create: `mobile app/src/cameras/network/stream-url.ts`, `mobile app/src/cameras/network/connection-state.ts`.
- Modify: `mobile app/modules/camera-runtime/` network decoder adapters for Android and iOS.

**Consumes:** Task 1 camera source contract and Task 2 source-pair manager.

**Produces:** A manually entered `stream` source with `open`, `stop`, freshness, retry, and state reporting consistent with the current web implementation.

- [ ] Add URL validation for HTTP(S), rejecting credentials and unsupported protocols with field-level feedback.
- [ ] Implement MJPEG response parsing and platform-playable HTTP(S) video decoding into native frames.
- [ ] Preserve the current timeout, reconnect, stale-frame, cancellation, and direct-URL behavior; do not add LAN scanning, ONVIF, mDNS discovery, or RTSP.
- [ ] Verify loading, malformed response, permission/network failure, timeout, stall, reconnect, and cancellation states on both platforms.

### Task 4: Native vision runtime and measurement bridge

**Files:**
- Create under `mobile app/modules/camera-runtime/`: native eye/pupil processing, eye-model observation bridge, MediaPipe hand detection, marker detection, native video-frame synchronization.
- Create: `mobile app/src/domain/eye/types.ts`, `mobile app/src/domain/scene/observation-types.ts`.
- Create: `mobile app/assets/models/` and license/attribution notices.

**Consumes:** Camera frames from Task 2/3 and approved frame settings from the React Native app.

**Produces:** `EyeObservation` with frame ID, monotonic timestamp, pupil geometry/confidence, gaze feature, tracking state; `ReferenceObservation` with scene frame ID/timestamp and hand landmarks or marker corners.

- [ ] Port the current pupil detector behavior to native OpenCV processing without transferring raw full-resolution frames across the JS bridge.
- [ ] Port manual and automatic eye-model setup/readiness and preserve the existing model-lock, pupil-loss, reacquisition, and camera-transform behavior.
- [ ] Integrate native MediaPipe hand landmarks and marker detection with explicit loading/retry and one in-flight frame policy per scene source.
- [ ] Emit monotonic observation IDs, dimensions, generations, and freshness state; close/release frame buffers after processing.
- [ ] Run native builds and inspect live pupil, hand, marker, loss, and recovery states using available fixtures/devices.

### Task 5: TypeScript calibration and session domain

**Files:**
- Create under `mobile app/src/domain/scene/`: `pairing.ts`, `calibration.ts`, `one-point.ts`, `session.ts`, `profiles.ts`, `heatmap.ts`, `exports.ts`.
- Create under `mobile app/src/domain/eye/`: `setup.ts`, `readiness.ts`, and saved preference adapters.

**Consumes:** Task 4 observation contracts.

**Produces:** A platform-neutral calibration/session API matching the web behavior.

- [ ] Port nearest-time pairing, freshness and unique-frame checks, stable hold collection, nine-region coverage, grouped fits, five-point validation, and one-point estimation from the web scene feature.
- [ ] Preserve profile compatibility fields, unverified state, camera transforms, delay, offsets, gaze traces, coverage/extrapolation, and invalid-measurement reasons.
- [ ] Keep scene coordinates in native pixels; suppress stale/out-of-date gaze without clamping out-of-frame values.
- [ ] Run `bun run --cwd "mobile app" typecheck`; inspect serialized session/profile shapes against the existing web docs and implementation.

### Task 6: Six-stage React Native scene workflow

**Files:**
- Create under `mobile app/src/features/`: camera selection, eye-region, eye-model, scene calibration, live gaze, profile, status, and recovery components.
- Modify: `mobile app/src/app/SceneApp.tsx` and app navigation.

**Consumes:** CameraRuntime (Tasks 1–3), vision observations (Task 4), calibration/session domain (Task 5).

**Produces:** A self-contained camera → eye region → eye model → scene source → calibration → live gaze flow.

- [ ] Build source selectors for built-in front/back, USB UVC, and **MJPEG / video stream URL**, with precise permission, unsupported-device, and live-frame states.
- [ ] Port manual/automatic eye setup controls, crop/ROI, thresholds, orientation, lock/readiness, previews, and pupil health.
- [ ] Port fingertip, printable-marker, and one-point calibration; progress, audio feedback, validation recovery, local profile selection/save, delay, and live offset controls.
- [ ] Implement scene-first portrait and landscape layouts with compact eye preview, visible connection/tracking status, accessible labels, and explicit recovery actions.
- [ ] Run typecheck/lint and inspect all stages plus loading, error, loss, recovery, calibration pass/fail, and live states at phone/tablet sizes.

### Task 7: Recording, local files, exports, and heatmap

**Files:**
- Create under `mobile app/src/features/recording/`: recorder state, local file writer, session export, heatmap export, and controls.
- Modify: `mobile app/modules/camera-runtime/` platform encoder and file-storage adapters.

**Consumes:** Camera sessions, observations, calibration/session data, and preview overlays.

**Produces:** Local scene/eye videos, CSV, JSON, and PNG heatmap with the web session limits and metadata.

- [ ] Record the annotated scene and eye videos with actual platform encoders and preserve per-video MIME/extension correctness.
- [ ] Implement CSV/JSON fields and timestamps defined by the design; include invalid/loss periods, calibration holds, camera/settings/model data, and video offsets.
- [ ] Enforce 10-minute, 128-MiB combined, 64-MiB per-video, 18,000 gaze-row, and 18,000 hand-observation limits; finalize available artifacts on stop, disconnect, or app background.
- [ ] Generate dwell-weighted camera-image heatmaps excluding invalid/out-of-frame points and gaps over 250 ms; save artifacts through platform document/share APIs.
- [ ] Build Android and iOS release/dev targets and inspect the saved video and data artifacts on available devices.

### Task 8: Copy-only label update in the existing web frontend

**Files:**
- Modify only the source labels/helper text in the five web files listed in the File Map.

- [ ] Change visible network-source copy to **MJPEG / video stream URL** and explain the accepted HTTP(S) MJPEG or playable-video URL.
- [ ] Keep all source type values, URL parsing, camera logic, and backend behavior unchanged.
- [ ] Run the frontend typecheck and production build; inspect the camera-source picker and scene source controls to confirm only copy changed.

### Task 9: Delivery guide and final platform review

**Files:**
- Create: `mobile app/README.md` with setup, Android/iOS builds, camera connection, USB hub/power requirements, network URL examples, local exports, and compatibility limitations.
- Do not modify existing web documentation; the authorized web change is limited to the user-facing label/helper copy.

- [ ] Document Bun version requirement, Expo development builds, UVC permission flow, supported source types, platform caveats, and the droiduvc Apache/LGPL third-party notices in `mobile app/README.md`.
- [ ] Run app typecheck, lint, Android build, and frontend typecheck/build. Run the iOS simulator build only when full Xcode is available; otherwise record it as blocked by the host toolchain, not as a pass.
- [ ] Inspect app screens in portrait/landscape and record which physical UVC/hub/device combinations were or were not available for verification.
- [ ] Confirm `git diff --check` and that frontend/backend diffs are limited to requested web source labels/helper copy.
