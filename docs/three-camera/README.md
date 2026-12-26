# Scene calibration with one or two eye cameras

Use the headset **off your face** for the hardware steps. Each camera needs to see its own print at the same time. Use the large print for the outward lens and one small print per active eye. The two inward lenses never need to see the outward print. The rigid Y gives their separate images a common frame of reference.

![The scene print on the forward T and the two inward targets on a separate Y stand](rig.png)

## Open the interactive assembly

Sign in, open **Scene tracking**, select **New rig** and the active cameras, then open **3D assembly**. In the Expo app choose the eye layout and open the guide. The left and right labels always refer to the wearer. Or build the offline guide locally with Bun from the repository root.

```sh
cd frontend
bun install --frozen-lockfile
bun apps/web/scripts/rig-assembly/build.ts
```

Open `frontend/apps/web/public/calibration/assembly.html` in a WebGL 2 browser. It runs offline without permissions or camera access. The [source model](../../frontend/apps/web/scripts/rig-assembly/model.js) uses millimeters. The [builder](../../frontend/apps/web/scripts/rig-assembly/build.ts) gets its patterns from the same OpenCV boards as the printable sheets. The normal frontend build also generates the guide.

Choose **Left only** or **Right only** to remove the unused camera, rear arm and small card. Keep the forward stem and scene print in both cases. Choose **Both** for the full Y. Try **Top**, **Stand**, **Eye targets** and **Camera views**. Change the mounts independently. The degree menus rotate the sensors. The readings below show how to turn each *card*. Press **Play** to see four example poses, or drag to inspect the clearances. The model illustrates a starting geometry. It cannot measure a particular headset or send values to the wizard.

Saved rigs open on **Near & far** with the stand removed. Choose **Assembly** to revisit the hardware. Move the target in depth or across the scene. The close-up shows how the eyes turn. The scene view shows where to put the cursor. Watch the change in the angle between the two sight lines. If it gets very small, precise distance becomes difficult to estimate.

## Make the stand

![Top view from the wearer side. The T is ahead, C is below the bridge and each short branch goes back toward one eye.](top.png)

1. Support the glasses independently. Lay a flat Y under them. Mark the junction **C** below the bridge. Leave clearance to move the Y without touching the frame, cables or optics.
2. Run one straight stem forward from C. Start with **120 mm** to the center of one **76 mm** crossbar. Make the distance adjustable. Put the large grid upright, centered **62 mm** above the crossbar and facing back toward the outward lens. Use the normal scene focus. Slide the T or move the card along the bar if needed, then measure its final position.
3. Run one straight arm per active eye back toward the wearer, 45° from straight back on that eye’s side. Mark a point **30 mm back and 30 mm sideways** on each arm, about **42.43 mm along the arm**. Extend the wire beyond the marks for attachment. Center the small printed grids **40 mm above** the marks. Place a removable clip behind each card. Keep the grid surface flat and its white border clear.
4. Aim each print at its matching lens. Use a clip that can turn and tilt. For a low lens, tip the top of the print toward the lens. For a lens near the nose, swivel the print inward. A print seen edge-on will fail. Confirm clearance at every hold.

### Identify the cards

Use the existing compact set. Measure across all seven checker squares on each print, excluding white margins and any extra cardboard. Check the height across five squares too. Their ratio should be 7 to 5. Keep O at upper left, X at upper right and Y at lower left **as seen looking at the printed face**. The letters mark directions. Measure to the corners of the checker pattern itself.

| Matching camera | Marker IDs | Example grid | Example cut card |
| --- | --- | --- | --- |
| Wearer's left | 128–144 | 28 × 20 mm | 36 × 28 mm |
| Wearer's right | 256–272 | 28 × 20 mm | 36 × 28 mm |
| Outward scene | 384–400 | 56 × 40 mm | 72 × 56 mm |

The two small prints have different IDs. If O is near the lower right, turn that print half a turn. Confirm each role with a capture and label the backs. Enter one square’s side length, calculated as checker width divided by seven. Never estimate that length from the photo.

![Simulated left, right and scene feeds with one matching grid each](feeds.png)

## Capture in order

