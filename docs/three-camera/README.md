# Three-camera calibration with a wire Y

Use the headset **off your face** for the hardware steps. Each camera needs to see its own print at the same time. The three cameras can point in completely different directions. The rigid Y gives their separate images a common frame of reference.

![The scene print on the forward T and the two inward targets on a separate Y stand](rig.png)

## Open the interactive assembly

In **Scene camera eye tracking → Rig setup → Measure a new rig**, select **Explore the 3D stand and camera placements**. Or build the offline guide locally with Bun from the repository root.

```sh
cd frontend
bun install --frozen-lockfile
bun apps/web/scripts/rig-assembly/build.ts
```

Open `frontend/apps/web/public/calibration/assembly.html` in a WebGL 2 browser. It runs offline without permissions or camera access. The [source model](../../frontend/apps/web/scripts/rig-assembly/model.js) uses millimeters. The [builder](../../frontend/apps/web/scripts/rig-assembly/build.ts) gets its patterns from the same OpenCV boards as the printable sheets. The normal frontend build also generates the guide.

Try **Top**, **Y stand**, **Eye cards** and **Camera views**. Change the mounts independently. The degree menus rotate the sensors. The readings below show how to turn each *card*. Press **Play** to see four example poses, or drag to inspect the clearances. The model illustrates a starting geometry. It cannot measure a particular headset or send values to the wizard.

## Make the stand

![Top view from the wearer side. The T is ahead, C is below the bridge and each short branch goes back toward one eye.](top.png)

1. Support the glasses independently. Lay a flat Y under them. Mark the junction **C** below the bridge. Leave clearance to move the Y without touching the frame, cables or optics.
2. Run one straight stem forward from C. Start with **120 mm** to the center of one **76 mm** crossbar. Make the distance adjustable. Put the large grid upright, centered **62 mm** above the crossbar and facing back toward the outward lens. Use the normal scene focus. Slide the T or move the card along the bar if needed, then measure its final position.
3. Run two straight arms back toward the wearer, 45° either side of straight back. Mark a point **30 mm back and 30 mm sideways** on each arm, about **42.43 mm along the arm**. Extend the wire beyond the marks for attachment. Center the small printed grids **40 mm above** the marks. Place a removable clip behind each card. Keep the grid surface flat and its white border clear.
4. Aim each print at its matching lens. Use a clip that can turn and tilt. For a low lens, tip the top of the print toward the lens. For a lens near the nose, swivel the print inward. A print seen edge-on will fail. Confirm clearance at every hold.

### Identify the cards

Use the existing compact set. Measure across all seven checker squares on each print, excluding white margins and any extra cardboard. Check the height across five squares too. Their ratio should be 7 to 5. Keep O at upper left, X at upper right and Y at lower left **as seen looking at the printed face**. The letters mark directions. Measure to the corners of the checker pattern itself.

| Matching camera | Marker IDs | Example grid | Example cut card |
| --- | --- | --- | --- |
| Wearer's left | 128–144 | 28 × 20 mm | 36 × 28 mm |
| Wearer's right | 256–272 | 28 × 20 mm | 36 × 28 mm |
| Outward scene | 384–400 | 56 × 40 mm | 72 × 56 mm |

The two small prints have different IDs. Check each one with its intended camera, then label the backs.

![Simulated left, right and scene feeds with one matching grid each](feeds.png)

## Capture in order

