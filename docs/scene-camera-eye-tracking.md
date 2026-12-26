# Scene camera eye tracking

Use the [3D assembly and calibration instructions](three-camera/README.md) for the current Scene workspace. The web route is `/trial/scene-camera-eye-tracking`. The desktop app shares that workspace. The Expo app uses the same account, rigs, live protocol and guide.

## Camera and account setup

1. Sign in with a verified account. In desktop, choose **Scene tracking** after signing in. In the mobile app, approve device sign-in in the browser. A webcam API key cannot manage scene rigs.
2. Choose a saved rig or make one for the current camera mounts. Choose the eye from the wearer's perspective. One eye uses one rear branch. Both eyes use the Y. Open **3D assembly** to inspect the camera views. Mobile opens the guide on the configured site.
3. Follow the [capture order](three-camera/README.md#capture-in-order). The server fits the optics and relative poses. A saved hardware rig still needs a wearer fit.
4. Remove the stand before wearing the glasses. Sweep and lock each eye. Open **3D assembly → Near & far**. For stereo, start straight ahead of the bridge at eye height, 350 mm then 1,500 mm forward from the scene lens. Move the near dot aside and select the far dot in the image.
5. Record one or more known targets and choose **Check saved fit**. Open the eye button beside the result for stereo frame counts and the median distances reported. Choose **Check again** after reseating the glasses. To replace the correction, choose **New fit** before recording. For a new two-target fit the first sets the offset and the second checks it independently. If a camera moved, capture the hardware setup again.

### Which distance to enter

| Setup | Input | Live result |
| --- | --- | --- |
| Two eyes with known targets | Enter forward distance for each hold, measured along the scene lens axis | Scene pixel plus estimated forward distance when the eye rays resolve it |
| One eye with a flat work surface | Enter **Working plane** once for the surface. Check a new surface before changing distance | Scene pixel on that specified plane. No range measurement |
| No ruler | Leave the fields blank on a new fit | Direction only. A change in distance can move the cursor off target |

A valid direction can survive a weak distance estimate. The app hides the range in that case. Missing, stale or inconsistent rays hide the point. A rapid change between camera exposures can mix two different fixations. The server suppresses suspicious pairs until the measurements agree again. See [near and far checks](three-camera/README.md#check-near-and-far) before relying on a new setup.

The server keeps each successful saved-fit check for 15 minutes, tied to the account, rig and revision. The client uses its check ID when starting the live stream. This keeps a changed working plane or a stricter stereo limit local to the checked session. A restart or expired check requires a fresh check to use those values. Only **New fit** can replace an existing wearer correction.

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
