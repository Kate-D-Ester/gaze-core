# Scene tracking regression tests

From the checkout root with Bun and each workspace's locked dependencies installed, run

```sh
(cd frontend && bun test ./tests/scene-eye-tracking/cross-platform)
```

For the focused TypeScript check, first generate the mobile client's declaration files using the mobile project's normal type generation step.

```sh
(cd "mobile app" && bun run tsc -p tsconfig.scene.json)
(cd frontend && bun run tsc -p tests/scene-eye-tracking/cross-platform)
```

## Near and far objects

From `frontend`, run `bun run test:distances` for the image-to-ray sweep. Run `bun run test:assembly` followed by `bun run test:fixture` for the scenario that first solves the rig from rendered compact cards. The last two commands use Chrome and WebGL 2. Each distance run prints JSON with per-distance counts, means and maxima. Distance error is a fraction of true forward distance.

The stereo sweep uses a single offset at 350 mm and an independent check at 1,500 mm. These objects occupy the same scene pixel. The solver has to distinguish them by convergence. It then follows eight other directions at each of 14 distances without a refit. After seven settling frames per direction, all three subsequent frames count toward coverage. The 14 stereo configurations vary scene position, eye placement, resolution, focus, light, quantization and timing. Two more configurations test each single eye. The simulator supplies known optics and mounts for this sweep.

| Forward distance | Cursor frames | Mean angle | Worst angle | Distance frames | Mean absolute distance error |
| --- | ---: | ---: | ---: | ---: | ---: |
| 20 cm | 244/336 | 0.067° | 0.284° | 244/336 | 0.69% |
| 25 cm | 273/336 | 0.068° | 0.272° | 273/336 | 0.73% |
| 35 cm | 300/336 | 0.061° | 0.250° | 300/336 | 0.94% |
| 1.5 m | 335/336 | 0.065° | 0.261° | 313/336 | 3.41% |
| 3 m | 336/336 | 0.065° | 0.220° | 195/336 | 4.12% |
| 5 m | 333/336 | 0.054° | 0.234° | 36/336 | 2.56% |
| 10 m | 326/336 | 0.055° | 0.181° | 3/336 | 0.40% |
| All 14 distances | 4,448/4,704 | 0.060° | 0.428° | 3,029/4,704 | 1.90% |

The angle measures the difference between the true scene bearing and the bearing reconstructed from the returned pixel. Distance measures scene Z. Each mean includes only frames with that output. For example, at 10 m the distance statistic describes just three frames. The largest reported distance error across the stereo sweep was 14.21%. The largest angular error occurred at 50 cm. A clear 640 px eye pair with a 1,280 px scene gave both outputs on 264/264 frames from 25 cm to 5 m, with 0.015° mean and 0.042° peak angle.

**Single eye.** The left and right cases used a 600 mm fit and independently verified each new, user-supplied plane. They returned 669/672 pixels with 0.039° mean and 0.245° peak error. Neither measured depth. Supplying the wrong plane can shift the cursor even with a precise eye vector.

**Different wearers and scene positions.** A separate geometry test uses exact eye vectors with optical-axis offsets, a distorted scene lens, eye-centre spacings of 52, 60, 68 and 72 mm and scene offsets of −33, 0 and +33 mm. All twelve configurations recovered known pixels and depths at 25 cm, 5 m and 7.5 m. This isolates the server geometry. Actual pupil visibility at each spacing still depends on the mount and the wearer.

**Compact card setup.** The JPEG fixture estimates lenses and poses from 7 × 5 grids with 4 mm eye squares and 8 mm scene squares. The outward lens sits 33 mm right of the bridge. Both eye cameras sit on the outer rims. All three views are 640 × 480. From 25 cm to 5 m it returned 252/264 pixels and distances with 0.078° mean and 0.137° peak angle. Mean distance error was 1.00%, worst 6.08%. At 25 cm only 15/24 frames survived. For some off-centre targets one pupil turned nearly edge-on. At 5 m all 24 survived.

**Straight ahead of the bridge.** The second fixture run placed both reference marks at eye height on the bridge line. It checked the saved fit at 25 cm and 3 m. Across eight holds alternating near and far, the scene cursor and distance appeared on 200/200 settled frames. Mean angle was 0.038° at 25 cm and 0.123° at 5 m. Peak angle across the sequence was 0.138° and peak distance error was 2.77%. This sequence includes repeated positions and the two check holds. It demonstrates stability in this synthetic setup.

**Verification policy.** One or more marks test a saved correction unchanged. A measured stereo check fails above 10% RMS or 20% worst relative distance error, or if the scene or either eye exceeds 0.5°. Live estimates have a separate sensitivity check. At shallow convergence the cursor can remain useful even when range is too uncertain to show. See the [server triangulation](../../backend/src/scene/stereo.ts) and [verification tests](../../backend/src/scene/solve.test.ts).

**Rapid switches.** A separate [transition test](../../frontend/tests/scene-eye-tracking/cross-platform/distance.test.ts) alternates 25 cm and 5 m across central and off-axis marks at 30 FPS. It counts every frame, including the first after a switch. The server compares recent eye rotation with the gap between the camera timestamps. Synchronized views gave 72/72 points. Delaying either eye by one frame gave 50/72 points, with the rest withheld. The first frame in each delayed stream lacked one eye. The cursor was present by the third frame of each hold. The largest displayed error across the two streams was 0.055°. A separate socket test exercises rejection and recovery. This motion check relies on accurate timestamps and an earlier sample. It cannot detect all cases of unobserved movement or compensate for unsynchronized hardware.

