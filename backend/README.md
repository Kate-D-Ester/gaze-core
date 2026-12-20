# GazeCore auth service

The service provides Better Auth, API keys, email verification and optional Remote webcam prediction. The public trial processes gaze locally by default. Preview can send numeric measurements over an authenticated socket. Video stays on-device.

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

PostgreSQL stores Better Auth users, sessions, OAuth accounts, verification records, and API keys. The eye-tracking flow does not store data in this database.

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