1. **Check visibility before bending permanent joints.** Fix the glasses on the bench. Connect the scene lens and every active eye lens. Choose the final resolution, orientation and focus. Hold the temporary clips in place. In each preview look for the full grid and white margin. Try a capture per role. Aim for at least **24 pixels per square**, or **32 in dim light**. The detector requires eight usable corners out of 24. Improve light and focus, increase native resolution or reduce the distance while keeping the grid sharp if a capture fails.
2. **Fit each lens.** Unclip one matching card at a time. Capture the center, all four corners and all four edges, with additional shots tilted around both axes by about 15–35°. Vary distance within the sharp range. Keep the lens still. Take at least ten distinct views per lens. Allow extra edge shots for independent checks. Repeat for each camera. This step needs the same prints, without the stand.
3. **Lock and measure.** Clip the prints back on. Stand at T looking toward C. Positive X is your right, Y is up, Z runs from C to T. Measure signed angles from +Z toward +X. The example branches are **+135° left, −135° right** by wearer role. The example stem is 10 mm from C to the housing edge and 110 mm from there to T, parallel to the stem. Enter your own measurements and the signed lateral grid offset on the crossbar.
4. **Describe the printed surfaces.** For a swivel, measure the signed top-view angle from O to X. Positive tilt points the print down. Measure to the paper surface, allowing for cardboard and clips. Keep the top edge horizontal and the scene print upright and square to the stem. The wizard assumes this geometry. Camera roll and branch angles alone do not describe it.
5. **Align the views.** Capture the whole fixture level, turned about 5° one way, turned 5° the other way from level, then centered and tipped up 5°. Only move the locked stand between captures. All active cameras must see their own cards at every hold. The four poses in **Play** are examples. Adjust motion for clearance and visibility. Capture at least four distinct synchronized poses.
6. **Save a named rig.** The service detects cards in the JPEGs you explicitly capture. It fits and stores the camera geometry when you save. A low pixel residual cannot rule out a wrong ruler measurement. Recheck dimensions and use a new hardware calibration if any lens, camera mount, focus, orientation or resolution changes.
7. **Lock the eyes.** Remove the whole stand. Wear the glasses, connect the matching cameras, sweep slowly with your eyes and lock each model. Keep the head still. Select the target in the preview, then fixate the actual object. On web and desktop click **Record hold**. A tap starts the hold on mobile.
8. **Check the wearer.** A saved rig starts in **Check saved fit** mode. One or more new holds test the existing correction without overwriting it. Only choose **New fit** to replace it. For a new fit use two or more targets, then **Verify and save**. With two targets the first sets the offset. The final target always stays separate for validation. More training targets distributed across both axes can also correct gain.

### Check near and far

Open **3D assembly → Near & far**. Use a small high-contrast dot at eye height directly ahead of your nose. If the scene camera sits on a rim, this dot can shift across the scene image as its distance changes. Select its actual centre each time. On web and desktop, the arrow keys move the marker by a quarter of a sensor pixel. Hold Shift for five pixels.

- **Stereo.** Start with a mark about 350 mm forward and another at 1,500 mm. Measure straight forward from the scene lens to each target plane in millimetres. Enter this axial depth for **each** hold. A diagonal tape length to an off-centre mark overstates it. The marks may occupy the same image pixel if their expected convergence angles differ by at least 2°. Otherwise separate them by at least 2° in the image. Move the near object aside to see the far one.
- **One eye.** For a flat work surface enter **Working plane** once before the first hold. Use distinct marks on that surface. To use a different distance, enter it when checking the saved plane fit. The change applies to that session. The camera cannot infer whether an object is above or behind this surface.
- **Direction only.** Leave distances blank at the start of a new fit. Separate marks by at least 2°. Use the intended working distance. To add distances to an old direction-only profile, explicitly start a new fit.

Use **Check saved fit** with one mark for a spot check, or record both before submitting to test both distances. Neither mark retrains the fit. The result shows the worst scene angle across all holds and, in stereo depth mode, the worst relative depth error. Open the eye button for the median reported distance, usable frame count and worst angle at the nearest and farthest marks. The live uncertainty rule can hide a distance even when the check passes.

Use **Check again** to repeat the near mark after the far one. Check fresh objects at each working distance, including left, centre and right. If a check fails, inspect focus, camera assignments, ruler measurements and pupil visibility first. The stored correction remains intact. Repeat the check if the session expires before you start tracking.

The software accepts measured distances from 80 to 10,000 mm. This is an input range, not a camera specification. The eye rays become nearly parallel at long distances. A small angle error can move a range estimate by metres even with a good cursor. The range disappears when the estimated uncertainty is too large. A blank result is missing data. Include it in coverage.

## Example swivel readings

Use only for the illustrated mounting geometry. The joint angles alone cannot determine the card faces.

| Lens position | Left O → X | Right O → X | Tilt |
| --- | --- | --- | --- |
| Outer rim | +135° | +45° | 0° |
| Bottom | +90° | +90° | +45° |
| Near nose | +45° | +135° | 0° |