All runs use a spherical eye and repeatable optics. They omit human fixation variation, corneal refraction, slipping frames and real target-selection errors. A real-world accuracy claim needs independent measurements with people wearing the hardware. Follow the [physical check](README.md#check-near-and-far), include lost frames, and repeat after reseating.

## What the cross-platform test runs

The fixtures render a seven-position ChArUco wearer card sequence and inward eye images from the same physical targets. OpenCV finds the board from native-resolution pixels. The production tracking engine locks from a synthetic pupil sweep and derives rays from the rendered eyes. Expected eye angles come from the simulated camera basis. Expected scene pixels come from independent pinhole projection of the physical target.

The first five positions fit wearer correction, the sixth validates it and the seventh tests live gaze. The solver receives detected card centers and, for stereo, measured axial depth. The simulation supplies known lens intrinsics and mount poses. Hardware alignment, real card printing and user taps remain separate checks.

The production web and desktop `readRays` function reads the tracker output from simulated controller snapshots and checks synchronization. The shared client serializes the holds in website cookie and desktop bearer configurations. Mobile runs its actual frame pairing and hold collector with simulated native observations, then uses the mobile client entry point. The suite intercepts HTTP, compares the web and desktop payloads, parses requests with the backend schema and runs the server solver in process. A fake socket exercises ticket exchange, ordering, backpressure, invalid predictions and session expiration. No app UI, actual transport, camera, native tracker, account or device is exercised.

## Reference run

All targets in the seven-position test are 600 mm forward. Default eye and scene widths are 320 and 640 pixels at 30 FPS. All images are 4:3. Blur is Gaussian with sigma 1.45 px. The dim case uses 30% exposure, gradient, sigma 1 px and deterministic noise. Values below are maxima rounded to three decimals.

| Scenario | Calibration outcome | Validation ° | Live worst px | Solver frames | Mobile pairs |
| --- | --- | ---: | ---: | ---: | ---: |
| Clear | Stereo | 0.035 | 0.341 | 25/25 | 25/25 |
| Left blur | Stereo | 0.080 | 0.490 | 25/25 | 25/25 |
| Right blur | Stereo | 0.049 | 0.072 | 25/25 | 25/25 |
| Scene blur | Stereo | 0.034 | 0.330 | 25/25 | 25/25 |
| Both eyes blurred | Stereo | 0.086 | 0.119 | 25/25 | 25/25 |
| All blurred | Stereo | 0.086 | 0.118 | 25/25 | 25/25 |
| Clear 5 FPS | Stereo | 0.035 | 0.340 | 9/9 | 9/9 |
| Dim noisy 5 FPS | Stereo | 0.200 | 1.183 | 9/9 | 9/9 |
| Mixed rates and drop | Stereo | 0.024 | 0.149 | 10/51 | 4/51 |
| Left only, bottom mount, 256/320 px, 3 FPS | Direction | 0.046 | 0.078 | 9/9 | 9/9 |
| Right only, nose mount, 640/1280 px | Direction | 0.012 | 0.605 | 25/25 | 25/25 |

The mixed outer and bottom mounts calibrate at 30 FPS before live rates change to 3 FPS left, 5 FPS right and 30 FPS scene. One scheduled left capture is dropped. The solver can consume repeated eyes within its 100 ms skew limit. Mobile also requires new timestamps on both eyes. The web and desktop React stream hook has its own deduplication step outside this simulation, so the solver count does not predict displayed frame rate. The test checks that fresh pairs resume after the gap.

Maximum raw eye error reached 0.524° and maximum card center error stayed below 0.292 mm. All eleven cases passed the first fit. The largest angular error on the seventh target was 0.139°. Each case uses only one depth and a single live test target.

The suite also rejects blank cards, noise-only sweeps, missing eyes, stale frames and image data in live frame payloads. Treat these deterministic results as regression evidence for this geometry and seed. Repeat on physical rigs across distances, lighting and motion before inferring field accuracy.

## Additional simulations

From the repository root with backend, frontend and mobile dependencies installed, run

```sh
(cd "mobile app" && bun scripts/build-eye-tracker.ts)
(cd frontend && bun tests/scene-eye-tracking/verify-mobile-worker.ts)
(cd frontend && bun run test:eyes)
```

The worker test runs the bundled mobile tracking page in Chrome with a simulated native message bridge. Both streams locked, produced unit directions, suppressed output during loss and recovered. That phase sent 84 left and 49 right JPEG observations. A second sequence used 350 mm and 1,500 mm references, followed by 70 settled live pairs. All 70 returned a cursor with a worst error of 0.031°. Each of 250, 600, 2,000 and 3,000 mm had 14/14 reported distances. At 5,000 mm, all 14 distances were withheld. Native camera drivers and device scheduling require a separate test.

The final command builds [the eye replay](README.md#simulate-the-eyes-and-scene-cursor) and tests a separate 26-case direction-only matrix with known geometry and held-out gaze directions. Ten fits passed, covering color, grayscale, dim, moderate blur, 256 px, 240 px, angled bottom, rotated nose, mixed mounts and binary eye imagery. Those runs returned 292/300 live samples with 0.299° worst error. They suppressed output during loss and recovered on all five subsequent samples. Six cases lacked an eye lock and ten lacked a synchronized hold. Severe defocus, darkness and high noise can prevent useful measurements altogether. See the separate [scene card tests](card-stress.md) for low-quality prints and camera feeds.

The 0.5° threshold applies to validation samples. A point can still miss by more on an unseen target or after a change in fit, optics, pose or working distance. Verify the result against additional targets on the actual glasses.
