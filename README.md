# GazeCore

GazeCore provides a Next.js browser-based eye-tracking experience and a separate auth/API-key service. Eye tracking is available at `/trial/screen-eye-tracking`; `/v2` redirects there for older links.

Sign in to open the dashboard. Use the GazeCore menu to switch workspaces.

- Screen eye tracking: `/trial/screen-eye-tracking`
- Remote eye tracking: `/trial/remote-eye-tracking`
- Scene camera eye tracking: `/trial/scene-camera-eye-tracking`

All three trackers require sign-in. The app root opens the protected dashboard. [The public website](https://gaze-core.vercel.app/) hosts the landing page, journal and downloads. Older links at `/trial`, `/trials` and `/v2` redirect to Screen.

## Choose a guide

| Equipment or task | Start here |
| --- | --- |
| Laptop webcam, phone selfie camera or remote IR camera | [Remote setup, profiles and accuracy checks](docs/remote-eye-tracking-v3.md) |
| Near-eye camera aimed at an eye, gaze mapped to a display | [Screen tracking](docs/eye-tracking-v2.md) |
| One or two eye cameras and an outward-facing camera | [Scene rig setup, 3D guide and wearer calibration](docs/scene-camera-eye-tracking.md) |
| Two inward lenses and one outward lens | [3D Y stand, compact cards and measured camera setup](docs/three-camera/README.md) |
| Develop, test or deploy the web app | [Frontend guide](frontend/README.md) |

## Try eye tracking

```sh
cd frontend
bun install --frozen-lockfile
bun run dev
```

For a normal webcam, open `http://localhost:4001/trial/remote-eye-tracking`. Allow camera access, follow the five dots and run the independent accuracy check before saving a profile. For a near-eye camera, open `http://localhost:4001/trial/screen-eye-tracking` instead.

Camera access requires localhost or HTTPS and browser permission. Live video stays on the device. Scene setup uploads individual card photos when you press capture. Live Scene tracking sends numeric eye rays to the service and draws the returned coordinates. `bun run dev` starts the app on port 4001; `bun run start` and `bun run preview` require `bun run build` first.

On a phone, use a trusted HTTPS origin. See [local HTTPS setup](frontend/README.md#run-locally).

Network cameras connect directly from the browser; there is no camera relay service or camera API route. The browser resolves ESP32 `.local` and IP URLs and follows camera redirects. If a local HTTP `/stream` URL on the default port is blocked, the app tries the ESP32 stream port 81 on that same host. Working URLs and custom ports are preserved. The camera must allow CORS so the app can read pixels. Browser local-network and mixed-content restrictions still apply.

## Auth and API keys

The dashboard, Google/email authentication, and API-key management use the separate backend service. Follow [the backend setup guide](backend/README.md) to configure its environment and database. Scene tracking requires that service and PostgreSQL for account-specific rigs, calibration and live projection.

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

## Production deployment

Vercel builds the public site from `frontend/apps/landing`. Coolify builds the tracker from `frontend/apps/web` using the frontend Dockerfile. Keep their routes and components in their own folders. The public site redirects dashboard and tracking links to `https://gaze-core.nodehq.in`.

Pushes to `main` notify Coolify through one signed GitHub push webhook. Both production applications use `main` at `HEAD` with **Deploy on push** enabled. Keep the GitHub webhook secret and both Coolify GitHub webhook secrets in sync. The separate `v3` preview uses its own GitHub App integration.

| Application | Base directory | Dockerfile location | Container port |
| --- | --- | --- | --- |
| Frontend | `/frontend` | `/Dockerfile` | 4001 |
| Backend | `/` | `/backend/Dockerfile` | 4000 |

The backend needs the repository root to include the shared tracking source and the web TypeScript configuration. To diagnose a missed deploy, check the push in GitHub's **Recent Deliveries**, then look for the same commit under **Deployment Logs** in both Coolify apps. Verify the API's `/health` response and the site's `/runtime-config.js` after deployment.

### Limit unnecessary Coolify builds

Keep the signed Git push webhook and **Deploy on push** enabled. In the backend
application, set **General → Build → Watch Paths** to the output of
`cd backend && bun scripts/watch-paths.ts` after installing dependencies.
Regenerate the list when the backend imports different shared tracker modules.
Verify that a UI-only push skips the API and a shared tracking change triggers
it. This filter depends on changed-file metadata from the Git push webhook.

The frontend reuses Next.js build state when the same BuildKit builder retains
its cache. The first build after a cache reset runs cold.
