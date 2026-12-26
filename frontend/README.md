# GazeCore frontend

A Bun workspace with a Next.js App Router application and a shared UI package.
The browser detects pupils and creates eye rays. Scene uses the authenticated backend for card detection, rig storage, wearer calibration and live projection. See the [Scene guide](../docs/scene-camera-eye-tracking.md).

## Run locally

```sh
bun install --frozen-lockfile
bun run dev
```

Open `http://localhost:4001`. Network cameras connect directly from the browser,
which resolves the entered mDNS/IP URL and follows HTTP redirects. No separate
camera service or app camera route is needed. The camera's stream and redirect
responses must allow CORS for readable pixels. Browser local-network permission
and mixed-content restrictions still apply; displaying a stream in another tab
does not establish permission to process its pixels.

For a blocked local HTTP `/stream` URL on the default port, the client also tries
the ESP32 stream endpoint on port 81 of the same host. This covers `.local` and
private IPv4 camera URLs whose control server redirects without CORS. It keeps
the entered URL in preferences and reuses the successful endpoint for automatic
reconnects. Custom ports, paths and HTTPS URLs are not rewritten.

For mobile HTTPS, set both `GAZE_DEV_TLS_CERT` and `GAZE_DEV_TLS_KEY` to a trusted
local certificate/key before running `bun run dev`. Keep those files out of Git.
For a phone connecting through your LAN, set `GAZE_DEV_ALLOWED_ORIGINS` to the
exact comma-separated LAN hostnames/IPs you use. Loopback origins are included
by default; development origins are not opened to every website.

## Structure

- `apps/web/src/app`: Next routes, redirects, metadata, error page, public runtime configuration.
- `apps/web/src/screens`: screen composition and workflow state.
- `apps/web/src/features/eye-tracking`: shared near-eye camera, pupil worker, manual/automatic eye models, screen calibration and optional head compensation.
- `apps/web/src/features/remote-eye-tracking`: mobile/webcam/IR remote tracking, shared calibration, reusable remote presentation components.
- `apps/web/src/features/tracking-calibration`: shared validation metrics, profile compatibility, return checks and alignment. A target is identified by both its ID and coordinates. Fitting must exclude the independent check locations.
- `apps/web/src/features/scene-rig` contains the current Scene workspace, capture flow and typed client shared with desktop and mobile.
- `apps/web/src/features/scene-eye-tracking` includes shared camera geometry, ChArUco boards and legacy local modules.
- `apps/web/src/features/tracking-ui`: shared tracker branding and Tailwind utilities organized by purpose.
- `apps/web/src/features/account`: account screen composition and auth/session orchestration.
- `apps/web/src/hooks`, `src/lib`: auth/API clients and small shared helpers.
- `apps/web/scripts`: app startup, model preparation and synthetic browser fixtures.
- `packages/ui/src/components`: reusable UI primitives. This package contains no tracking runtime.
- `tests`: regression, geometry, lifecycle, persistence and route tests.

Types belong in matching `.types.ts` files. Type imports and ordinary primitive
annotations remain where they are used. ESLint prevents inline object type
schemas, declared types in implementation files, nested ternaries, comma-packed
variables and unbraced control flow. Tailwind imports, design tokens and source
registration live in `packages/ui/src/styles/globals.css`. Keep trial-specific
styles scoped to the corresponding workspace. Runtime canvas and overlay geometry
remain computed in code. Theme changes must not recolor camera pixels or targets.

Keep screen components focused on workflow. Put calculations in the owning feature,
with regression tests under `tests` for both success and recovery. Share code when
the behavior and failure policy are the same, not merely when the markup looks similar.
Update the affected [tracker guide](../README.md#choose-a-guide) whenever controls,
storage, camera requirements or accuracy interpretation change.

## Routes

- `/dashboard`: one tracking setup, a workspace menu, local data and API keys.
- `/trial/screen-eye-tracking`
- `/trial/remote-eye-tracking`
- `/trial/scene-camera-eye-tracking`
- `/auth`, `/verify-email`

The dashboard and tracker routes verify the user session on the server and in the browser. On a shared hostname, the website can check the Better Auth cookie directly. With separate website and API hosts on the same site, the login cookie stays on the API host. The website receives a separate 15-minute, HttpOnly page cookie. Every protected request checks the underlying session with the API. The page cookie grants no API access. The API keeps up to 4,096 passes in memory on a single instance. After expiry or a restart, the browser can renew access through the sign-in page using its existing API session. If the API is unavailable, private pages stay closed.

Tracking routes load browser-only workspaces dynamically; camera and worker code
does not execute while Next renders on the server. Old `/v2`, `/trial`, and
`/trials` links redirect to screen tracking.

## Checks and production

```sh
bun test
bun run lint
bun run typecheck
bun run build
bun run --cwd apps/web start
bun audit
```

The [pinned Next.js build](apps/web/package.json) uses Webpack for the existing worker/module-loader
integration. `typecheck` generates Next route types first, including on a fresh
checkout. `build` prepares local MediaPipe assets and generates standalone output.
`start` serves port 4001. Network cameras use the same direct browser connection
in development and production, subject to the camera and browser permissions above.

The frontend Dockerfile builds the Next standalone server and runs it as an
unprivileged user. Set `GAZECORE_BACKEND_URL` in the running container to the
public auth-service base URL. `NEXT_PUBLIC_GAZECORE_BACKEND_URL` is a build-time fallback; the previous
`VITE_GAZECORE_BACKEND_URL` remains a supported runtime fallback during migration.
Runtime settings take precedence over the build-time fallback. Only the public URL is sent to the browser through
`/runtime-config.js`; private backend variables stay in the backend environment.
The previous Nginx SPA container has been removed.

Dependency overrides pin compatible security fixes in transitive tooling and
auth packages. Re-run both audits, tests and builds when changing them. See
[the v3 audit](../docs/v3-codebase-audit.md) for findings and validation limits.
