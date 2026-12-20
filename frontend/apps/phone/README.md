# GazeCore mobile Preview

These development clients load the shared Remote page from a trusted origin. The APK and simulator bundle require the mobile UI server, website and tracking backend. They do not include a public hosted service or an offline copy of the models.

## Run locally

Start the backend and website as described in [desktop setup](../desktop/README.md). Use localhost ports 4000 for the API and 4078 for the website. From the frontend workspace run

```sh
bun install --frozen-lockfile
bun run --cwd apps/web prepare:vision
cd apps/desktop
bun prepare.ts
VITE_MOBILE=1 bun run vite build --outDir ../phone/dist --emptyOutDir
bun ../phone/serve.ts
```

The UI binds only to 127.0.0.1 on port 4081. Use an isolated development machine. The preview trusts the local services on those ports.

### Android

Use JDK 17, Gradle 9.4.1 and Android SDK 36. From this directory, run the following with one test device connected. Set the target explicitly when several are connected.

```sh
(cd android && gradle :app:assembleDebug)
adb reverse tcp:4000 tcp:4000
adb reverse tcp:4078 tcp:4078
adb reverse tcp:4081 tcp:4081
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Sign in and optionally grant display permission before opening the camera. Start the mobile camera and complete five targets. Use **App → Enable floating bubble** to start the foreground service. Press Home to leave the activity running. The service stops on screen lock, sign-out or task removal. Apps that suppress overlays and vendor power policies can interrupt output. Camera access and inference still depend on the WebView. Confirm the frame rate, bubble placement and data freshness on physical devices.

### iOS

Run `ios/build.sh` with Xcode to compile both ARM64 bundles. The local simulator uses the Mac services. A physical device needs signing, provisioning and reachable HTTPS services. Tracking stops on background entry. The overlay is in-app only. A participating app can subscribe to a separate active publisher.

## Testing on a separate host

Use three dedicated HTTPS origins without trailing slashes. Set `GAZECORE_MOBILE_ORIGIN` in both the backend and native build environment, `VITE_SITE_URL` in the native and Vite builds and `VITE_API_URL` in the Vite build. Set the matching website and auth settings on the backend. Host the contents of `dist` at the root of the mobile origin. Serve WASM with application/wasm. Restrict scripts to the same origin, allow WASM and workers, deny framing, and restrict connections to the mobile origin and the HTTPS and WSS API. Never host third-party pages or user uploads on the trusted origin. The development Bun server only supports loopback.

Google authentication opens the system browser. Compare the eight-character code and approve only the request you initiated. The app polls for a signed session and requires authorization before requesting camera access. Camera images and recordings remain local. The server receives numeric measurements for calibration and prediction. See [SDK access](../../../sdk/README.md).
