# Scene camera eye tracking

Use the [3D assembly and calibration instructions](three-camera/README.md) for the current Scene workspace. The web route is `/trial/scene-camera-eye-tracking`. The desktop app shares that workspace. The Expo app uses the same account, rigs, live protocol and guide.

## Camera and account setup

1. Sign in with a verified account. In desktop, choose **Scene tracking** after signing in. In the mobile app, approve device sign-in in the browser. A webcam API key cannot manage scene rigs.
2. Choose a saved rig or make one for the current camera mounts. Choose the eye from the wearer's perspective. One eye uses one rear branch. Both eyes use the Y. Open **3D assembly** to inspect the camera views. Mobile opens the guide on the configured site.
3. Follow the [capture order](three-camera/README.md#capture-in-order). The server fits the optics and relative poses. A saved hardware rig still needs a wearer fit.
4. For each fresh eye lock, verify a saved fit against a known target or record a new multi-target calibration. The last target checks the correction independently. The live point is hidden when a necessary ray disappears or a result goes stale.
5. Check several new targets across the field at the intended working distances. Repeat after reseating the glasses. If a camera moved, capture the hardware setup again.

## Where data goes

| Stage | On the device | On the service |
| --- | --- | --- |
| Setup | Capture one JPEG per requested camera when you press capture | Decode in memory, return corners, estimate lenses and camera transforms from the collected observations and measured geometry |
| Wearer fit | Detect pupils, lock the eye model, build numeric rays and select target pixels | Correct each eye direction, evaluate a separate target, reject unstable fits |
| Live | Show the local scene feed, pair observations and draw returned pixels | Authenticate, check the active rig, transform rays, optionally triangulate, project into scene pixels |

PostgreSQL holds each account's named rigs, measured dimensions, camera models, wearer correction and validation summary. The service does not save the capture JPEGs, raw hold sequences or a history of live gaze. Keep people and private documents out of the board photographs. Treat the saved calibration as private. The tracking stream carries numeric measurements only.

Activating another rig invalidates the earlier stream. A streaming session expires after 15 minutes and can be restarted. Reconnect using the same camera assignments, focus, resolution, image orientation and headset fit. The application cannot identify arbitrary hardware changes from a resolution alone.

The previous local Scene recorder, heatmap viewer and hand-marker calibration are outside the new workspace. Existing local files are left in place. Screen and Remote keep their own workflows.

## Verification

See [card visibility and hardware tests](three-camera/card-stress.md) and [cross-platform test methods](three-camera/platform-tests.md). The reported errors are synthetic. No test here establishes a maximum physical tracking error.