## Reproduce the checks

From `frontend`, run `bun test tests/scene-eye-tracking` for the tracking and calibration suite. With Chrome and WebGL 2 available, run `bun run test:assembly` for the [browser and OpenCV test](../../frontend/tests/scene-eye-tracking/verify-assembly.ts).

The browser test uses 640 × 480 simulated images. It first fits each lens from up to 36 perspective-warped, blurred JPEG views. It then decodes four holds from the actual rendered model for 27 mount combinations and three extra roll cases, checking both known and estimated lens models against the specified 3D centers. The virtual cameras use a pinhole model with focal lengths of 415 px for the eyes and 430 px for the scene. These tests cannot establish the actual minimum focus distance, lens distortion, motion blur, frame timing, mount stiffness, pupil visibility or wearer accuracy. Verify those on the real hardware.

### Simulate the eyes and scene cursor

![Detected contours in simulated grayscale eyes and the measured gaze inside the target ring](measured-scene.png)

From `frontend`, run `bun run test:eyes`. Open `reports/eye-simulation.html` locally and choose a camera test. Play or step through the samples with the slider and arrow keys. The orange ring is the target. The teal point is the measured scene position. The L and R arrows show the horizontal and vertical components of the optical axes before the wearer correction. The three numbers under each eye are its X, Y and Z direction in scene camera coordinates. The replay slows down the source frames for inspection.

The [eye renderer](../../frontend/apps/web/scripts/rig-assembly/eye-camera.ts) casts rays through a pinhole onto a spherical eye with a tilted iris, a 4.7 mm pupil, a reflection and a simplified lid. It applies exposure, shading, blur, sensor noise and optional one-bit quantization **before** tracking. It uses the mount positions in the assembly. Only RGBA camera pixels go into the pupil detector. The [runner](../../frontend/tests/scene-eye-tracking/eye-simulator/run.ts) fits both eye models from a sweep, collects five training targets and checks a sixth with the production server solver. The next six directions supply only live test data.

- The ordinary matrix supplies camera geometry and known fixation bearings. Its clocks simulate capture time. It does not benchmark real camera, USB or processor throughput. The separate timing tests include delayed, staggered, duplicated and dropped frames.
- The assembly test also takes one right-side scene camera and outer pair all the way from estimated lenses, four rendered Y poses and six fixation targets (two from monochrome JPEGs) to simulated eye pixels and a measured scene cursor. It reuses a stationary scene target bearing within each hold. Calibration is direction-only. Depth, glasses slippage, corneal refraction, different eye anatomy and human fixation errors require separate measurements.
- The replay lists every case, including blocked calibrations. Images are compressed only for playback. Error is computed on uncompressed input and counts only valid gaze outputs. Read it alongside coverage and worst error. A missing result never counts as a perfect hit.
- Run `bun run test:distances` for near and far objects, then `bun run test:fixture` for the same sweep using camera parameters fitted from the compact JPEG cards and the rendered assembly. See [distance results and limits](platform-tests.md).

### Start on real hardware

1. Begin with the sharpest stable settings, preferably 640 × 480 or higher. Use Auto with zero threshold bias. Check each pupil across the sweep and check that the camera can distinguish the pupil from the iris. Grayscale can work. Hard thresholding can erase the boundary. Improve lighting and focus before reducing resolution.
2. With the current small cards, try to get **32 pixels per checker square** in dim light, about 224 pixels across seven squares. In synthetic frames 24 px worked with moderate blur but failed with a harder combination of dim light and blur. Another print size is unnecessary if the existing cards are in focus and consistently decoded.
3. Aim for at least 5 synchronized frames per second for setup and prefer a higher rate for motion. A hold requires at least eight distinct samples covering 720 ms for all active cameras. At 5 FPS that takes at least 1.4 seconds. A gap over 350 ms restarts the hold. Sustained 2 FPS cannot satisfy it. The web and desktop capture window is ten seconds. Mobile waits up to five seconds.
4. Remove the Y before wearing the glasses. After calibration, check several additional points in the center and toward each edge. Repeat in your intended lighting and after reseating the glasses. Record misses, worst error, time to recover and lost frames. If one eye vanishes, the cursor should disappear. Refit if there is a consistent offset or the edge error is too large for the task.

See the [card stress matrix](card-stress.md) and [cross-platform results](platform-tests.md). These synthetic checks are regression tests. They provide no calibrated profile for a particular wearer.
