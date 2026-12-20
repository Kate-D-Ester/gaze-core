# Read live GazeCore coordinates

Preview 0.1.10 replaces the temporary SDK codes and local TCP reader with one authenticated WebSocket stream. The old code identified a stream and confirmed consent for a session. Now Preview selects the receiving API key. The reader only needs that key and the address of the same backend. The separate Google sign-in confirmation still protects device sign-in.

1. Create a dedicated API key on the GazeCore dashboard. Keep it in a trusted program or its secret store. Anyone holding the key has its backend privileges. Keep secrets out of browser bundles, URLs, logs and recordings.
2. Sign in to Preview, start the camera and calibrate or load a saved profile. In **Controls → SDK access**, select the key by name and ID suffix. Refresh after creating a key. If you signed in using an API key, you can only select that key.
3. Choose **Start sharing**. The key receives whatever calibration is active in Preview. Switching profiles on this account keeps the same stream open. The reader cannot choose or load profiles.
4. Start the reader. Up to eight readers can use that key for one live publisher. Close the desktop window to leave Preview running in the tray. The floating bubble is optional.

Choose **Stop sharing** to disconnect readers while keeping tracking active in the open app. Stopping the camera, signing out or quitting ends sharing. On connection loss, restart sharing and reconnect the reader. Revoking a key prevents new authentication. The backend rechecks active connections every ten seconds. The relay keeps grants in memory, so route both ends to the same backend instance.

## Python

From the repository root run `uv run sdk/gazecore.py` and enter the key at the hidden prompt. The command uses the local backend on port 4000. For another service, use `stream(api_key, service)` from [gazecore.py](gazecore.py). The script lists its Python dependencies inline.

## TypeScript

Use a runtime with fetch and WebSocket, such as Bun. Remove the old share-code argument. Supply your own moveCursor and hideCursor functions.

```ts
import { subscribe } from "./stream"

const stop = await subscribe(
  process.env.GAZECORE_API_URL ?? "http://localhost:4000",
  process.env.GAZECORE_API_KEY!,
  (sample) => {
    if (!sample.valid || !sample.desktopPixels) return hideCursor()
    const [x, y] = sample.desktopPixels
    moveCursor(x, y)
  },
  () => hideCursor(),
)
// Call stop() when leaving the view.
```

The SDK exchanges the key for a single-use ticket over HTTPS and sends the ticket in the first WebSocket message. Local development also supports HTTP on localhost or 127.0.0.1. Wait for valid data before showing a cursor. Hide it on silence, invalid samples or disconnect. A 4403 close can mean there is no stream for that key or all reader slots are in use.

## Sample format

- `normalized` is [x, y] from [0, 0] at the top left to [1, 1] at the bottom right of the calibrated monitor or mobile viewport. For a custom range, use `min + value * (max - min)` on each axis.
- `desktopPixels` gives floating-point coordinates in global physical desktop pixels. A monitor left of or above the primary display may have negative coordinates. Mobile sends null. Round and clamp to the last addressable pixel for a pixel-indexed surface.
- `valid: false` clears both coordinate fields to null. This includes lost tracking and out-of-display estimates. Never reuse stale coordinates.
- `timestampMs` uses publisher-relative time. Compare `sequence` within one connection. `quality` ranges from 0 to 1.

The stream carries calibrated points before the visual smoothing and stretch. Readers do not receive video, measurements or calibration files. Readers can save any coordinates already received.
