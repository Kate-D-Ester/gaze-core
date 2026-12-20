# GazeCore Preview

This Tauri app imports the web Remote page and exposes the RGB webcam option. Sign in with Google in the system browser, a verified email account or a valid dashboard API key. Desktop requires the tracking service for gaze output. The public browser trial remains independent.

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

## Using the desktop bubble

1. Sign in, select your camera, then choose **Start camera**. Allow access when prompted.
2. Leave the window maximized on the target display during calibration. Complete the five targets and the accuracy check.
3. Enable **Floating bubble** in **Controls** or **Desktop gaze bubble** from the menu bar or tray. Close the main window to keep it running. Use **Open GazeCore** to return.
4. **Stop camera** ends tracking and revokes local SDK access. Choose **Sign out** in **Controls** to leave the account. **Quit** ends the app.

The transparent overlay follows one display and passes clicks through. A visual filter smooths the ring and stretches it during movement. Reduced Motion removes the effect. The SDK receives the original points. Loss of the tracking connection clears output. A hidden webview still owns the camera, so background performance can vary.

Use **Controls → Local SDK access** to generate a temporary code for a trusted program on this computer. Run `uv run --no-project sdk/gazecore.py` from the repository root and enter the code. Never share it or save it with a recording. A dashboard API key grants backend access independently of this local consent.

## Performance and storage

Open **Tracking FPS** above the preview to see the time spent waiting between frames, capturing a frame, and running each model. **Video input** appears when the webview reports a displayed-frame counter. It measures the rate reaching the preview, which can differ from the camera setting. Tracking FPS counts completed analyses, including frames where the eyes were lost. Only valid gaze points reach the bubble.

- Ordinary tracking processes camera frames locally. The tracking connection starts when a calibration is available. Preview sends numerical eye and head measurements plus calibration samples or a fitted model to the local backend. The backend drops its in-memory prediction state when the connection closes. The local PostgreSQL database keeps account, session, device authorization and API key records.
- Camera preferences and explicitly saved calibration profiles use local storage. Compatible profiles may load automatically. Use **Delete calibration profile** to remove a saved profile.
- A recording made with the heatmap tool saves timestamped points and a background image in the local IndexedDB history. Saved profiles and heatmaps belong to this app's local webview storage. Signing out leaves them accessible to other people using the same OS account.
- **Record session** and **Record calibration for download** can include silent webcam video, measurements and targets. Downloading the ZIP creates a separate file that stays on disk until you delete it.
- SDK sharing is optional. An authorized reader can store its own copy of the coordinates. Revocation stops future access.

## Tests

Run `bun test ./tests/remote-eye-tracking ./apps/desktop/motion.test.ts ./apps/desktop/device.test.ts` from frontend and `cargo test` from src-tauri. To run the native smoke test, build with VITE_NATIVE_TEST=1, then add a disposable local account JSON with email and password as dist/test-login.json before running the debug binary. Optionally build with VITE_FACE_FIXTURE=1 and add dist/test-frame.jpg. The test substitutes a video stream for hardware capture. Rebuild normally and clear debug artifacts before distribution. Never ship test assets.

See [SDK access](../../../sdk/README.md) for cross-device sharing and [mobile setup](../phone/README.md) for Android and iOS. Preview checks for signed updates on startup and every five minutes, and waits for tracking to stop before installing. Publication is manual. Use a separate production signing key and a consistent platform signing identity before release. The updater signature does not replace OS signing, notarization or user-granted camera permissions.