1. **Check visibility before fixing the wire.** Connect both eye feeds and the scene feed. Mark every adjustable mount. Choose the final resolution, orientation and focus. Use **Check all three cards together** and move the Y slightly. Watch for three stable corner overlays. Aim for about **24 pixels per checker square or more** and many corners distributed across the grid. The detector requires at least eight usable corners out of 24. A single successful frame gives little evidence of stability. If necessary, reduce glare, improve focus or lighting, increase the actual capture resolution, or move a card closer while sharp. Digital enlargement cannot restore missing detail.
2. **Fit each lens separately.** Take the cards out of their clips. Use Left, Right, then Scene. Start automatic capture and move that lens's matching card through the center, edges and corners. Vary distance within the sharp range and tilt around both axes by about 15–35°. Pause for capture. Collect at least ten distinct views per lens, adding more until coverage and the held-out tests pass. Keep the cameras fixed. The small prints work only if the codes remain sharp across the field.
3. **Lock and measure.** Put the cards back and lock every clip. For the wire method, stand at the T looking toward C. +X is your right, +Y is up, +Z runs from C to the T. Measure signed angles from +Z toward +X. The example branches are **+135° left, −135° right** by wearer role. The camera's roll is separate. The example stem uses 10 mm from C to the housing edge and 110 mm from there to the T, measured parallel to the stem. Their sum locates the T. Use your own measurements. Measure the lateral grid offset along the crossbar, positive toward +X.
4. **Describe each printed surface.** Choose the wire side when the card lies along its arm. For a swivel, measure the signed top-view direction from O to X. Positive tilt points the print downward. Measure to the front of the paper, including any clip or cardboard offset. For an off-branch center, sloping top edge, or turned scene print, choose **Measure each card corner** and enter the three grid corners in the same coordinates.
5. **Align all three.** Start capture, hold level, turn the whole stand about 5° one way, turn 5° the other way from level, then return to center and tip up 5°. Pause until each pose registers. Keep the headset fixed and never flex the arms. Adjust the amount of motion to keep all three patterns in view. Collect at least four distinct holds. Stale frames, insufficient motion and inconsistent geometry can block a fit.
6. **Check scale and save.** Compare estimated center-to-center lens distances against the frame. A common scale mistake can produce a low pixel error with wrong millimeters. Remeasure if the distances disagree. Record the scene mount in the profile name and label both eye mounts. Repeat hardware calibration if any camera moves or focus, capture mode or image orientation changes.
7. **Fit the wearer.** Remove the stand, put on the glasses, select the eye regions and fit both eye models. Use **Open screen card** for alignment and the independent second-dot check without more prints. With no ruler measurement this estimates direction only. For a depth estimate, expand **Add a measurement for depth** and enter the displayed width of all nine squares in millimeters. Validate depth separately at known distances. Check additional unseen targets near the middle and edges, including after taking the glasses off and putting them back on. Compare recorded gaze with known points at the intended working distances. Decide the acceptable error for the task before relying on the system.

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

The [eye renderer](../../frontend/apps/web/scripts/rig-assembly/eye-camera.ts) casts rays through a pinhole onto a spherical eye with a tilted iris, a 4.7 mm pupil, a reflection and a simplified lid. It applies exposure, shading, blur, sensor noise and optional one-bit quantization **before** tracking. It uses the mount positions in the assembly. Only RGBA camera pixels go into the pupil detector. The [runner](../../frontend/tests/scene-eye-tracking/eye-simulator/run.ts) fits both eye models from a sweep, collects two distinct fixations and exercises the production scene session. One point fits the offsets and the second independently checks the result. The six subsequent directions are excluded from both holds.

- The ordinary matrix supplies camera geometry and known fixation bearings. Its clocks simulate capture time. It does not benchmark real camera, USB or processor throughput. The separate timing tests include delayed, staggered, duplicated and dropped frames.
- The assembly test also takes one right-side scene camera and outer pair all the way from estimated lenses, four rendered Y poses and two monochrome JPEG screen targets to simulated eye pixels and a measured scene cursor. It reuses a stationary scene target bearing within each hold. Calibration is direction-only. Depth, glasses slippage, corneal refraction, different eye anatomy and human fixation errors require separate measurements.
- The replay lists every case, including blocked calibrations. Images are compressed only for playback. Error is computed on uncompressed input and counts only valid gaze outputs. Read it alongside coverage and worst error. A missing result never counts as a perfect hit.

### Start on real hardware

1. Begin with the sharpest stable settings, preferably 640 × 480 or higher. Use Auto with zero threshold bias. Check each pupil across the sweep and check that the camera can distinguish the pupil from the iris. Grayscale can work. Hard thresholding can erase the boundary. Improve lighting and focus before reducing resolution.
2. With the current small cards, try to get **32 pixels per checker square** in dim light, about 224 pixels across seven squares. In synthetic frames 24 px worked with moderate blur but failed with a harder combination of dim light and blur. Another print size is unnecessary if the existing cards are in focus and consistently decoded.
3. Aim for at least 5 synchronized frames per second for setup and prefer a higher rate for motion. A hold requires at least eight distinct samples covering 720 ms for all three cameras. At 5 FPS that takes at least 1.4 seconds. A gap over 350 ms restarts the hold. Sustained 2 FPS cannot satisfy it. An unstable fixation can settle within the ten-second capture window.
4. Remove the Y before wearing the glasses. Follow the two screen dots, then check several additional points in the center and toward each edge. Repeat in your intended lighting and after reseating the glasses. Record misses, worst error, time to recover and lost frames. If one eye vanishes, the cursor should disappear. Refit if there is a consistent offset or the edge error is too large for the task.

These synthetic checks are regression tests. They provide no calibrated profile for a particular wearer.
