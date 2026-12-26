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

## What runs

The fixtures render a seven-position ChArUco wearer card sequence and inward eye images from the same physical targets. OpenCV finds the board from native-resolution pixels. The production tracking engine locks from a synthetic pupil sweep and derives rays from the rendered eyes. Expected eye angles come from the simulated camera basis. Expected scene pixels come from independent pinhole projection of the physical target.

The first five positions fit wearer correction, the sixth validates it and the seventh tests live gaze. The solver receives detected card centers and, for stereo, measured axial depth. The simulation supplies known lens intrinsics and mount poses. Hardware alignment, real card printing and user taps remain separate checks.

The production web and desktop `readRays` function reads the tracker output from simulated controller snapshots and checks synchronization. The shared client serializes the holds in website cookie and desktop bearer configurations. Mobile runs its actual frame pairing and hold collector with simulated native observations, then uses the mobile client entry point. The suite intercepts HTTP, compares the web and desktop payloads, parses requests with the backend schema and runs the server solver in process. A fake socket exercises ticket exchange, ordering, backpressure, invalid predictions and session expiration. No app UI, actual transport, camera, native tracker, account or device is exercised.

## Reference run

All targets are 600 mm forward. Default eye and scene widths are 320 and 640 pixels at 30 FPS. All images are 4:3. Blur is Gaussian with sigma 1.45 px. The dim case uses 30% exposure, gradient, sigma 1 px and deterministic noise. Values below are maxima, rounded up where necessary. A rejected calibration produces no live prediction.

| Scenario | Calibration outcome | Validation ° | Live worst px | Solver frames | Mobile pairs |
| --- | --- | ---: | ---: | ---: | ---: |
| Clear | Stereo | 0.181 | 0.131 | 25/25 | 25/25 |
| Left blur | Stereo | 0.067 | 0.353 | 25/25 | 25/25 |
| Right blur | Stereo | 0.182 | 0.797 | 25/25 | 25/25 |
| Scene blur | Stereo | 0.181 | 0.145 | 25/25 | 25/25 |
| Both eyes blurred | Depth rejected, direction passed | 0.056 | 0.915 | 25/25 | 25/25 |
| All blurred | Depth rejected, direction passed | 0.056 | 0.925 | 25/25 | 25/25 |
| Clear 5 FPS | Stereo | 0.031 | 0.234 | 9/9 | 9/9 |
| Dim noisy 5 FPS | Stereo rejected on accuracy | — | — | — | — |
| Mixed rates and drop | Stereo | 0.155 | 0.665 | 10/51 | 4/51 |
| Left only, bottom mount, 256/320 px, 3 FPS | Direction | 0.044 | 0.238 | 9/9 | 9/9 |
| Right only, nose mount, 640/1280 px | Direction | 0.011 | 1.290 | 25/25 | 25/25 |

The mixed outer and bottom mounts calibrate at 30 FPS before live rates change to 3 FPS left, 5 FPS right and 30 FPS scene. One scheduled left capture is dropped. The solver can consume repeated eyes within its 100 ms skew limit. Mobile also requires new timestamps on both eyes. The web and desktop React stream hook has its own deduplication step outside this simulation, so the solver count does not predict displayed frame rate. The test checks that fresh pairs resume after the gap.

Maximum raw eye error reached 3.822° and maximum card center error stayed below 0.292 mm. The dim stereo fit failed the 0.5° gate with 1.088° worst scene error and 1.347° worst eye error. Direction-only retries on both blur cases are explicit test calls. They do not establish automatic fallback in any app.

The suite also rejects blank cards, noise-only sweeps, missing eyes, stale frames and image data in live frame payloads. Treat these deterministic results as regression evidence for this geometry and seed. Repeat on physical rigs across distances, lighting and motion before inferring field accuracy.

Eight of eleven cases passed their first fit. Two more passed a separate direction-only retry. Across the ten accepted runs, the largest angular error on the seventh target was 0.110° rounded up. These tests use one depth and a single live test target per case. They give no upper bound on a wearer's tracking error.

## Additional simulations

From the repository root with backend, frontend and mobile dependencies installed, run

```sh
(cd "mobile app" && bun scripts/build-eye-tracker.ts)
(cd frontend && bun tests/scene-eye-tracking/verify-mobile-worker.ts)
(cd frontend && bun run test:eyes)
```

The first test runs the bundled mobile tracking page in Chrome with a simulated native message bridge. Both streams locked, produced unit directions, suppressed output during loss and recovered. The test sent 84 left and 49 right JPEG observations. It does not run the native app or camera drivers.

The second command builds [the eye replay](README.md#simulate-the-eyes-and-scene-cursor) and tests a different 26-case matrix with known geometry and held-out gaze directions. Seven calibrations passed, covering color, grayscale, dim, angled bottom, rotated nose, mixed mounts and binary eye imagery. All seven showed 30/30 live samples with a worst error of 0.350° rounded up, suppressed output during simulated loss and recovered on all five subsequent samples. The other 19 cases produced no live prediction. Nine exceeded the angular limit, six lacked an eye lock, three lacked a synchronized hold and one had an unstable eye correction. A binary eye result says nothing about [binary scene cards](card-stress.md).

The 0.5° threshold applies to validation samples. A point can still miss by more on an unseen target or after a change in fit, optics, pose or working distance. Verify the result against additional targets on the actual glasses.
