# GazeCore Preview

For **Scene tracking**, use the shared [near and far checks](../../../docs/three-camera/README.md#check-near-and-far). Choose **Check saved fit** after locking the eyes. A new fit requires an explicit action. The server can return a scene point while withholding a weak stereo range. A single eye can use a supplied working plane and never reports measured depth.

This Tauri app offers webcam and scene tracking. Scene tracking requires Google or email sign-in and includes a local 3D assembly guide. API keys support webcam tracking only. Use **Controls → Switch tracking** to stop the webcam and SDK stream, or go back from scene tracking to choose again. Sign in with Google in the system browser, a verified email account or a valid dashboard API key. Desktop requires the tracking service for gaze output. The web tracker also requires sign-in. The desktop GazeCore menu opens the dashboard in the system browser using its own signed-in session.

**Controls → Bubble size** adjusts only the maximum diameter for both rings. The accuracy check sets the size automatically. The default limit is 300 px. **Controls → Local data** allows single and bulk deletion of saved profiles and recording heatmaps for this account. Exported downloads are separate.

## Running locally

Install Bun, Rust and the Tauri platform dependencies. Start the existing backend with a local PostgreSQL database, Better Auth configuration and PORT=4000. Apply backend/migrations/device-code.sql to the development database. Set BETTER_AUTH_URL to http://localhost:4000 and FRONTEND_URL to http://localhost:4078. Run the website on port 4078 with GAZECORE_BACKEND_URL=http://localhost:4000. Configure the Google web client on the server with the redirect URI http://localhost:4000/api/auth/callback/google. Use a verified test account. From frontend run the following commands.

```sh
bun install --frozen-lockfile
bun run --cwd apps/web prepare:vision
cd apps/desktop
bun run build
cd src-tauri
cargo run --features tauri/custom-protocol
```

The default API is http://localhost:4000. Set VITE_API_URL and VITE_SITE_URL before building for another deployment. Use HTTPS outside loopback. The Preview update feed on 127.0.0.1:4079 is optional. Updates require a matching signing key. Stable releases use their own configuration and identity.

## Scene setup

Follow the [3D assembly and wearer fit](../../../docs/three-camera/README.md). Select an eye icon for details. Account rigs are stored by the service. The local profiles, desktop bubble, recorder and SDK controls below apply to webcam tracking.

## Using the desktop bubble

1. Sign in, choose **Webcam tracking**, select your camera, then choose **Start camera**. Allow access when prompted.
2. Leave the window maximized on the target display during calibration. Complete the five targets and the accuracy check.
3. Enable **Floating bubble** in **Controls** or **Desktop gaze bubble** from the menu bar or tray. Close the main window to keep it running. Use **Open GazeCore** to return.
4. **Stop camera** stops tracking and closes the current SDK stream. Choose **Sign out** in **Controls** to leave the account. **Quit** ends the app.

The transparent overlay follows one display and passes clicks through. A visual filter smooths the ring and stretches it during movement. Reduced Motion removes the effect. The SDK receives the original points. Loss of the tracking connection clears output. A hidden webview still owns the camera, so background performance can vary.

Use **Controls → SDK access** to select a dashboard API key. Choose **Start sharing**. The stream follows the active calibration automatically when you switch profiles. Then run `uv run sdk/gazecore.py` from the repository root and enter the API key. Closing the window keeps sharing active even when the overlay is off. See [the SDK guide](../../../sdk/README.md).

The outer bubble uses the full monitor captured when calibration is completed or restored. Moving or resizing the window leaves that origin fixed. Calibrate again after changing monitors or display scaling. The in-app dot stays within its viewport. See [frame pacing](FRAME-PACING.md) for the earlier 4 FPS issue and test results.

## Live preview

After calibration and the accuracy check, **Results → Live** shows the camera and screen-relative coordinates. **Show live gaze** turns the dot back on. Choose **Check** for the previous accuracy map. From Camera, **Live preview** reopens an active calibration. **Controls → Floating bubble** also shows the estimate over other applications.

## Performance and storage

Open **Tracking FPS** above the preview to see the time spent waiting between frames, capturing a frame, and running each model. **Video input** appears when the webview reports a displayed-frame counter. It measures the rate reaching the preview, which can differ from the camera setting. Tracking FPS counts completed analyses, including frames where the eyes were lost. Only valid gaze points reach the bubble.

- The camera and image processing run on the device. For calibration and live prediction, the app requests a single-use ticket and opens a WebSocket to /api/tracking/stream. This Preview uses localhost on port 4000. An HTTPS deployment uses WSS. The app sends numerical measurements such as iris positions, head pose and gaze direction. It sends calibration samples with targets or a fitted model. The server fits the calibration and returns live gaze coordinates. A disconnected app clears stale readings and reconnects without computing a local substitute.
- The server keeps a fitted model, including calibration pose samples, in memory for each connection. It can hold the last two-eye reading to smooth a switch to one eye for up to half a second. The prediction service removes its state on disconnect. It does not write a tracking history to PostgreSQL. Authentication records such as accounts, sessions and API keys persist independently.
- **Controls** identifies the signed-in account or API key. The app remembers camera choice, supported resolution and frame rate, mount position and tilt locally. Choose **Results → Tools → Save calibration profile** to save a named calibration. A compatible profile can reload automatically. Select **Delete calibration profile** to remove one.
- The heatmap recorder stores timestamped coordinates and an optional background image in IndexedDB. Profiles, camera preferences and remote heatmaps are separated by account on each device. Signing out leaves the files on disk. This is application-level separation without encryption or cloud sync. Unassigned data from older versions is left untouched. The first time you use a signed-in account, you may need to select the camera setup and calibrate again.
- **Record session** and **Record calibration for download** can include silent webcam video, measurements and targets. Downloading the ZIP creates a separate file that stays on disk until you delete it.
- SDK sharing is optional. An authorized reader can store its own copy of the coordinates. Revocation stops future access.

## Tests

To exercise the Scene guide in the macOS shell, build the desktop frontend with `VITE_NATIVE_TEST=1` and `VITE_SCENE_TEST=1` against a local mock account service. The test expects a failed login followed by a simulated successful login and an empty rig list. It checks assembly, 35 cm and 5 m in all three layouts, then returns to the chooser. It uses synthetic credentials and never needs camera access.

Run `bun test ./tests/remote-eye-tracking ./apps/desktop/motion.test.ts ./apps/desktop/device.test.ts ./apps/desktop/share.test.ts` from frontend and `cargo test` from src-tauri. To run the native smoke test, build with VITE_NATIVE_TEST=1, then add a disposable local account JSON with email and password as dist/test-login.json before running the debug binary. Optionally build with VITE_FACE_FIXTURE=1 and add dist/test-frame.jpg. The test substitutes a video stream for hardware capture. Rebuild normally and clear debug artifacts before distribution. Never ship test assets.

See [SDK access](../../../sdk/README.md) for cross-device sharing and [mobile setup](../phone/README.md) for Android and iOS. Preview checks for signed updates on startup and every 15 minutes, and waits for tracking to stop before installing. Publication is manual. Use a separate production signing key and a consistent platform signing identity before release. The updater signature does not replace OS signing, notarization or user-granted camera permissions.

### Stable releases

In Kate-D-Ester/gaze-core → Actions → Package GazeCore, select main and enter a new numeric version (for example 0.1.12). Leave publish off to test packaging. Enable publish to upload the complete installer set and signed update manifest to Kate-D-Ester/gaze-core-releases. Never reuse a published version.

Actions variables GAZECORE_SITE_URL and GAZECORE_API_URL are HTTPS tracker and API origins. GAZECORE_RELEASE_REPOSITORY must match the public releases repository. GAZECORE_UPDATER_PUBLIC_KEY must match the private key in GAZECORE_SIGNING_PRIVATE_KEY and its password in GAZECORE_SIGNING_PRIVATE_KEY_PASSWORD. Keep an encrypted offline backup. Rotating that key without a transition build can strand installed clients. GAZECORE_RELEASE_TOKEN has no expiry. Keep Contents write limited to the releases repository and rotate the token immediately if exposed.

The stable updater reads latest.json from GitHub directly. The landing page checks its CDN-cached /download/latest on open and every five minutes. The API serves only metadata at /api/releases/latest and caches GitHub lookups for two minutes per process. Downloads go directly to GitHub. A missing first release displays In testing.
