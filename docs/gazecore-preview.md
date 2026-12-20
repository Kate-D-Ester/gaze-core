# GazeCore Preview rollout

This is a local design for review. The published web checkpoint is 0fb44f9 on v3. Keep all subsequent development on local/gazecore-preview, with no upstream, release jobs or uploads during local testing. Keep the original checkout separate because it contains unpublished glasses work.

## Product boundary

Keep Screen and Scene on the web. Preserve the current public Remote trial and account dashboard. Split only the standard RGB webcam processing path. Leave the existing mobile web and IR modes available on the web. Reuse the Remote page component, styles, icons, theme, control order and positions across web and desktop. Route web-only destinations to the website. Use an onboarding layer and tray menu for desktop controls so the tracker layout stays unchanged.

Use Tauri 2 with React, TypeScript and Rust. Import RemoteEyeTrackingPage directly rather than bundling the multi-tracker TrackingClient. Keep one owner for camera capture and inference. A hidden webview is a compatibility experiment. Require a sustained minimized tracking test before relying on it. Move capture and inference out of the webview if background scheduling stalls. Release the camera on pause, lock and quit. Show the active camera and connected clients in the tray.

## Shared service and access

Use the existing GazeCore backend and Better Auth for web, desktop and mobile. Keep dashboard key creation, listing and revocation. Accept an authenticated session or a verified API key on tracking service routes. Keep account changes and key management tied to an interactive user session. Limit the public trial to an isolated trial session without access to saved profiles or other users' streams.

The existing API key configuration allows 100 requests per hour. Authorize a short-lived, scoped stream at connection time. Do not verify a key on each frame. Check expiry and revoke active grants when the user disconnects a client. A developer key identifies a client. A user must explicitly authorize access to their coordinates. Never ship a shared secret in an app bundle.

Keep webcam frames, crops, recordings and previews on-device. Define a versioned allowlist of numeric observations required by the predictor. Never serialize the entire RemoteObservation. Review appearance embeddings separately for necessity and sensitivity. Keep measurement payloads out of logs. Use encrypted transport. Run calibration, prediction, compensation and stabilization on the shared backend. Compare against the existing local predictor with identical inputs before moving the web trial. Bound in-flight work and discard outdated responses. Report unavailable tracking when disconnected.

## Overlay and SDK

Calibrate for the selected physical display and its usable coordinate space. Verify fullscreen targets against display bounds, scaling, monitor offsets and display changes. Never reuse browser viewport coordinates blindly. Render the bubble in a transparent, click-through overlay that does not steal focus. Provide an SDK-only mode when the platform cannot present a global overlay.

Publish timestamps, sequence numbers, display ID, normalized coordinates, pixel coordinates, validity, confidence and calibration status over authenticated local IPC. Pair remote clients separately with short-lived, read-only grants through the backend. Do not expose a public network listener. Stop output on pause, stale data, revocation or lock.

## Installation and updates

Follow Audio Flow's platform-specific build, validation, release repository and download-page pattern. Its updater uses Velopack. For Tauri, use signed Tauri update artifacts and manifests with equivalent target and version checks. Keep the source repository private to the development workflow. Publish only packaged assets when distribution is authorized.

- GazeCore Preview uses its own stable application ID, signing identity, storage, updater key and test feed. Test with two locally packaged versions before publishing anything.
- GazeCore uses a separate stable production identity and feed. Production workflow builds use the public product name. Never cross-update between channels.
- Target macOS Intel and Apple Silicon, Windows x64 and Linux x64. Offer a detected installer and manual alternatives on the download page. Only show verified, published artifacts.
- Animate permission prompts and update progress with reduced-motion alternatives. Request camera access at first use, explain denial and recovery, and never request unrelated permissions.
- Check for published versions at startup and periodically. Download and verify automatically. Apply at a safe idle point, preserving settings, credentials and compatible calibration profiles. Defer restart during active calibration, recording or SDK use. Reconnect clients after restart.
- Retain the working version on failed verification or interrupted downloads. Test wrong platform, wrong channel, downgrade, corrupt signature and offline startup. Keep signing identity, entitlements and installation path stable. New permissions or OS policy may still require user action.

## Mobile scope

Android requires a user-started camera foreground service with a visible notification and separate overlay consent. Test on physical devices and respect apps that suppress overlays. On iOS, plan for foreground capture and an SDK embedded in participating apps. A general background camera and arbitrary cross-app bubble cannot be assumed. An iOS client can also consume an authorized stream from another running device while foregrounded.

## Local acceptance sequence

1. Replay the same webcam measurements through local and server predictors. Check calibration parity, missing frames, latency, reconnects, concurrent users, trial isolation and key revocation.
2. Compare the Remote page in both themes at matching window sizes. Exercise each button and permission state. Verify that packaging excludes the glasses workspaces.
3. Test minimized operation, SDK-only use, overlay alignment, lock, sleep, display changes and camera recovery. Measure total process memory, CPU, GPU, battery and end-to-end latency over a full workday.
4. Exercise signed Preview upgrades on each desktop target, including denial, interrupted update, invalid signatures, active sessions and whether existing permissions persist. Test Linux X11 and Wayland separately.
5. Validate mobile capabilities on real devices. Keep release publication, website deployment and any further push to v3 outside this local phase.
