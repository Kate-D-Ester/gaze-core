# GazeCore SDK

For a local desktop consumer, choose **Manage SDK access** in the GazeCore tray menu. Generate a temporary code and enter it in `uv run --no-project sdk/gazecore.py`. This uses loopback TCP. Revoking the code disconnects clients.

For a remote reader, sign in on the publishing device, calibrate and choose **Share across devices**. Give the short-lived code only to a trusted reader. The reader needs its own API key or signed session. Create keys on the website dashboard. Keep keys out of public builds, logs and URLs.

```ts
import { subscribe } from "./stream"

const stop = await subscribe(
  process.env.GAZECORE_API_URL!,
  process.env.GAZECORE_API_KEY!,
  process.env.GAZECORE_SHARE_CODE!,
  (reading) => {
    if (!reading.valid || !reading.normalized) return hideCursor()
    const [x, y] = reading.normalized
    moveCursor(x, y)
  },
  () => hideCursor(),
)
// Call stop() when the consumer leaves.
```

The example assumes application-provided cursor functions in a trusted runtime with fetch and WebSocket. The promise returns a disconnect function when the connection is created. Wait for valid data before showing a cursor. Hide it on silence or invalid output. Coordinates are normalized to the publishing display on desktop or tracking viewport on mobile, with the origin at the top left. Timestamps are publisher-relative milliseconds. Compare sequence numbers within one connection. Do not treat the timestamps as wall time.

The relay accepts a single-use ticket and a sharing code. It permits up to eight readers for at most 15 minutes. Inactivity or disconnect can end the grant earlier. Readers receive gaze samples only. Raw images, calibration profiles and account credentials are never relayed to them. Readers cannot publish to the same grant. Stop sharing to disconnect everyone immediately. Key revocation prevents fresh tickets. Active streams are checked for expired sessions and revoked keys every 10 seconds. A failed check closes the connection. The relay and tickets are in memory, so route a session to one backend instance.
