# Gaze correction and calibration

These changes run locally in the browser. They do not change authentication, add a backend, upload camera frames, or persist new screen/remote calibration data.

## Shared click correction

Use the crosshair beside **Gaze offset**, or in the live preview. Look steadily at the intended target, then click it. Both axes update together. Escape cancels; the reset icon clears both axes.

For a scene camera, look at the **physical object** and click its location in the camera image. Looking at the preview itself is a different fixation. Position the pointer before looking at the physical target.

`features/gaze-correction` owns the coordinate conversion, short raw-sample history and overlay interaction. The sampler uses a median of distinct recent frames, rejects unstable or stale evidence and keeps off-screen measurements available for recovery. Scene clicks exclude letterboxing and use the already transformed image dimensions, so rotation and mirroring are not applied twice.

The result changes the actual normalized offset used by screen gaze, remote gaze, scene measurements and scene recording/export. It does not move only the display bubble. Screen/remote offsets last for the current calibration. Scene offsets can be saved with the existing local profile. A changed offset makes previous accuracy results inapplicable until a fresh validation checks it; resetting to the exact previously tested offset restores that result where the existing validation state supports this.

One click corrects translation. It cannot identify scale, rotation, nonlinear distortion, depth, or the true target without the user's correspondence. No accuracy claim is inferred from clicking.

## Remote webcam, mobile and full-face IR

All three paths append the same perspective basis to their calibrated feature vector. Under weak perspective, visible eye spacing varies approximately as `cos(yaw) / distance`. The shared features couple its inverse with both measured eye offsets, head position and head orientation. Existing model normalization and pretrained inputs remain unchanged.

This is a learned relative perspective correction, **not metric binocular triangulation or a complete parallax solution**. It needs calibration examples at the distances and poses in use. Extended calibration now explicitly asks for gentle nearer/farther movement; existing pose-support checks reject observations outside calibration support. Tiny/invalid scale and severe foreshortening are rejected. Eye-only IR/PCCR has no reliable face depth and receives no invented distance estimate.

Seeing two eyes does not by itself identify the screen plane, camera intrinsics, visual-axis offsets or real-world fixation depth. Exact geometric ray/screen intersection needs those measurements. The controlled tests establish that the new feature basis represents distance-dependent error that the old webcam basis could not; they do not establish human accuracy.

## Single near-eye camera: screen and scene

`eye-slippage.ts` estimates small image-plane translation using the projected center implied by diverse pupil-ellipse minor axes. It requires fully observed high-confidence ellipses, 2D movement, independent axis directions, strong fit support and agreeing independent windows. Translation is bounded by the ROI and locked model size. Accepted translation is subtracted before classic/manual and spatial/auto gaze projection. The pupil detector, measured ellipse and locked model are unchanged.

Weak evidence, fixation, blinks or frame drops do not invalidate calibration; they retain the last accepted correction. Resets happen when the source, ROI, model context or image dimensions change. Telemetry distinguishes collecting, stable, compensated and limited evidence. It does not mean calibration accuracy has been verified.

This approximation cannot recover camera rotation, depth changes, arbitrary six-degree-of-freedom headset slippage or corneal refraction. After reload there is no previous runtime reference to recover; loading a scene profile still requires a fresh accuracy check. New uncertainty must not be interpreted as proof that the old mapping remains aligned.

## Two near-eye cameras for screen and scene

Choose **Two cameras** in the Camera step. Connect one feed per eye, frame each pupil in its own preview, and lock both eye models. Scene mode then asks for the outward-facing camera. **Single camera** uses the existing setup, including the optional front camera for screen head tracking and the scene one-point estimate.

Start **Calibrate** once. In scene mode, follow the nine targets and alternate between closer and farther positions as prompted. During Hand calibration, also move your fingertip slowly nearer and farther during the center sweep. Keep all cameras fixed on the headset. The same run fits one mapping and checks five new locations. Screen calibration continues to use its existing setup.

Scene calibration attempts to fit both eye rays into a shared scene-camera frame, estimating the eye-to-camera placement and, if not supplied, the scene camera's field of view. It uses a 63 mm assumed eye spacing to set the scale, and assumes the eyes are level in the oriented scene image. This is a prior, not a measurement of the wearer's anatomy. A supplied scene camera field of view is optional. The result is accepted only when the fit is sufficiently constrained, has enough depth variation, and passes withheld-point checks; otherwise the app reports that it is using its empirical binocular mapping. Five fresh points check the selected mapping's scene-image accuracy, not its depth accuracy.

