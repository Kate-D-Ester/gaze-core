# GazeCore

GazeCore provides a Next.js browser-based eye-tracking experience and a separate auth/API-key service. Eye tracking is available at `/trial/screen-eye-tracking`; `/v2` redirects there for older links.

Sign in to open the dashboard. Use the GazeCore menu to switch workspaces.

- Screen eye tracking: `/trial/screen-eye-tracking`
- Remote eye tracking: `/trial/remote-eye-tracking`
- Scene camera eye tracking: `/trial/scene-camera-eye-tracking`

All three trackers require sign-in. The landing page, journal and downloads are public. Older links at `/trial`, `/trials` and `/v2` redirect to Screen.

## Choose a guide

| Equipment or task | Start here |
| --- | --- |
| Laptop webcam, phone selfie camera or remote IR camera | [Remote setup, profiles and accuracy checks](docs/remote-eye-tracking-v3.md) |
| Near-eye camera aimed at an eye, gaze mapped to a display | [Screen tracking](docs/eye-tracking-v2.md) |
| Eye camera and outward-facing camera on a headset | [Scene setup, synchronization, recordings and heatmaps](docs/scene-camera-eye-tracking.md) |
| Develop, test or deploy the web app | [Frontend guide](frontend/README.md) |

## Try eye tracking

```sh
cd frontend
bun install --frozen-lockfile
bun run dev
```

For a normal webcam, open `http://localhost:4001/trial/remote-eye-tracking`. Allow camera access, follow the five dots and run the independent accuracy check before saving a profile. For a near-eye camera, open `http://localhost:4001/trial/screen-eye-tracking` instead.

Camera access requires localhost or HTTPS and browser permission. USB and network camera frames are processed locally and are not sent to the backend. `bun run dev` starts the app on port 4001; `bun run start` and `bun run preview` require `bun run build` first.

On a phone, use a trusted HTTPS origin. See [local HTTPS setup](frontend/README.md#run-locally).

Network cameras connect directly from the browser; there is no camera relay service or camera API route. The browser resolves ESP32 `.local` and IP URLs and follows camera redirects. If a local HTTP `/stream` URL on the default port is blocked, the app tries the ESP32 stream port 81 on that same host. Working URLs and custom ports are preserved. The camera must allow CORS so the app can read pixels. Browser local-network and mixed-content restrictions still apply.

## Auth and API keys

The dashboard, Google/email authentication, and API-key management use the separate backend service. Follow [the backend setup guide](backend/README.md) to configure its environment and database. All three tracking trials can run without that service.

## Development checks

From `frontend`, run `bun test`, `bun run lint`, `bun run typecheck`, and
`bun run build`. The build prepares the local hand-tracking worker and WASM
assets automatically.

The [web manifest](frontend/apps/web/package.json) pins MediaPipe and its Remote
alias. Keep the runtime assets in sync with [build preparation](frontend/apps/web/scripts/prepare-vision.ts).

## V3 codebase

The frontend uses Next.js 16.4.6, React 19.3.1 and Tailwind CSS 4.3.3.
See [frontend structure and commands](frontend/README.md) and the
[v3 audit report](docs/v3-codebase-audit.md) for migration decisions, shared code,
security fixes and verification. The separate `vision_assistant` Python work is
not imported, bundled, deleted or changed by this application migration.
