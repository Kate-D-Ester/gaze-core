# Archived dual-eye workspace

The current [Scene setup](../../docs/scene-camera-eye-tracking.md) uses signed-in rigs and server projection. This note describes the retired local workspace. Its data formats remain available for compatibility tests.

The dual-eye workspace uses the web scene calibration and binocular geometry engine, bundled into `src/domain/binocular/web-scene-core.js`. Rebuild that bundle with `bun run scripts/build-binocular-core.ts` after an intentional change to the web engine. This does not modify the web app.

Choose two eye sources and one scene source, connect them, adjust each eye region, and lock both eye models before starting calibration. Complete the depth passes and independent accuracy check before recording. Camera choices and eye settings are remembered; a calibration profile is tied to its camera and setup. If the fitted eye models differ when a profile is loaded, run its accuracy check again.

Recording saves the three videos, paired gaze data, both raw eye-observation streams, and capture-gap metadata. Available exports include JSON, gaze and eye CSV files, and an oriented scene heatmap. Native video artifacts contain their first-frame timebase and timestamp; the Android timestamp denotes encoder submission, not an exact MP4 presentation timestamp.

Three simultaneous physical sources depend on the phone, operating system, camera combination, USB power and bandwidth. An Android background recording can continue when the app is not visible; on iOS capture pauses in the background and resumes with a recorded gap. If the interface reloads while native recording remains active, video can continue but gaze measurements require recalibration after the recording stops. Validate full background capture and the chosen camera combination on the intended device.