For a successful 3D Hand calibration, the median eye-to-target distance from the first steady fingertip hold becomes the unit-free reference (1.00×). Live gaze compares its distance from the midpoint between the modeled eyes with that reference. The reference is stored with the scene calibration profile; older profiles have no reference and need a new Hand calibration to establish one. The ratio is unavailable when the 3D fit, independent check, or current gaze is unavailable. It is an estimate, and the five-point image check does not verify depth accuracy.

The resulting distance is only an estimate: actual eye spacing, camera intrinsics and lens distortion are not measured, and gaze-ray noise has a large effect on depth, especially far away. The screen tracker and the scene fallback use a learned distance-dependent 2D correction. Capture and live gaze require fresh readings from both eyes; browser timestamps can be affected by transport latency. Saved binocular calibrations are tied to the two eye camera setups and output view. [Wearable eye-tracker survey](https://pmc.ncbi.nlm.nih.gov/articles/PMC6453044/) · [Multi-depth gaze calibration study](https://www.perceptualui.org/publications/mansouryar16_etra.pdf) · [Pupil Core implementation](https://github.com/pupil-labs/pupil/blob/master/pupil_src/shared_modules/gaze_mapping/gazer_3d/gazer_headset.py) · [Tobii Pro Glasses 3](https://www.tobii.com/resource-center/learn-articles/why-choose-tobii-pro-glasses-3-for-eye-tracking-research)

## Calibration error and the bubble

For the screen eye-only path, a regularized quadratic mapping is considered after nine distinct targets. It is selected only when holding out each complete target improves normalized RMS by at least 20% and 0.005. Direction-reversing fits are rejected; nonlinear extrapolation is bounded. Affine fitting remains the fallback, and partial calibration and physical head compensation retain their previous paths.

Scene calibration already compares multiple mapping families using held-out fixations. Its existing consistent-bias recovery remains available and requires fresh validation after applying the proposed correction. Small near-eye slippage and explicit click corrections now affect its input/mapped coordinates as well.

Live screen/remote views no longer use the bubble's fixation lock. The display can still filter jitter, but its center follows the measured mapping. A capped ring is an error visualization, not a correction or confidence guarantee. Measurements and exported coordinates never come from the bubble processor.

## Verification and remaining hardware checks

Automated regressions cover withheld distances for RGB/mobile/full-face IR, invalid scale, held-out nonlinear screen mapping, affine/head-model fallback, translated raster pupil images through OpenCV, insufficient slippage evidence, source resets, fresh click sampling, off-screen recovery, rotated image containment, cancellation, actual offset routing and recording/profile behavior.

Before making accuracy claims, collect independent physical fixations on the intended hardware: first at the calibrated pose/distance, then nearer/farther, with head turns, after small headset translations, and after camera interruptions. Compare unfiltered normalized/pixel errors, not apparent bubble stability. Validate loaded profiles again. Keep camera rotation/depth shifts out of the supported slippage claim until calibrated 3D geometry is available.

## Research basis

- [Świrski and Dodgson, 3D Eye Model Fitting](https://www.cl.cam.ac.uk/research/rainbow/projects/eyemodelfit/) describes eye-model geometry from monocular pupil observations. This implementation uses projected-center geometry, not their complete 3D fitter.
- [Google Research, MediaPipe Iris](https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/) explains depth-from-iris prerequisites, including focal length and physical iris size, and explicitly distinguishes iris tracking from gaze estimation.
- [MediaPipe Face Mesh geometry](https://github.com/google-ai-edge/mediapipe/blob/master/docs/solutions/face_mesh.md) documents weak-perspective landmarks and the separate metric geometry model.
- [Zhang et al., Revisiting Data Normalization for Appearance-Based Gaze Estimation](https://www.mpi-inf.mpg.de/departments/computer-vision-and-machine-learning/research/gaze-based-human-computer-interaction/revisiting-data-normalization-for-appearance-based-gaze-estimation/) motivates respecting camera geometry and normalization when learning gaze.
