# GazeCore auth service

The service provides Better Auth, API keys, email verification, Remote webcam prediction and signed-in Scene rig calibration and projection. Live video stays on the device. Scene setup uses explicitly captured JPEGs.

## Configure

Copy `.env.example` to `.env` and set the required Better Auth secret, PostgreSQL connection string, Google OAuth credentials, and Resend key. Use the callback URL configured in Google Cloud:

```text
http://localhost:4000/api/auth/callback/google
```

Set `FRONTEND_URL` to the frontend origin. The service also trusts the local frontend origins used for development. Keep real credentials in the ignored `.env` file and out of commits.

## Run

```bash
bun install
bun run dev
```

The service listens on port `4000` by default. Set `PORT` to override it. Check `/health` for service status and `/swagger` for the auth API documentation.

## Retained data

PostgreSQL stores Better Auth users, sessions, OAuth accounts, verification records, and API keys. Each account can also own named Scene rigs. The service stores dimensions, fitted hardware, wearer correction and validation summaries in `scene_rig`. Startup applies [the rig migration](migrations/scene-rigs.sql) if the table is missing. The service does not persist card photos, raw fixation samples or live gaze history.

## Scene tracking

Use a verified user session. Scene routes reject dashboard API keys. See the [setup sequence](../docs/scene-camera-eye-tracking.md) and [request schemas](src/scene/input.ts).

- `POST /api/scene/observe` accepts a camera role and one base64 JPEG of up to 3,000,000 encoded characters. It returns detected grid corners.
- `GET /api/scene/rigs` lists the account’s rigs. POST to that route to fit a new rig from measurements and observations. Use `/:id/activate` and `/:id/wearer` under that path to select the active rig and fit or check the wearer. DELETE `/:id` removes a rig.
- `POST /api/scene/ticket` requires the active calibrated rig ID and revision. Send the single-use ticket to `/api/scene/stream` within 15 seconds. The socket accepts up to 4,096 bytes per message and expires after 15 minutes. The service checks the session and current rig revision before projection. Tickets are in memory, so route the ticket and socket to the same process.

## Checks

```bash
bun test
bun run typecheck
bun run build
```

## Webcam Preview

POST /api/tracking/ticket accepts a session cookie, signed session bearer or
dashboard API key. Send the resulting one-use ticket as the first message to
/api/tracking/stream within 15 seconds. The in-memory socket expires after 15
minutes. A revoked key cannot obtain another ticket. Existing connections
remain usable until they close or expire. Keep HTTP and WebSocket traffic on
the same instance. Use HTTPS and WSS outside loopback.

Build the image from the repository root with
`docker build -f backend/Dockerfile .`. The backend bundles calibration math
from the exact same source revision as the Remote UI.
