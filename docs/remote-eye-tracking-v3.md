# Remote eye tracking V3

## Start here

1. Sign in and open `/trial/remote-eye-tracking`. Choose your camera type, select the device and allow camera access. For local setup, see [Run locally](#run-locally).
2. For an RGB webcam, center the lens above or below the display. Match the placement controls to your setup. Keep both eyes visible and use your normal posture.
3. Follow the five calibration dots and complete the required check. The optional detailed check measures accuracy at 13 targets.
4. In **Check**, compare each ring (target) with the filled dot (mean gaze). Select a target to see error. A stable cursor can still be consistently wrong. Check the edges, not only the center.
5. The webcam tracker remembers the last completed calibration and required check on this device for the same account and compatible setup. A new completed calibration replaces this temporary copy. Save a named profile under **Tools** to keep it separately.
6. Returning to **Check** shows the previous results and target dots. Run a fresh check to measure current accuracy. To replace saved results, choose **Keep this check on this device** or **Update profile with this check**. The profile stores summary measurements and per-target errors without camera frames or raw validation samples. Older profiles need one new check to populate the map.

| Symptom | What to do |
| --- | --- |
| Similar offset across the screen | Choose **Recenter eye tracking**, hold the center and recheck the corners. Use **Undo recenter** if they worsen. |
| Center correct, corners compressed or missed | Verify camera placement and display geometry, then recalibrate. A single center point cannot measure edge distortion. |
| Drift only when moving | Run the [five-dot movement test](#five-dot-movement-benchmark-and-temporary-sessions--12-december-2026). Compare movement with the return to neutral. |
| Camera permission denied | Open the page over HTTPS or localhost. Allow camera access in both browser site settings and system privacy settings, then retry. |
| Camera missing or disconnected | Reconnect it, refresh the device list and select the camera. If you switch cameras, recalibrate. |
| Tracking stopped responding | Return to the tab, close other apps using the camera and restart tracking. Check the center and corners before continuing. |
| Profile unavailable | Confirm the camera and display match the saved setup. Do not force an incompatible profile. |

**Privacy:** Session video is opt-in, silent and local. Download before closing or reloading the tab. Background interruptions can leave gaps. Discarding the temporary copy does not delete downloaded files or saved profiles. Treat exports as sensitive.

## Remote processing boundary

The web and desktop clients capture video and extract numerical face, eye, iris, appearance and pose measurements locally. They send those measurements and calibration targets over an authenticated WebSocket at `/api/tracking/stream`. The tracking service fits the profile, computes movement corrections and predicts each live point. Saved profiles include fitted parameters and can be restored on a new connection. Video, pixel crops and recordings stay on the device.

Web and desktop use the same server points for the bubble and accuracy checks. On the website only, complete webcam calibration and validation, then open **Results → Tools** and select **3D Bulb** or **Reef Catch**. Both require WebGL 2 and reuse the active camera session. Both default to head and eye movement. Select Head only or Eyes only to isolate camera input. In Reef Catch, choose **Try camera controls** for untimed practice. Turn, nod or lean to explore the three windows. In every camera mode, follow a moving fish with your eyes for 0.7 seconds to catch it. A dive lasts 60 seconds. Tracking loss pauses the clock. Local rendering handles viewport scaling, visual smoothing and head parallax. With no fresh server reading, the tracker clears live gaze and reconnects. There is no offline gaze predictor. Screen and scene tracking keep their existing on-device pipelines.

For deployment, check that the API health response contains `trackingProtocol: 2` before testing the new clients. The server also accepts the earlier desktop fit request during rollout.

## Eye shifts while turned

In Results, choose **Eye shifts while turned**. You can use the current calibration. Choose **Record video & start** for a local video or run without video. If a session is already recording, continue with it. Keep the tab visible and the window size fixed.

1. Turn your head slightly left and follow the dot with your eyes. Some jumps are small.
2. At the second center dot, turn slightly right. Follow the remaining dots. The 18 targets take about 27 seconds.
3. Export results. If recording, finish and download the session before closing the tab.

This test does not train the tracker. It reports the number of valid raw estimates strictly below 100 CSS pixels after the first half-second at each dot, plus missing attempts. A short cursor shift counts as matched only if its measured change is within 35% of the requested movement, with at least three valid estimates on each side. A frozen cursor can be close to both dots without matching the movement. Head direction is prompted, not enforced; check the exported poses before interpreting the result.

## Measurement history

The dated entries below describe particular builds and experiments. Earlier settings, ports and model choices are not current setup instructions. Recorded accuracy does not guarantee a new person's results.

### Why the stronger turn filter stayed experimental — 12 December 2026

The filter made a fixed dot easier to hold but could also keep the cursor near the old dot after a genuine look away. We kept the existing tracker. On three desktop recordings from the same person, the stronger filter changed **displayed** error as follows. Lower is better.

| Test | Current | Experimental |
| --- | ---: | ---: |
| Mean during movement (5,960 estimates) | 132.8 px | 122.8 px |
| 95th percentile during large horizontal turns (974 estimates) | 858.4 px | 288.9 px |
| Mean at right targets (2,376 estimates) | 123.1 px | 123.5 px |
| Mean after returning to a saved setup (91 estimates) | 111.1 px | 111.1 px |
| Simulated 600 px gaze changes missed during turns | 91 of 216 | 151 of 216 |

Raw movement error stayed at 189.5 px on average. Both versions lacked estimates on 228 of 6,188 attempts. Neither delayed the first arrival relative to the other on the 12 recorded transitions. Those transitions do not cover looking elsewhere mid-turn. The simulation added horizontal shifts to recorded signals, not real eye movements. An independent check needs unpredictable changes of target while the head is already turned, including small reading steps and returns from both edges.

## Head turns and small movements — 12 December 2026

On desktop RGB, when head compensation moves an estimate farther outside the screen, the tracker reduces only the extra overshoot. It does not snap the estimate to a screen edge. During large turns, the cursor can follow a small relative movement when the two eyes agree and their motion matches the predicted step. This does not recalibrate the profile. On a phone, returning to a tab now checks for rotation even when the screen dimensions did not change. If calibration restarts, finish it in the orientation you intend to use.

Three development recordings from one setup, 1512 × 949 CSS pixels, yielded 5,960 valid free-motion estimates from 6,188 attempts in both versions. Lower error is better. The 95th percentile shows how large the error gets near the worst end of the distribution.

| Error in CSS pixels | Previous mean → new mean | Previous 95th percentile → new |
| --- | --- | --- |
| Raw estimate | 192.2 → 189.5 | 538.3 → 536.2 |
| Displayed cursor | 134.1 → 132.8 | 319.2 → 320.2 |
| Displayed cursor, right targets | 124.2 → 123.1 | 283.8 → 286.6 |
| Displayed cursor, large horizontal turns | 194.7 → 194.0 | 858.4 → 858.4 |

These are small average improvements, not reliable corner accuracy. The 12 recorded target transitions showed no added first-arrival delay. Clean simulated small steps improved from 3/18 to 18/18 hits, but 197/216 simulated 40 px steps superimposed on noisy turns still missed by more than 14 px. The recordings contain fixed targets, not labeled reading. They cannot establish real reading accuracy, performance on another person or physical phone accuracy.

## Motion and reading decision — 12 December 2026

The earlier range build is the reference for this experiment. In continuous replay 137 of 5,960 scored free-motion samples had displayed error above 500 CSS px. Only two immediately followed a gap over 180 ms between scored readings and one was single-eye. In 54 the absolute yaw difference from the setup midpoint exceeded 0.5 radians. These counts overlap. Repairing the first frame after a gap alone cannot resolve the tail.

For each target and session, fit local pose residuals on the other two sessions excluding that target location everywhere. Compare three angles versus all six pose dimensions, three kernel widths, two correction gains and either translation or a local affine mapping. None of the 24 variants lowered raw mean error across all three sessions. Using the target ID to split training and evaluation is not a runtime prediction feature.

An experimental cursor that follows coordinated eye motion with a bounded fast component reduced pooled continuous-stream mean/P95 from 134/319 to 120/253 px. The raw estimator was unchanged. Across the same 12 transitions at full cadence and three reduced cadences with all offsets, no first arrival was later. But neutral mean rose from 73 to 78 px, and session three's severe-yaw mean rose from 139 to 153 px. When injecting ±40 px steps into recorded noisy turns, 194/216 full-rate and 582/734 every-fourth-frame responses missed a ±14 px tolerance after up to 350 ms. These are synthetic perturbations, not reading labels. Do not deploy this filter on the strength of the fixation average.

Next independent check: use the saved profile without refitting. Measure center first, then randomized edge holds before and after a return. Include short horizontal steps in both directions at fixed yaw and while turning, interleaved with unchanged targets. Score raw and displayed error, missing samples, false movement on holds and sustained arrival separately. Preserve a no-recenter comparison.

## Live range and recenter — 12 December 2026

The RGB operating range is distinct from evidence of accuracy. The warning and screen recording eligibility use independent margins beyond the setup bounds: 0.5 radians on each angle, 20% of the camera image on each translation axis, and a factor of 1.6 in apparent face scale in either direction. These are usability thresholds, not guarantees of acceptable error. Detection failures still take precedence. The tighter calibration and checked-pose tests still govern verification. IR behavior is unchanged.

Use **Recenter eye tracking** from any Results view and look at the center dot until it disappears. This measures a session offset, not a new screen mapping. Undo restores the previous offset and head readout. A single point cannot measure horizontal compression or establish that a change is good for the corners. In the return recording the center was last, so replaying its correction on earlier corners is retrospective, not an independent trial.

Desktop RGB permits extra horizontal reach only when the current point is on the side of the turn and the iris cue is farther outward. The added candidate is limited by the current distance from center, half the remaining distance to the border and 70% of the supporting iris difference. The existing disagreement and 12% correction caps still apply. Free-motion scoring now clears the prediction anchor on an invalid sample instead of carrying one visible eye across a gap.

Three same-user desktop replays (1512 × 949 CSS px), previous edge build versus range build. Scored using the benchmark's attempted frames, not a continuous video stream. Values are counts or CSS pixels. Replaying stored observations does not benchmark camera inference or phones.

| Recording | Valid free samples | Outside range | Raw mean | Cursor mean | Cursor P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 08:41 | 2,157 | 1,571 → 444 | 177.36 → 176.41 | 125.31 → 124.43 | 275.77 → 269.25 |
| 09:31 | 2,027 | 1,489 → 504 | 206.77 → 204.52 | 143.57 → 142.58 | 511.54 → 494.54 |
| 10:08 | 1,776 | 1,185 → 405 | 198.63 → 197.44 | 137.83 → 137.72 | 308.68 → 308.17 |

The warning did not trigger on any of 1,116 valid neutral/return samples. There were 228 unavailable free-motion attempts, excluded from both error calculations. The third benchmark's maximum cursor error increased from 822 to 945 px; raw maximum error still exceeded 1,000 px in every session. Five stationary validation means were unchanged. In continuous-stream replay one of 30 cadence/offset combinations regressed by 2 px mean; no arrival sample changed under the 35%-of-transition-distance criterion. This is not a reading latency study. All three recordings have now informed development. The return check still measured 110 px raw mean versus 56 px initially. Neither these data nor the looser warning threshold establish independent accuracy across poses or users.

## Desktop edge compensation — 12 December 2026

Moderate yaw can compress horizontal reach. Desktop RGB now expands horizontal displacement only outside the setup yaw range plus a 0.1 radian margin. Expansion tapers at the border and is bounded by disagreement between appearance, geometry and direction. At larger yaw the expansion fades; recovery uses supporting iris geometry instead. Upward drift is countered only when the mean appearance and direction cue is below the combined estimate. Each added axis adjustment is bounded to 12% of its dimension. Local area corrections fade with yaw/roll excursion, returning at the original pose. The saved alignment and manual offset are not rewritten. No target coordinates are passed to the runtime estimator.

The cursor separately reduces the influence of oblique views using exponentially decaying confidence. A coherent shift in both eyes aligned with the screen displacement releases smoothing. Release duration depends on frame spacing. This is not a fixation lock: extended turns can still drift, and missed eye movements can lag. The raw estimate remains separate.

### Replay evidence

Both 1512 × 949 recordings were used in development. The baseline is the immediately preceding desktop build, not a comparison of different recordings. Each model used its own saved setup and alignment. Replays used observation timestamps, including transitions, not video frame indices. Original-build predictions matched all usable labeled samples to within 0.001 CSS px (2,580 reconstructed from compact observations and 2,394 with recorded vectors). Only valid free-motion samples contribute to the error columns below. Numbers are pooled across frames, in CSS pixels; lower is better.

| Session | Valid / attempted | Raw mean | Cursor mean | Cursor P95 | Mean signed cursor X error on right targets | Cursor mean after return |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 08:41 UTC | 2,157 / 2,309 | 197 → 177 | 161 → 125 | 337 → 276 | −79 → −45 | 144 → 113 |
| 09:31 UTC | 2,027 / 2,060 | 230 → 207 | 215 → 143 | 690 → 512 | −144 → −69 | 73 → 73 |

Mean raw and cursor errors improved at all ten movement holds. Individual extreme errors can still exceed 1,000 px. At native sample cadence all eight transitions first entered a radius of 35% of the prior-to-next target distance on the same sample as before. These are large target changes, not a reading-speed or hardware latency test. Repeating with every second, third or fourth observation retained reduced mean cursor error versus the corresponding baseline. This simulates sparse inference, not a phone performance benchmark.

Stationary checks (16) and (17) retained their original raw means, 53.3 and 57.4 px. Substituting the earlier setup on the later check gave 113.3 px. Using only the known center to estimate a translation changed mean error on the other twelve dots from 114.3 to 78.1 px with the older setup, but from 59.9 to 61.9 px with the matching setup. This is an offline translation experiment, not a test of automatic recentering. No permanent offset is inferred from unlabeled gaze.

The replay estimates do not establish production readiness. For independent validation use a new session with the same saved profile after leaving and returning, randomized target order, repeated edge holds, and simultaneous head/eye reading movements. Record coverage, median and tail error, transition time and return-to-neutral error separately. The two development recordings cannot validate unseen users, devices or long-term stability.

Research references: ETH-XGaze (arXiv:2007.15837, normalization_example.py), Few-Shot Adaptive Gaze Estimation (arXiv:1905.01941, NVlabs demo/normalization.py) and MPIIGaze (arXiv:1711.09017). These informed the pose and cross-session checks. The correction is a local heuristic, not a reproduction of those models or their published accuracy.

## Five-dot movement benchmark and temporary sessions — 12 December 2026

Desktop webcam tracking now uses changes in face pose and binocular iris position to smooth the cursor during motion and respond to coordinated glances. The benchmark exports `cursorPoint`, `cursorDriftP95Px` and `cursorErrorP95Px` separately. These replay the captured attempts, not the exact on-screen render history. Display smoothing does not correct raw gaze. Small glances during sustained head movement can still lag.

For a five-dot desktop webcam setup without alignment, viewport changes or another movement correction, **Apply turn correction & recheck** appears only after a qualifying movement test. Each dot needs at least 40 binocular readings and 75% coverage, with enough variation in yaw/roll magnitude. All five within-dot vertical slopes must agree in sign. Fitting on the other four dots must reduce mean target error on each excluded dot, and the equal-weight average must fall at least 5%. The final median must also improve every dot. At runtime only pose and the fitted gain are used. The first 0.1 radians from the calibration midpoint are ignored; vertical correction is capped at 15% of screen height. Applying it starts a fresh accuracy check. Repeat the movement test to verify it, or choose **Remove turn correction**. A saved profile can retain the gain.

Development replay: 2,157 usable motion samples from 2,309 attempts at 1512 × 949. Leaving each dot out of gain fitting reduced mean raw error from 197.3 to 169.3 CSS px. Previous cursor vs. motion smoothing alone vs. smoothing with held-out correction: 190.9 / 161.3 / 131.3 px. These are exploratory results on the same session used for design, not an independent accuracy guarantee. No target snapping, forced fixation or offset correction was used.

For a fresh, unadjusted RGB check, **Correct consistent offset** is offered only for axes with repeatable bias across reliable dots. Each dot is tested against the median of the other dots. At least 75% must improve and total absolute bias must fall by at least 20%. The optional correction is capped at 8% per axis. Undo before checking again, or use manual adjustment to reset. Applying it marks the old score stale; verify on a new check. This changes absolute placement, not jitter or fixation drift.

Desktop RGB tracking also compensates residual horizontal distance changes outside the calibrated depth range. It accounts for yaw foreshortening, ignores the first 4% of travel, discounts the directional model's existing contribution and limits the additional shift to 5% of screen width. Temporary session observations now retain face and eye vectors for geometry replay; they still omit appearance embeddings. Earlier compact recordings cannot reproduce this geometry from observations alone.

Results → **Check** puts the accuracy map beside the checks. Rings show the requested targets; filled dots show mean gaze. Select a ring for mean distance error, which can be large even when opposite misses cancel in the mean position. **Adjust** contains area refinements and the existing single-axis correction. **Tools** contains saved profiles, head range and gaze logging. Neither the map nor the benchmark modifies the estimator.

1. Start the camera. Choose **Record session → Start temporary recording** to include calibration, normal use and subsequent checks. This is opt-in; it records silent camera video, not your desktop. Alternatively, choose **Record video & start** at the movement-test prompt. Without video, **Export results** still includes the last completed benchmark.
2. Calibrate and run the 13-dot check. Choose **Five-dot movement test**. Look at the center, then the four fixed outer dots in sequence. At each dot, start facing forward (2.6 s), move naturally while looking at that dot (20 s), then return to neutral (3 s). Include turns, nods, ear-to-shoulder tilts, side-to-side and vertical shifts, and changes in distance. Avoid forcing an uncomfortable pose. Switching tabs cancels the benchmark, not the temporary session.
3. Choose **Finish recording → Download session ZIP**. This keeps the in-tab copy for a second download until **Discard**, navigation away, reload or close. Nothing is uploaded. Downloaded files are separate copies. The session recorder skips hidden frames. Browser suspension, source changes and memory limits can end it early. Limits: 10 minutes elapsed, 256 MiB video, 18,000 frames or 16 MiB diagnostics, whichever comes first. A separate 16 MiB limit applies to final results. If recording stops early, export the results JSON separately. The older calibration-only option still ends at validation.

`freeMotionBenchmark` stores the test's calibration, alignment, offset, projection, viewport, phases and timestamped readings. Per dot, `driftP95Px` measures the 95th percentile distance from the median neutral gaze, `errorP95Px` measures distance from the instructed target, and `returnDriftPx` measures the shift between initial and final medians. These are CSS pixels before display smoothing. Missing predictions count against coverage, not as zero error. Axis coverage uses the central 90% of valid pose readings and the existing movement thresholds. It does not establish which axis caused an error. The camera cannot independently verify fixation.

The 13-dot export (14) contains 242 predictions, mean error 56.8 px and 95th-percentile error 112.3 px at 1512 × 949. Neither (13) nor (14) contains a labeled movement sequence. This is a baseline, not evidence of improved head compensation.

## Webcam follow-up — 12 December 2026

For a new baseline use five dots, then **Detailed check · 13 dots**. Before recentering or adjusting areas, choose **Check head movement** and **Head turn**. At each dot, keep looking at the dot, turn in the same direction when prompted, hold, then return to neutral. A correction is optional, one axis and direction at a time. At least four stable, predominantly single-axis movements must qualify. Each withheld dot must show lower moving and settled error, at least 20% less drift and no more than 5 px extra neutral error. The correction saturates at measured travel. Do a fresh independent check after applying it; a fit on fixed targets does not prove better reading performance. Remove it if accuracy worsens.

Switching applications no longer deliberately closes the camera. No hidden camera frames are submitted for inference, calibration-only recording ends, and a paired movement check needs restarting. Browser or OS suspension and device revocation remain possible. On desktop, compatible window changes project from the original viewport using estimated browser borders, display position and scale. This is not OS-level tracking outside the browser. Verify after leaving fullscreen. Return to the original layout to adjust areas or save profiles. Recalibrate after incompatible screen or scale changes.

### Replay and limitations

The 06:53 ZIP overlaps result 9. The other ZIP adds a distinct check. Across 924 validation samples at 1512 × 949 CSS pixels, raw RMS error before → after on saved observations: 9 (72.0 → 72.0), 10 (155.9 → 143.7), 07:00 (58.5 → 58.5), 11 (107.5 → 107.5), 12 (79.5 → 79.5). Result 10 improved horizontally, not vertically. Its displayed jitter changed from 37.9 to 37.7 px. The bounded horizontal fallback only acts on overshoot, not normal in-window estimates. These are development replays, not independent benchmarks. They do not measure camera latency or test a replacement landmark model.

Reconstructing the lid guard separately from just the retained validation samples produced no activations. Gaps omit the live reference history; the data cannot establish an eyelid benefit. No labeled neutral/move/hold sequences were present to evaluate the new optional correction. Synthetic tests covered all six axes, mixed movements and contradictory holds. No claim of parity with IR hardware. New exports include both raw axes during lid adjustment.

### Research and next experiments

- [MobilePoG](https://arxiv.org/abs/2508.10268) varies pose at fixed targets. Learn only from deliberate fixations; suppressing all correlated head and gaze motion would also suppress natural reading. Compare a new fixed-gaze run with a separate sequence alternating center and corners, first eyes only, then eyes and head together. Measure signed landing error and settling time separately from jitter.
- [WebEyeTrack](https://arxiv.org/abs/2508.19544) and its [browser implementation](https://github.com/RedForestAi/WebEyeTrack/blob/main/js/src/WebEyeTrack.ts) separate normalized appearance, head geometry and output filtering. Keep the existing lightweight pipeline as the control. On result 11, iris-only vertical RMS was 104.5 px and direction-only 97.0 px versus 99.5 px combined. On result 10 those were 347.6 and 147.0 versus 109.8. No consistent winner or evidence that Face Mesh alone is at fault.
- [EllSeg reference implementation](https://github.com/RSKothari/EllSeg/blob/master/evaluate_ellseg.py) is a candidate for ellipse-based localization under partial occlusion, not a proven drop-in for small RGB eye crops. Compare on identical timestamped crops with labeled relaxed, narrowed and wide-open holds at top, middle and bottom. Count lost frames as well as drift. Benchmark inference p50/p95, dropped frames and memory on a low-end phone and laptop before adding another model to the live path.

## RGB five-dot tracking — 12 December 2026

Use a fresh five-dot calibration on the desktop webcam or phone to fit the optional pitch adjustment. The camera view, preview orientation and target positions are unchanged. Older profiles remain readable but do not have the new coefficients. After setup, run **Detailed check · 13 dots** and **Check head movement** before applying offsets. If Results reports that automatic compensation is off, repeat setup rather than relying on a stable-looking cursor.

The RGB fit checks the vertical iris projection together with the appearance estimate, withholding each setup location in turn. It requires at least 12 usable binocular samples per dot, a positive bounded slope, and a passing vertical error at every withheld dot. Pitch correction is bounded, requires a change beyond the setup range in the expected direction, and fades during combined yaw and roll. Close to the setup orientation, agreeing iris and direction estimates can counter horizontal appearance drift. At larger rotations, fully coupled mappings use a bounded blend toward the coordinate-wise median. A stationary grid cannot measure a person's response to every head pose.

The live eyelid guard checks the change in both eye openings against iris displacement in eye-width units. It adjusts both axes of appearance and direction, releases horizontal correction early for shared reading motion, and discards its reference across tracking loss, resolution changes or gaps over 250 ms. The guard cannot reliably separate a blink, occlusion or shifted iris landmark from a genuine glance in every frame.

The webcam cursor uses source timestamps, a slow fixation filter and a faster response to corroborated movement. An isolated jump cannot start pursuit. Validation keeps raw screen error and jitter as the assessment inputs. `validation.displayed` replays the cursor filter on the collected samples, not all frames shown during the test. `screenPosition` and `liveTrace` are unfiltered; `displayedScreenPosition` is the live filtered center when available. All are normalized screen coordinates, not degrees of visual angle.

On eight distinct development checks (1,105 of 1,107 readings, 1512 × 949 CSS pixels), equally weighted run RMS error changed from 90.25 to 75.02 px. Cursor jitter changed from 18.02 to 17.23 px while raw jitter increased from 27.77 to 28.08 px. The separate moving-head check changed from 132.45 to 117.55 px raw RMS. Both versions used the same inputs, including gaze directions recovered from matching video frames for two older exports. The gains did not apply to every recording. Two canceled setup recordings were tested separately: one produced no passing fit; the other lacked reliable auxiliary mappings and repeated the same dots with 294–358 px error. These replays are not device certification or evidence of drift-free tracking.

## Current mobile selfie-camera setup

Choose **Mobile eye tracker**, rest the phone in the orientation you plan to use, and look at the center and four corners. The phone uses the same appearance, iris geometry, and local gaze-direction models as the desktop webcam. Head compensation starts from those five fixations. In Results, **Recenter with one dot** adjusts the session’s gaze offset and neutral head pose. **Undo recenter** restores the previous adjustment.

The browser matches saved profiles to the camera, video resolution, viewport, and selected lens position and tilt. When the browser reports rotation, each phone orientation has its own profile, including the two landscape directions. Rotating during capture ends that capture. Returning to a saved orientation restores its matching profile. A phone’s field of view is estimated from its shorter video dimension, so exchanging the frame axes preserves the nominal focal length. Physical accuracy also depends on the lens, viewing distance, and quality of the captured eye images.

## Webcam setup and cursor response — 3 December 2026

Webcam setup starts with five dots at the center and corners. The browser checks each location against a fit that withheld that location. If the five-dot fit has too much error, setup keeps the five collected dots and offers four edge dots to complete the grid. **Full 9-dot setup** opens that grid directly. Standard five-dot setup opens the gaze preview when it finishes. **Learn head correction**, **Validate adjustment**, and **Recenter with one dot** are available from Results. A calibration recording continues through validation so its ZIP includes an independent score.

In a physical webcam export, both head-motion fits rejected the recorded holds. The export had no active head correction. A five-dot fit alone would have raised error on the separate validation run from 125.9 to 142.8 CSS pixels RMS. The shorter setup therefore requests the four edge dots on this capture and reproduces the original nine-dot result. In a display-only replay of 149 exported observations, the median gap between the mapped gaze estimate and the displayed cursor fell from 61 to 27 CSS pixels with the faster webcam filter. A simulated 40-pixel step at 30 FPS settled within two pixels in about 267 ms, down from 833 ms. This measures display response. The export’s live trace has no fixed-target labels, so it cannot measure accuracy or recovery time while the wearer moved.

## Webcam eye visibility — 2 December 2026

For RGB tracking, GazeCore compares an ambiguous blink score with the upper and lower lid contours around each iris. It measures the opening in the eye’s own image axes and scales it by iris size. This keeps trackable eyes during downward gaze or a head turn when the projected eye opening narrows. A closure that sharply reduces the opening relative to its recent width still counts as a blink. The 160 ms reference window expires across a gap and clears on loss of usable face geometry.

Production Chrome replay recovered all 576 previously unusable open-eye frames in the original head-turn recordings. A separate four-person confirmation sample produced usable gaze on 946 of 1,563 open-eye frames, up from 880. Both versions detected all 17 labeled blink episodes in that sample. The update allowed gaze on 62 of 243 frames within the labeled blink intervals, up from 33, and missed one labeled interval midpoint. Some steep downward views still yielded few or no usable readings. [Gaze4HRI recording protocol](https://gazeforhri.github.io/)

## Webcam head-motion compensation — 2 December 2026

**Learn head correction** in webcam Results uses the existing five moving-head fixations. During each hold, keep your eyes on the dot as you turn, tilt, and lean. The estimator can now learn how the error changes across the display as the head moves. This covers cases where a change in distance or roll sends gaze on opposite sides of the screen in different directions. It uses your personal calibration and the current frame's eye and head estimates. The one-dot recenter remains available for a uniform offset.

The fit estimates motion slopes from changes within each fixation. It compares a uniform correction with a screen-dependent one. The latter describes how head pose changes screen translation, scale and cross-axis coupling. Live prediction inverts the fitted distortion around the original calibration pose and bounds its magnitude. The new fit must improve held-out motion, generalize to a whole moving fixation left out of training, and preserve the original spatial holds when those observations are available. The joint webcam estimator also checks held-out moving locations before it can qualify. A failed retry retains the active model. Compatible older profiles still load, and a saved joint webcam model can learn the additional term from qualified motion holds.

In simulations using the production 29-feature webcam path, mixed-motion RMS error changed from 15.19 to 5.57 CSS pixels at 1920 × 1080 and from 59.28 to 8.90 at 2560 × 1600. These measure gaze on new targets and motion trajectories given simulated eye/head measurements. Physical webcam accuracy still requires labeled human movement. All 815 available predictions in the five-person RGB replay matched the previous tracker when there were no labeled motion holds to learn from. **Check head movement** measures drift independently of fitting and reports usable coverage. [Compensation regression tests](../frontend/tests/remote-eye-tracking/head-motion-calibration.test.ts) · [Model selection tests](../frontend/tests/remote-eye-tracking/joint-motion-calibration.test.ts)

Both models returned a gaze point on every simulated frame. The number of moving frames inside the selected model’s calibrated head range changed from 2,628 to 549 out of 2,628 on the top camera and from 648 to 1,737 on the bottom camera. The RMS comparisons above include every frame. A gaze preview outside the calibrated range carries more uncertainty.

The browser fits the webcam correction in a dedicated worker while the camera continues reporting frames. A production Chromium run with simulated eye and head measurements completed the nine-dot setup, five moving-head holds and independent five-dot validation automatically. Across 24 additional pose and target combinations, RMS error fell from 35.18 to 0.76 CSS pixels. The gaze marker disappeared during a 1.65-second absence and returned to the same displayed coordinates at the same simulated pose. Reloading and reselecting the learned profile also restored those coordinates. A separate desktop and phone-width browser check covered applying, undoing and canceling a one-dot recenter.

### Checks on real recordings

Five people in Brown’s Eye of the Typer dataset viewed the same desktop targets in two recordings 15–23 minutes apart. A per-person webcam map fitted on early frames of the first recording was frozen before scoring. Across the 38 of 45 target pairs with enough synchronized readings, the median target-relative displacement was 5.92 cm for GazeCore and 1.05 cm for the Tobii Pro X3-120. After subtracting the Tobii displacement vector separately for each pair, the median remaining displacement was 5.44 cm. Even among the 18 pairs where the reference moved at most 1 cm, it was 5.26 cm. The recordings contain natural changes of posture, and other changes between recordings could contribute to the drift. [Brown dataset and protocol](https://webgazer.cs.brown.edu/data/)

The Gaze4HRI head-orientation experiment provides an additional check before personal calibration. GazeCore processed 1,804 original RGB frames from two people looking at two fixed tabletop targets with their head forward, left, and right. For the first person, three measurable same-target head turns shifted the raw gaze estimate by 4.37–7.96 times the distance between the two gaze estimates with the head forward. In the fourth comparison the turned hold failed the quality check. For the second person one target produced accepted readings in all three poses. On the other target GazeCore flagged every one of the 440 dataset-labeled open-eye frames as a blink. Overall 1,166 of 1,742 labeled open-eye frames passed. These measurements cover settled poses and the webcam input to the screen mapping. A physical comparison of the learned screen correction still needs the same person’s spatial calibration, five motion-training holds, and a separate movement check. [Gaze4HRI experiment](https://gazeforhri.github.io/) · [Authors’ analysis and annotation code](https://github.com/GazeForHRI/Gaze4HRI)

## Returning to the RGB webcam tracker — 1 December 2026

On the remote trial route, choose **Webcam-based eye tracker**. Calibrate once for your camera and screen. Save a named profile to reuse it across visits. In the same live session, the tracker keeps the current model when you step away and uses fresh eye measurements when you return. After a sustained absence or an ambiguous face detection, Results labels the last accuracy check as previous. Choose the matching profile if someone else uses the camera.

If gaze drifts after loading a webcam profile, choose **Recenter with one dot** in Results. Settle into your usual head position and look at the center dot until it disappears. A stable hold sets the session’s neutral yaw, pitch and roll and corrects a small horizontal or vertical drift in the combined gaze estimate. Camera-relative pose continues to drive head compensation. **Undo recenter** restores the previous head reference and gaze offset. **Three-dot check** and **Validate adjustment** measure accuracy at other positions. The saved profile can be reused on the next visit.

**Check head movement** in webcam Results measures one selected movement across the center and four peripheral dots. At each dot, hold a neutral posture, follow the movement cue and stay in the new position. The cursor is hidden during capture. The report gives the shift from the neutral median in CSS pixels, absolute error after settling, P95 target error during the move cue and the fraction of usable attempts. It flags missing readings, unsteady holds and movements too small to measure. The last completed check for this calibration is included in **Export results**, with its viewport, offsets and synchronized eye/head observations. Target IDs count the neutral, move and hold phases in order at each dot. The check measures the active mapping without fitting it or changing its accuracy-verification status.

The implementation uses GazeCore’s browser-local estimator and personal calibration. Eyeware documents a five-dot initial setup and a one-dot action that also resets the neutral head pose for a game camera. Its published 1.5° figure applies to ideal conditions, with lower accuracy at the screen edges. Tobii Eye Tracker 5 uses active near-infrared illumination. These are reference behaviors and hardware conditions for comparison. [Beam setup](https://beam.eyeware.tech/get-started/) · [Beam recenter control](https://beam.eyeware.tech/hotkeys/) · [Beam performance specification](https://beam.eyeware.tech/developers/) · [Tobii hardware specifications](https://help.tobii.com/hc/en-us/articles/360012483818-Specifications-for-Eye-Tracker-5)

An offline replay on five archived RGB webcam clips compared a center adjustment with the existing mapping. All five first center holds exceeded the scatter limit, so the guarded adjustment kept the prior offset in every case. On the two reserved participants, applying an unrestricted full-hold offset changed target-balanced RMS error on the next four targets from 8.65 to 8.47 cm and from 11.10 to 8.06 cm. Off-screen predictions increased from 0 to 1 and from 17 to 26 respectively. That diagnostic uses more center samples than the live minimum. The clips contain instructed fixations. Physical leave-and-return accuracy, reacquisition time and next-day performance still require labeled wearer sessions.

## Uncertainty, perimeter and rotation follow-up — 9 October 2026

Remote live gaze again shows the bounded uncertainty region, with a separate
10px center cursor. Recordings draw both at the same position and scale. The
region describes estimated error; it does not correct the mapping or guarantee
that a user's fixation lies inside it. Larger measured errors still show the
existing warning rather than being concealed by the display cap.

Screen and remote setup grids now use 4% and 96% positions instead of leaving
larger unmeasured borders. The sequence still has nine targets. Existing saved
models retain their original coefficients; accepted older near-eye grids can
still seed a head-only retry. The shared pill starts at a responsive 32×20px
(smaller on phones), shrinks to half size, and keeps its 3px focal point fixed.
Bottom-target guidance appears above the point to remain visible. Browser checks
caught and repaired implicit-grid centering and conflicting cancel-button
positioning; desktop and mobile focus centers now match their recorded labels.

Facial IR calibration can compare a new `binocular-camera-plane-v1` representation
with the existing candidates. It combines the measured canthus-normalized pupil
displacements in image axes with the face-forward vector composed using the
existing rotation convention and converted to image axes. Calibration learns
the ocular/head gains rather than adding native head roll to eye-local offsets.
This is a camera-plane regression input, not a reconstructed metric gaze ray.
Old representations and the pupil detector remain unchanged. Close-up IR without
face pose cannot use this bank. Existing spatial, temporal-block and per-axis
gaze-response checks must pass before it can replace a mapping. No additional
detector, image readback or user hold was added.

The latest supplied webcam export (2) contains a base-point model with no accepted
head correction. Its target-balanced gaze response spans about 90% horizontally
and 92% vertically; independent raw check RMS is 156.9px in the recorded 1512×738
viewport. Every available motion candidate worsens the final held-out motion
block, so replay keeps the existing model. This explains why that recording
does not demonstrate accepted head compensation; no guard was relaxed to make
it appear successful. The new IR bank does not change webcam/mobile arithmetic.
Private observations remain outside the repository.

Independent fixtures exercise combined rotations at peripheral targets for both
the new IR representation and the existing near-eye ray/plane projection. They
check the implementation, not human tracking accuracy or equivalence to market
hardware. Near-eye projection arithmetic is preserved. Measured camera geometry,
physical wearer motion, lighting and independent real-device checks are still
needed to qualify rotation and distance accuracy.

Verification: 1,057 frontend tests pass, with typecheck, lint, production build
and formatting checks passing. Fresh read-only review found no material defect
and passed 106 focused tests. Desktop/mobile browser checks verify the restored
bubble, fixed focal center during shrink, all nine perimeter labels, and clear
cancel/guidance placement. Changes remain uncommitted on the current v3 branch.

## Gain and head-motion regression audit — 9 October 2026

The supplied webcam export contained 162 gaze-grid readings, 98 valid center
head-hold readings and 92 independent accuracy-check readings. Grid yaw/pitch
spanned only 0.014/0.018 radians, while the head hold spanned 1.072/0.698 radians.
The selected 29-feature spatial model normalized tiny calibration variation
into large slopes. Its additive head correction was rejected, leaving a live
Y estimate of 2.745. This was a readout-training problem, not a cursor clipping
or missing-face problem.

The motion phase now fits the readout itself from the known gaze grid plus its
fixed-center head hold. Webcam/mobile candidates use the existing latent
appearance/ocular/head representation or original feature bank; IR candidates
use measured binocular/head features or their original bank. No new model,
camera readback, weights, live pseudo-labels or calibration dots are introduced.
The measured iris detector is unchanged by this repair.

Selection uses nine whole-location spatial folds and four contiguous motion
folds. The held-out center spatial fold excludes the entire center head hold.
Spatial RMS must stay within the existing fit guard, every motion block must
avoid meaningful regression versus the previous mapping, and aggregate motion
RMS must improve by at least 25% and remain within the same normalized error
limit. Each fitted screen axis must retain at least 90% response to the labeled
gaze grid; unrelated ocular noise cannot qualify by suppressing gaze movement.
Within one estimated standard error of the
minimum joint loss, stronger ridge regularization is preferred. These are model
selection checks, not independent physical accuracy verification.

Strict `joint-motion-v1` profile metadata accompanies the coefficients. An
unhelpful retry preserves the previous fit and accuracy check. Source feature
version remains the camera's version even when the readout uses 26 appearance
values; unversioned 29-value camera observations stay compatible. Calibration
pose coverage and accuracy-checked pose coverage remain distinct. Moving beyond
checked coverage changes the accuracy status without hiding gaze.

Independent review found and reproduced two edge cases before completion:
anisotropic appearance noise could contract one gaze axis, and a legacy additive
retry could erase previously learned motion axes or invalidate validation after
an identical hold. Failing regressions were added first. The fitted-axis response
guard rejects the contraction, the shared hold validator preserves learned axes,
and additive retry scores now compare against the currently compensated output.
The same axis-preservation guard applies to joint-model retries.

Private-export replay (1512 × 738 viewport):

| Readings | Previous RMS | Joint-fit RMS | Used for fitting? |
| --- | ---: | ---: | --- |
| Nine gaze holds | 31.1 px | 69.3 px | Yes |
| Center motion hold | 2558.1 px | 129.4 px | Yes |
| Separate accuracy check | 274.0 px | 77.1 px | No |

The selected model was the appearance representation with ridge penalty 1.
The motion-hold out-of-screen count fell from 81/98 to 0/98; the independent
check fell from 51/92 to 13/92. Remaining out-of-screen coordinates are retained,
not clamped. Training-grid fit became worse while generalization improved;
training error must not be presented as accuracy. The center temporal held-out
RMS was 0.231 normalized screen distance, so this does not establish precise
compensation at every unseen pose, distance, person or lighting condition.
Private observations remain outside the repository.

At this earlier repair, remote live gaze used a 10px filled cursor without the
uncertainty ring. The follow-up above restores the requested region alongside
that cursor. Filtering, raw coordinates, verification state and edge warnings
remain unchanged.

**Current default, 9 October 2026:** the newer remote calibration remains active:
nine full-screen targets, an optional center motion hold, compatible saved profiles,
adaptive display smoothing and single-face MediaPipe processing. `origin/v3` is
an accuracy/stability benchmark, not the implementation to restore. The previous
baseline recovery was a misinterpretation and has been superseded. The
[forward stability review](head-compensation-research.md#forward-stability--2026-10-09)
records the bounded improvement and measurement limits. Neither synthetic tests
nor the older recording establish current wearer accuracy.

## Run locally

```sh
cd /path/to/gaze-core/frontend
bun install --frozen-lockfile
bun run dev
```

On the computer, open `http://localhost:4001/trial/remote-eye-tracking`.
A phone requires **trusted HTTPS**; `http://<computer-LAN-IP>:4001` is not a secure
camera origin. Use an existing HTTPS deployment or supply a certificate trusted
by the phone and matching the computer's hostname/IP:

```sh
GAZE_DEV_TLS_CERT=/absolute/path/to/certificate.pem \
GAZE_DEV_TLS_KEY=/absolute/path/to/private-key.pem \
GAZE_DEV_ALLOWED_ORIGINS=your-certificate-hostname \
bun run dev --hostname 0.0.0.0
```

Open `https://<certificate-hostname>:4001/trial/remote-eye-tracking` on the same
network. Certificate trust must be configured normally on the device. No browser
security checks are bypassed by the application. Never commit a certificate key.
For production, follow the [Next.js standalone deployment instructions](../frontend/README.md#checks-and-production). This is not a static SPA build.

## Tracking approaches

| Mode   | Eye signal                                                   | Motion compensation                                                                    | Requirements                                                                  |
| ------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Mobile | MediaPipe face/iris plus pretrained BlazeGaze eye appearance | Face rotation/position/scale, inverse-scale and phone pose/gaze interactions           | Modern phone browser, selfie camera, trusted HTTPS                            |
| Webcam | Same local appearance backbone plus eye geometry             | Face rotation/position/scale and desktop head/gaze interactions                        | Both eyes resolved, stable camera above screen                                |
| IR | Automatic eye crops, OpenCV dark/bright pupil ellipses; optional observed glints | Full-face binocular pupil/canthus offsets and independently observed face pose; close-up PCCR uses reference translation/scale | Resolved pupils in the original camera image; close-up PCCR additionally requires a clear reflection |

The RGB paths use different feature mappings and backend preferences; they are
not independently trained phone/desktop networks. Mobile prefers single-thread
WASM, desktop prefers WebGL, with visible backend identity in exported observations.
All models and WASM are same-origin assets. A missing model never silently turns
into an iris-only tracker. Full-face IR uses the shared face/eyelid localizer to
propose two eye boxes, then crops the original source pixels and runs the normal
spatial pupil detector with automatic thresholding inside each crop. It does not
use inferred iris centers as pupil measurements or load the RGB appearance model.
Dark and bright pupil contrast are supported; saturated bright interiors are
rejected as ambiguous. Glints remain separately visible measurements but are not
required for full-face calibration. The feature representation remains fixed when
glints disappear. Missing pupils, blinks and lost faces clear gaze input.

A selected close-up eye region, or a sufficiently large single-eye view, uses
PCCR: pupil-to-reflection displacement and apparent scale. Pupil setup feedback
remains visible without a reflection, but calibrated close-up gaze requires a
fresh unambiguous reflection. This path cannot measure head rotation. Face and
close-up pipelines are kept separate through a calibration session.

The camera picker is available before Start. Discovery on mount and camera hotplug
does not request permission. Browsers may hide device identities before permission;
**Discover cameras** briefly requests video only, reveals choices, and releases the
stream without starting tracking models. Stop/unmount invalidate late grants.
Automatic IR thresholding is checked by default; the slider appears only when
turning off Auto. Manual eye region selection remains available for close-up cameras.

## Head-aware calibration

Webcam setup uses five gaze dots. Sit comfortably and look at each dot. The
browser fits the display mappings from those fixations and applies head
compensation automatically to each frame using both eyes, head orientation
and relative eye position. When the pretrained Intel gaze-direction model
qualifies on the five dots, its mapped gaze receives more weight as head
position changes. The geometric estimate remains available on frames with
missing gaze-direction readings. Results offers optional one-dot recentering and a separate
fixed-target head-movement check. That check measures drift without updating
the mapping. A recording export also captures a separate five-dot accuracy
check. Saved legacy profiles remain readable. A fresh five-dot setup fits the
automatic mapping for an existing profile.

Mobile and IR use the longer setup:

1. Select a camera before Start (use Discover cameras if browser permission hides the choices), then check measured pupils and live head/reference motion.
2. Follow nine screen targets. Each target retains 18 fresh eye/pose frames after
   a 700 ms settling period; blinking, lost faces/references, and stale frames do
   not advance capture. Head motion is **not** rejected or averaged into a single
   target feature.
3. The optional motion pass uses five fixed targets and guided head movement.
   Use the current target as the fixation reference throughout each hold.
4. Fit a standardized, target-balanced ridge mapping locally. Regularization is
   selected by holding out entire target groups, including their repeated passes.
   Constant inputs, insufficient screen coverage, and poor held-out fits fail.
5. Validate on five new locations. Results separately report mean/RMS/95th
   percentile pixel error and within-target jitter. Validation frames do not train
   the calibration. Export retains raw synchronized samples and model parameters.
6. The accuracy status reflects measured head/reference positions. Gaze with
   valid eye readings remains available at other head positions.

The screen mapping is invalidated by camera/ROI/threshold changes, screen resize
or orientation, and hiding the page. Backgrounding releases the camera. Stop,
permission failures, disconnections, model failures, and unmount release resources;
late permission responses are stopped rather than activating abandoned sessions.
One transferred bitmap is in flight at a time and is closed by the worker.

## Research decisions and limits

The accuracy check sets the ring diameter to twice the current P95 error, with a 20 px minimum. Without a current check the ring is 28 px. Under **Bubble size → Maximum diameter**, adjust only the ceiling (20–500 CSS pixels, default 300). Raising it leaves smaller estimates unchanged. The ring also stays within half the shorter viewport dimension. Both rings respect the limit during movement. The measured error, exported data and SDK coordinates are unchanged.

Open **Dashboard → Local data** in the browser or **Controls → Local data** in Preview. Select one or more profiles or recordings, choose **Delete selected**, then confirm. Removing a saved profile keeps the current live calibration until the session ends. Deleting a recording removes its archived samples and optional background image. Files already downloaded stay on disk. Each account has separate Remote storage in each browser or app.

[MobilePoG (Zhao et al., 2025)](https://arxiv.org/html/2508.10268v1) reports that
diverse calibration poses improve generalization across poses. This informs the
second head-movement pass and per-frame pose features; our implementation has not
reproduced that paper's dataset evaluation or dynamic-phone protocol.

[WebEyeTrack (Davalos et al., 2025)](https://arxiv.org/html/2508.19544v1) supplies
a compact browser appearance model with head orientation and face-origin inputs.
We preserve its preprocessing and use the published weights, adding local
pose-aware screen calibration rather than claiming its reported accuracy transfers
to every device. The approximate reconstruction inputs are model features, not
measured physical eye origins. See [asset provenance and license notices](../research/WebEyeTrack-NOTICE.md).

[Smartphone research (Valliappan et al., 2020)](https://www.nature.com/articles/s41467-020-18360-5)
establishes the feasibility of personalized RGB phone tracking under controlled
conditions. Its study results do not establish this browser implementation's error.
[Remote PCCR geometry (Guestrin and Eizenman, 2006)](https://pubmed.ncbi.nlm.nih.gov/16761839/)
motivates the separate IR approach. Camera, emitter, and screen geometry are needed
for physical 3D interpretation.

The current output is **2D calibrated screen gaze**, not a measured physical
pupil gaze ray. Landmark iris tracking alone is not gaze estimation. Near-eye
camera quality cannot be promised from a distant RGB webcam. Tests establish
geometry, calibration, model loading and lifecycle behavior; held-out hardware
measurements are still needed for accuracy and latency across target devices.
RGB code is MIT, runtime code is Apache-2.0; commercial rights for the supplied
weights and their training data have not been established by this work. This is
a research trial until device validation and model licensing are resolved.

[PuRe (Santini et al.)](https://arxiv.org/html/1712.08900) motivates the eye-image
scale assumptions and reversed contrast for bright-pupil detection. We use the
existing spatial detector with contrast inversion; this is not a PuRe port.
[Pupil Capture documentation](https://docs.pupil-labs.com/core/software/pupil-capture/#fine-tuning-pupil-detection)
explains how sensor resolution and exposure affect pupil detection. Preserving
source-resolution eye crops is an engineering correction to the original full-frame
downscale. The bundled face model's robustness on the intended NIR feed still
requires measurement; it is not trained specifically for that camera by this work.

## Hardware acceptance before production

Measure repeated five-target sessions on target iOS/Android browsers, laptop and
USB webcams, and the intended IR camera. Record raw mean/p95 error, jitter, processing
time and delivered fps; repeat at multiple head rotations/translations, illumination,
glasses and camera distances. Test permission denial, background/foreground, USB
unplug, portrait/landscape changes and near-edge targets. Use error distributions
to choose interaction target sizes and deployment acceptance thresholds. No
synthetic test score should be reported as real-camera gaze accuracy.

## Verification record (2026-10-01)

- Full frontend Bun suite: **201 passed, 0 failed**, across 23 files.
- Full frontend lint and production build passed; build includes referenced TypeScript projects and module-worker chunks.
- Actual Chromium workers initialized mobile, webcam, and IR modes. Bundled RGB weights executed through both WASM and WebGL; all inference asset requests stayed on the app origin. Blank frames correctly yielded no eye signal.
- Rendered at desktop and 390 px phone width; phone cards stack, visible buttons are at least 44 px tall, and the page has no horizontal overflow.
- Fresh review findings were fixed with regression checks: duplicated physical video frames, stale gaze, unsupported joint head poses, native matrix convention, and flow recovery after resize or camera loss.
- No real-human camera accuracy, Safari/iOS device latency, or commercial-weight clearance was established by these checks.

## IR and camera discovery correction (2026-10-01)

The original IR trial assumed a near-eye crop and discarded all visual feedback
without a reflection. On a full-camera view this sacrificed pupil resolution and
required a signal the camera might not supply. The correction localizes eye regions,
retains source-resolution pupil pixels, supports dark/bright contrast, and uses
face-referenced pupil gaze when the whole face is visible. Separate close-up PCCR
behavior and its reflection requirement are preserved.

Regression checks exercise real OpenCV on source-resolution synthetic pixels,
missing glints, pupil loss, bright pupils, independent head pose, and camera
permission/hotplug/disposal races. Synthetic face-locator fixtures verify crop and
feature plumbing; they do not establish NIR face-model performance, textured-eye
accuracy or actual hardware gaze error. Re-run held-out validation on the real IR
camera before comparing it with the working RGB setup.

Verified after the correction: **245 Bun tests passed**, full frontend lint and
production build passed. A Chromium browser check initialized the actual IR worker
and local face model, rejected a blank frame, and processed synthetic pupil/glint
pixels using automatic thresholding. The real IR camera check remained pending
browser camera permission; no physical-camera gaze accuracy is claimed.


## Continuous IR pupil tracking correction (2026-10-01)

IR now uses the same stateful pupil pipeline as `/trials`, extracted into one
shared `PupilTracker` used by the normal engine and each IR eye. Full-face IR keeps
two independent tracks; close-up history no longer disappears with a missing
glint. Initial acquisition validates a full pupil, while subsequent frames can
measure current visible rim arcs with the previously observed shape. The detector
refreshes shape periodically, confirms unsupported relocations, and performs
bounded reacquisition. Missing pixels still clear the current result immediately;
history seeds new measurements rather than supplying stale gaze.

Current eye-corner geometry remaps the IR history through crop translation,
head scale and roll. Pupil size bounds are separate from allowed eye travel.
The IR face localizer permits partially open eyes and leaves actual pupil
acceptance to source-resolution pixels; fully closed geometry still clears input.
The RGB/mobile blink rules are unchanged.

Bright-pupil tracking retains accepted full-rim brightness and a glare ceiling
while an eyelid hides the pupil center. This prevents a visible lower cap or a
saturated lid from becoming a smaller displaced full pupil. A newly visible,
independently supported full rim refreshes exposure, including simultaneous pupil
motion. A bounded exposure recovery profile must preserve both axes; a strong
photometric score alone cannot overwrite a partial track. The close-up PCCR
requirement for a fresh reflection remains in place.

Regression coverage includes moving dark/bright pupils without glints, binocular
partial occlusion, bright pupils inside a separately dark iris and lid, head
scale/roll, blink and history expiry, polarity reversal, and combined exposure
and eye movement. Real OpenCV runs on synthetic pixels; these checks are separate
from physical-camera calibration accuracy.

The production IR module worker also passed a Chromium check of **80 synthetic
frames**, covering moving pupils, partial eyelids, missing glints, blink clearing,
bright-pupil cap rejection and immediate exposure recovery. No live IR camera
recording or human gaze-accuracy measurement was available during this correction.

Final verification: **261 Bun tests passed across 26 files**, with 0 failures.
Full frontend lint, TypeScript/production build and whitespace checks passed.
The local tracker route returned HTTP 200 on port 4003.

## Reference-video pupil pipeline (2026-10-02)

The two supplied 1280 × 720, 30 fps recordings were decoded and processed through
real browser/OpenCV/MediaPipe inference, sequentially at each source frame time.
Both complete clips were checked: 1,217 frames (40.57 s) and 1,200 frames (40 s).
Recordings and per-frame biometric outputs remain local in the ignored
`frontend/node_modules/.cache/ir-reference-videos/` directory; none are bundled or
committed. No audio was used.

The pipeline now bounds candidates **before** ranking/recovery using the current
canthi/lid opening and pupil radius. Automatic threshold seeds come from this
opening rather than the darker surrounding lashes. Fresh native-pixel evidence
wins; when it fails, a 3 × 3 denoise and bounded percentile contrast transform
run only on the small eye crop, without resizing. Native and enhanced tracks keep
separate polarity, shape, and intensity histories, each remapped by current head
translation/scale/roll. Raw pixels still determine saturation and reflection
identity. Missing image evidence clears the result.

Bright sclera can resemble a bright pupil. Full-face auto acquisition therefore
checks a bright candidate against an independently measured enclosing dark iris,
or conservative uniform dark surroundings when its iris rim is outside the crop.
Established partial pupils retain their validated rim identity. A genuine pupil
containing a much smaller corneal glint is distinguished from an ellipse fitted
to the glint itself. Close-up and explicit-polarity behavior remain available.
An experimental opening-wide brightness veto was rejected: a separate shadow
can be darker than a genuine, independently supported pupil. Regression cases
cover both mild and strong uneven illumination without that veto.

[ElSe (Fuhl et al., 2015)](https://arxiv.org/pdf/1511.06575) informed the use of
normalization, filtered edge/ellipse evidence and plausibility checks. This is an
extension of the shared existing detector, not a port or reproduction of ElSe's
published accuracy. The two videos were used for engineering evaluation; no new
learned model was trained on them.

| Recording | Frames | Both pupils before → after | Any pupil before → after | Face frames after | Median processing | p95 processing |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Off-axis lighting (`01-53-37`) | 1,217 | 0 → 479 | 173 → 1,033 | 1,213 | 32.5 ms | 44.2 ms |
| Light directed at eyes (`01-55-24`) | 1,200 | 474 → 865 | 917 → 1,081 | 1,200 | 30.4 ms | 43.5 ms |

These are **reported-detection counts, not labeled accuracy or visible-pupil
recall**. Visual crop/overlay inspection exposed bright-surface false positives
and led to the iris-support correction. Residual misses and occasional incorrect
fits remain in blur, glare, occlusion and faint rims; every visible pupil has not
been established as correctly detected. There are no synchronized screen-target
labels in these recordings, so they cannot establish calibrated gaze accuracy.
Do not compare these counts with held-out pixel/angular screen error.

To inspect a recording, open `/trial/remote-eye-tracking`, select IR, and use the
file-video icon beside **Change setup**. The file stays in a local object URL;
no camera permission or upload is needed. Native controls play/pause/seek. Paused
ROI/threshold changes reprocess the selected frame. Seek and settings resets clear
worker history and stale results; model setup can briefly pause playback. Stop,
source replacement, media failure and unmount release the object URL and worker.
Results expire after one second without a new frame. Recorded observations are
excluded from screen calibration and target collection; live camera calibration
continues to use labeled screen targets and independently measured head pose.
Interactive replay processes the latest available frame with one inference in
flight; the exhaustive evaluation used sequential decoding, not real-time replay.

No new runtime dependencies or vision model downloads were added. IR disables
unused face blendshape output, retains two-face rejection and head matrices, and
keeps heavy models lazy. Small-eye filtering is bounded, and processing stays off
the UI thread. The current app uses Next.js standalone hosting; configure
model/WASM compression at your deployment proxy when needed.
The cold IR vision assets measured approximately 26.83 MB raw / 10.50 MB gzip;
this is a historical asset-size measurement, not a verified deployed transfer.
Deployed `Content-Encoding` still needs checking.
OpenCV currently reserves a 128 MiB WASM heap. This build is therefore not a
minimal-memory universal-phone implementation; real iOS/Android startup, sustained
throughput and memory measurements remain necessary.

Final verification: **296 Bun tests passed across 29 files**, zero failures;
full frontend lint and TypeScript/production build passed. Independent code review
found and verified fixes for repeated scrubbing intent, paused settings refresh
and the uneven-illumination rejection. No new concrete regressions remained in
the final review.
The actual production build replayed a private 3 s excerpt, displayed measured
pupils and head pose at approximately 28 processed fps, and cleared output at end.
The original development route remains available on port 4003.

## Coverage and accuracy follow-up (2026-10-02)

This follow-up supersedes the 479/865 binocular counts above. Both entire private
reference recordings were processed again through the real browser pipeline,
sequentially at all 2,417 source-frame timestamps. No interpolated, held or
landmark-generated pupil positions are counted as detections.

Recovery now removes local illumination at two spatial scales on the small native
pixel eye crops. It suppresses compact positive outliers before normalization and
masks outside the current lid opening so lashes cannot merge with pupil contours.
Each transform keeps independent head-remapped shape/intensity histories; current
native evidence remains first. Broader normalization preserves pupil interiors;
finer normalization can recover their rims. The global contrast transform remains
an additional fallback. No new model or runtime dependency was added.

Every transformed recovery requires a distributed rim in the original camera
pixels. Subpixel, averaged radial samples are corrected using robust background
slope estimates. A median second-difference noise estimate raises the minimum
contrast on noisy input. Partial fits also need at least 16 supported directions;
current raw evidence must support their center even when prior shape is reused.
Dark-rim evidence excludes candidate-local specular pixels. Reflection rejection
uses the candidate's raw intensity rather than an unrelated whole-crop peak, which
previously let a brighter distant highlight hide broad local glare. Independently
measured enclosing-iris support is also checked in raw pixels before bright-pupil
acquisition, avoiding artificial normalization halos.

Valid MediaPipe iris geometry now supplies a **search prior only**: it restricts
pupil center travel and maximum size before candidate ranking. Canthi/lids still
supply independent head coordinates, and gaze still uses the measured pupil
center. Missing, off-aperture, implausibly sized, collapsed, one-sided or collinear
iris predictions fall back to the original eye-opening search. The prior tolerates
iris-model size error and does not require hidden iris-ring points to lie inside
partially closed lids.

| Recording | Frames | Both pupils, previous → current | Any pupil current | Face frames | Median processing | p95 processing |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Off-axis lighting (`01-53-37`) | 1,217 | 479 → 1,031 (84.7%) | 1,194 | 1,213 | 49.5 ms | 60.0 ms |
| Light directed at eyes (`01-55-24`) | 1,200 | 865 → 1,044 (87.0%) | 1,166 | 1,200 | 39.7 ms | 66.6 ms |

Visual/source-pixel review identified a false corner measurement at clip 2,
frame 605: its center changed from approximately (657.9,489.4) to (628.7,474.3)
after anatomical constraints. The suspect eye-0 fit at frame 451 is now absent.
These are reviewed examples of placement/rejection improvements, not independently
labeled pixel-error measurements. Remaining ambiguous rims, blur and glare can
still cause incorrect fits; every visibly open eye has not been established as a
correct pupil detection. Neither these counts nor agreement with an iris prior
establish calibrated screen-gaze accuracy.

An independent synthetic sweep checked 320 cold acquisition/disappearance cases
across four random seeds, five lighting directions, two noise levels and multiple
glare sizes: no false acquisitions or post-disappearance measurements remained.
All 1,280 genuine acquired pupil frames in that sweep were detected, with maximum
center error 1.164 source pixels. These controlled synthetic results do **not**
represent accuracy on the videos or on other cameras/subjects.

Processing timings are from the complete automated browser evaluation on this
machine, with verification work also running during portions of it. They exceed
33.3 ms in many frames, so this does not establish sustained 30-fps inference or
universal mobile performance. Live replay continues to process the latest frame
with one inference in flight; exhaustive offline counts should not be interpreted
as real-time throughput. The existing device/memory/transfer limitations above
remain applicable.

The final collinearity guard was added after video inference; every recorded iris
ring was checked and remained outside its rejection region (minimum normalized
cross product 0.958/0.988, threshold 0.2), so it changes no recorded-frame search
bounds. Regression tests separately cover its fallback behavior.

Concrete remaining inspection cases are clip 2 frame 869 eye 1 (reflection-cap/
partial-rim ambiguity) and clip 1 frame 330 eye 1 (upper-iris cap). Their blurred or
occluded rims do not support independent pixel-error labels; they remain examples
of uncertainty rather than evidence that the video tracker is universally accurate.

Final verification: **316 Bun tests passed across 29 files**, 0 failures and
2,501 assertions; frontend lint and TypeScript/production build passed. Independent
review verified noise/glare disappearance checks and the corner-fit correction.
The application stays available on port 4003; the private evaluation server and
benchmark page were removed after validation.

## Webcam/mobile stability experiments — 8 October 2026

Reported baseline: Redmi Note 8 approximately 2–3 processed FPS and Poco F6
approximately 5–7 FPS while face/head tracking runs. These changes are local,
uncommitted experiments on `v3`. No phone measurements have yet established an
improvement in FPS or absolute gaze accuracy.

The RGB worker now reads only the bounded source region needed by the existing
512×128 eye strip. Original source resolution, landmark coordinates, padding,
inverse projective transform, and nearest-neighbor sampling remain unchanged.
Regression fixtures compare every output byte with the previous sampler at four
resolutions and across clipped borders. Sampling avoids allocating a coordinate
array for each of the 65,536 output pixels. Geometry reuses one rotation transpose
per frame.

Startup measures warmed, completed appearance inference on WASM and float32
WebGL using two synthetic inputs. A backend needs at least a 15% measured speed
advantage to replace the preferred backend; predictions must agree within 0.005
normalized Euclidean distance. This is a numerical sanity check, not an accuracy
validation. A checked alternative can recover if the selected backend becomes
unavailable. CPU remains a fallback. Selection finishes before calibration and
never changes in the middle of a session. Model weights migrate to the selected
backend before unused backend pools are released. Asynchronous output reads and
tensor disposal remain in place.

The mobile/webcam gaze display opts into a speed-adaptive One Euro filter using
actual source timestamps. It has no fixation lock or prediction of missing
measurements. Unlike the old 150 ms reset limit, it retains filter history during
2–5 FPS delivery. Both display expiry and gap reset are capped at one second from
the original source time. Lost eyes, invalid values, calibration/offset changes,
and viewport changes clear history. IR, screen, and scene retain their existing
display behavior. Raw calibration, validation errors, and click correction inputs
remain unsmoothed; display filtering cannot hide or correct systematic bias.

The calibration loop skips React updates when sample progress and guidance are
unchanged, while continuing to check every animation frame. Tap/click the existing
FPS readout for backend, capture, face, pixel-readback, preprocessing, appearance,
and total source-to-result timings. FPS counts completed source frames, including
invalid eye observations; it does not count display animation frames.

Synthetic checks, not phone or human gaze measurements:

| Check | Before | After |
| --- | ---: | ---: |
| 1280×720 preprocessing median | 2.57 ms | 1.02 ms |
| 1280×720 preprocessing p95 | 3.17 ms | 1.33 ms |
| Fixation RMS at 5 FPS | 11.72 CSS px | 6.95 CSS px |
| Fixation RMS at 2 FPS | 10.40 CSS px | 7.27 CSS px |

Preprocessing timings use 75 warmups and 300 iterations with simulated array
readback, strip sampling, and geometry. They exclude browser/GPU readback, face
detection, and neural inference. The neutral crop reads 8.73% of full-frame pixels.
Filter traces use seeded zero-mean fixation noise with a 1200×800 CSS viewport.
Large jumps respond on the first new sample; tests also cover pursuit, slow drift,
uneven sampling, duplicates, and source expiry. Three updates at 2 FPS still take
1.5 seconds: smoothing cannot remove camera/inference latency or recover saccades
that were never sampled.

Research used for these decisions:

- [Casiez, Roussel and Vogel, CHI 2012 — One Euro filter](https://gery.casiez.net/1euro/): speed-dependent cutoff and the jitter/lag tradeoff. Constants here are experimental, not universal gaze parameters.
- [Feit et al., CHI 2017 — Toward Everyday Gaze Input](https://www.microsoft.com/en-us/research/wp-content/uploads/2017/01/everyday_eyetracking.pdf): measure precision and absolute error separately; filtering must be evaluated against delay. Their hardware/sample rates do not establish performance on these phones.
- [Blignaut, JEMR 2019 — adaptive gaze filtering](https://bop.unibe.ch/JEMR/article/download/JEMR_12.2.3/7837): filter windows and latency depend on sampling conditions; its high-rate evaluation cannot be copied to 2 FPS.
- [Andersson et al., JEMR 2010 — Sampling frequency and eye-tracking measures](https://bop.unibe.ch/JEMR/article/view/2300): low sampling rates limit temporal measurements.
- [TensorFlow.js platform guidance](https://www.tensorflow.org/js/guide/platform_environment): backend/device differences, float32 capability, warmup, asynchronous reads, and explicit memory management.
- [MediaPipe Face Landmarker web guide](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js): synchronous detection belongs off the UI thread. The current worker and multi-face rejection remain intact.

Next device check: use the same camera, browser, lighting, and distance on both
phones; note FPS plus the expanded stage timings after warmup. Check center
fixation, rapid target switches, slow pursuit, blinks/reacquisition, and held-out
validation. Report raw error alongside perceived steadiness. This will show
whether face detection or appearance inference needs the next optimization.

Verification with the configured Bun 1.4.2 runtime: 807 frontend tests passed
across 86 files, including the actual bundled appearance model. Frontend lint,
TypeScript checks, and the Next production build passed. Independent review found
no remaining blocking issue after backend-pool cleanup. Redacted Gitleaks scanning
of all changed source files found no secrets. No dependencies, model weights,
backend/auth code, branch state, or commits changed.


## Current calibration flow — 2026-10-08 estimator repair

All three remote camera modes share one nine-dot setup covering the center, corners and edge midpoints. RGB calibration compares the compact affine/quadratic neural correction with the existing binocular feature mapping; IR retains its feature-based mapping. The optional head-compensation stage uses a single center fixation with comfortable movement to learn measured pose-dependent error. It does not repeat the screen grid or treat motion training as an independent accuracy pass.

After fitting, the current flow automatically continues into a separate five-dot accuracy check. Poor or missing measurements remain visible as unverified results. Valid head movement outside captured coverage no longer hides gaze, but checked status does not extend beyond independently checked poses. Invalid/lost eye evidence still pauses output. Full validation and numerical regression details are recorded in `head-compensation-research.md`, under the evening estimator repair. Physical-camera accuracy is still unmeasured; use a fresh calibration to try the new coefficients.

### Shared screen sequence and shorter setup — 2026-10-10

Near-eye screen, remote webcam, mobile and remote IR calibration now share the
same target definitions and coarse capture guide: center, top-left, top-right,
bottom-middle, bottom-left, top-middle, bottom-right, left-middle, right-middle.
Edges remain at a 4% inset. The shared pill starts larger, shrinks
around its fixed focal center as accepted collection advances, rotates only
with progress and pops before the next target.

The center hold is a cooperative baseline. Later holds use source-specific eye
signal orientation, robust center noise and accepted edge displacements. A
middle axis stays within 85% of its learned center-to-edge range. Directed
movement needs 15% of the learned range, subject to the existing noise floor.
An unmeasured direction uses its own noise floor rather than inheriting the
opposite direction's gain; upward and downward responses need not be symmetric.
These relaxed tolerances allow moderate off-axis gaze at side dots and reject
obvious wrong sectors; it cannot prove exact attention before a personal mapping
exists. Remote ordinary holds also require stable eye and head readings. Missing
or unstable readings reset only the incomplete hold. Intentional head-motion
training and independent accuracy measurement bypass those capture conditions;
bad accuracy readings remain part of the result rather than being filtered out.

Remote capture prefers the already measured binocular camera offsets for coarse
direction and fixation stability. Both named eye vectors must use the camera
coordinate convention; IR vectors must come from measured pupils. Neural hints
remain a fallback when measured offsets are unavailable. Once the center source
is chosen, a hold cannot silently switch sources or mix their baselines. This
guide only accepts capture frames; it does not constrain live predictions or
rewrite saved profiles.

Results exports now include a bounded live trace: up to 200 observations from
the last 20 seconds, sampled at most ten times per second outside capture.
Each entry contains the source features, mapped output and aligned/offset
screen coordinates before display smoothing. Missing readings and out-of-screen
coordinates remain explicit. The trace is kept in memory, resets with its
mapping/coordinate context, contains no video frames and is included only in
the existing user-triggered download. This distinguishes live estimation errors
from display geometry without another calibration. It is not accuracy evidence.

Camera connection opens Calibration directly, with IR settings on that card.
Local video inspection remains available but cannot calibrate screen gaze.
Clickable steps preserve the camera/model between Camera, Calibration, Check
accuracy and Results. Choose leaves the tracker and stops its camera, as the
existing back-to-choices action did. After new calibration, both screen routes
start independent accuracy dots automatically. Canceling that check retains the
fitted model.

Compatible saved personal profiles load directly into Results without a required
human recheck. Camera, feature, viewport and payload compatibility checks remain.
Stored offsets and session alignment are restored; this session's accuracy is
unverified until an optional check is performed. Physical scene marker/hand
calibration retains its detector geometry and separate coordinate space.

## Remote gaze range repair — 2026-10-09

Reported symptom: webcam/mobile/IR gaze stays inside a small box even with a still
head. The display filter has no central position boundary. A controlled RGB
fixture reproduced another cause: a weak neural eye response mixed with
target-unrelated appearance drift produces a finite mapping that predicts nearly
50% for every gaze direction. The previous RGB flow always chose that mapping,
ignoring the binocular iris measurements already present in the feature bank.

The neural fit now checks whole-target held-out fixation centers against the
existing normalized spatial-fit support limit (0.24). This checks whether the
captured locations form a predictive mapping, not whether a calibration is
independently accurate. Isolated raw-frame spikes do not cause this rejection.

For the current 29-column RGB bank, calibration also evaluates the existing
regularized feature fitter. It uses that mapping when the neural fit is
degenerate, or when target-balanced held-out frame RMS improves by at least 20%.
Otherwise it retains the compact neural mapping. Both candidates now report RMS
in the same normalized screen units. Feature regularization selection and its
existing mean-error support gate remain unchanged. The selected mapping stays
fixed during live tracking; no range stretching or new display clamp is added.

Fallback fitting uses only supported neural-version readings. Its saved model
retains that neural dependency; prediction and strict profile validation reject
incompatible network versions. Missing holds and source-version failures keep
their existing recovery behavior. IR retains its existing fitter; regression
fixtures cover both legacy and camera-axis inputs at unseen screen edges.

Ten numerical regressions cover weak and constant neural estimates, usable
binocular motion with fixation noise, reliable compressed neural coordinates,
unresponsive inputs, IR screen range, serialized model validation, and mixed
network versions. These verify software behavior, not physical camera accuracy.
Existing saved coefficients are not rewritten. A fresh calibration is needed to
evaluate source selection on the user's camera; no additional targets are added.

Verification: the isolated frontend suite passed 942 tests across 99 files
(11,186 assertions). A preceding run alongside the production build hit five-second
remote-flow test timeouts and subsequent DOM cleanup failures, plus the
time-sensitive scene marker expiry check. The complete isolated rerun passed all
of those checks. No unrelated production logic was changed to suppress the failures.
Independent review found no remaining blocking issue after the live, profile, and
training neural-version guards were added. Changes remain uncommitted on `v3`.
Frontend TypeScript checks, lint, the production build, and `git diff --check`
also passed after the final implementation change.

### Camera export and served-code check — 2026-10-09

The subsequent recording and local results export identified the cause of that
session's restricted range. Its calibration stores normalized affine coefficients,
but the development server's generated browser module still called the older
raw-coordinate affine predictor. Applying those coefficients directly to raw
neural coordinates reproduced all five recorded validation biases exactly. The
earlier weak-response fixture was a separate software regression, not the cause
demonstrated by this camera session.

The current source already uses `predictBasePointSpatial` for fitting and live
prediction, including the saved mean and scale. Invalidating the stale development
module regenerated the correct browser predictor. The actual HTTP-served browser
module was then executed locally against the unchanged exported model and all
91 independent check readings. Mean error changed from 433 px in the stale
result to approximately 130 px in replay; the check centers again reached both
left and right sides. Source replay measured 226 px P95 error. These readings
still contain substantial vertical bias and are not a claim of verified camera
accuracy, head compensation, or a new live measurement.

The 24 existing spatial, range, and adaptive-flow regressions passed. No additional
estimator or pupil-processing change was needed for this diagnosis. Generated
development files and the user's biometric export are not committed. A browser
tab must receive the rebuilt module before testing; old validation statistics
remain old measurements until another accuracy check is run. Save an active
profile before a full page reload if its calibration needs to be retained.

### Face and binocular vector diagnostics — 2026-10-09

The camera card now displays face direction and separate anatomical left/right
eye movement, controlled by the axes icon. The face direction is the native
rotation's forward unit vector, converted once to image axes (X right, Y down,
Z toward the camera). Eye arrows are measured iris displacement for RGB or
measured pupil displacement for IR, relative to each canthus midpoint and
normalized by eye width. Arrows are magnified four times for visibility; numeric
values are unchanged. They are 2D movement signals, not inferred 3D visual rays.
Mirroring transforms the preview and arrows together, never the measurements.
Missing IR pupils keep their anatomical slots; close-up IR has no bilateral face
vectors. Current vectors and timestamps are included in local result exports.

The readout compares calibrated screen estimates before/after the optional
learned head residual. It excludes return alignment and manual offsets; the
underlying estimator may already include head inputs. This comparison measures
an applied correction, not accuracy.

Two reproduced IR defects were corrected. Changing only the eye-axis setting
now reaches the worker and invalidates paused replay. The camera-axis feature
bank now uses each eye's actual image displacement, instead of rotating its
local offsets by native metric head roll. Metric-space Y is opposite image Y;
canthus image angle also need not equal rigid head roll under perspective.
The changed bank is versioned `ir-camera-axes-v2`. Existing v1 profiles remain
stored but cannot silently load against v2 measurements. The legacy default
bank and RGB mapping are preserved. The corrected optional IR setting needs a
matching calibration.

The metric/image conversion follows MediaPipe's
[geometry pipeline](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/face_geometry/libs/geometry_pipeline.cc).
[MediaPipe Iris](https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/)
does not by itself estimate gaze direction. These diagnostics and IR corrections
do not qualify the inactive 3D prototype or establish physical head-motion
accuracy for webcam/mobile. No detector pass, camera permission, external upload,
or new persistence path was added.

Verification: the complete frontend suite passed 1,022 tests (51,201 assertions).
TypeScript, lint, production build and whitespace checks passed. Independent
review passed 61 focused tests and found no material defect in this scope.
Desktop (1440 px) and mobile (390 px) browser checks used a synthetic camera feed,
displayed all three vectors, exercised the toggle, and checked body/tooltip bounds
without runtime errors. Screenshot inspection identified and corrected mobile
tooltip clipping. Final presentation regressions passed, and HTTP checks confirmed
the running app serves the new controls, export fields, RGB vector builder and
IR v2 processor. These checks establish software behavior, not wearer accuracy.
Changes remain uncommitted on the existing `v3` branch.

## Appearance personalization and reference audit — 2026-10-09

The webcam/mobile processor now exposes the existing BlazeGaze `dense_1` representation (16 head-conditioned appearance values) alongside its unchanged two-coordinate output. It runs the existing encoder once and reads one 18-value tensor. The original model owns all weights; the auxiliary readout borrows layers. Actual-weight tests check numerical parity, repeatability, tensor lifetime and disposal. No model download or second detector was added.

Calibration can fit those 16 values together with four binocular image offsets and six head variables. This preserves information lost when personalizing only the generic two-coordinate prediction. An independently derived head-plane normalization removes projected yaw/pitch shear from the ocular offsets after canthus-based roll normalization. Facial IR gets a compact candidate using its measured pupils and the same normalization, without requiring RGB appearance inference. These are learned screen mappings, not metric 3D gaze estimators.

The existing mapping remains available. A candidate must improve target-balanced, whole-target-held-out RMS by at least 20% and pass per-target error and jitter checks on the same frames. Missing embeddings cannot improve a score by removing difficult readings. No live estimator switching, cursor-derived labels, additional calibration targets or automatic retry rounds were introduced. Existing profiles keep their old representation; new profiles store the input kind and representation version. A new ordinary calibration is necessary to fit the appearance representation because older captures do not contain it; old profiles remain usable.

### What the supplied references actually support

- [EyeMU paper](https://chrisharrison.net/projects/eyemu/EyeMU.pdf) and [reference transfer code](https://github.com/FIGLAB/EyeMU/blob/master/flask2/static/transfer.js): frozen CNN features plus a compact regressor are useful for personalization. The reported evaluation includes device-level training and temporal averaging; it does not prove short per-person calibration accuracy. Our readout uses existing BlazeGaze weights and an independent implementation. No EyeMU GPL code or GazeCapture weights were imported. The existing asset qualifications in `research/WebEyeTrack-NOTICE.md` still apply.
- [EyeTrax extraction](https://github.com/ck-zhang/EyeTrax/blob/master/src/eyetrax/gaze.py): center, rotate and scale facial landmarks before fitting a personalized regressor. Removing head-relative variation does not remove the need to retain camera-relative pose/position. Its adaptive routine is not a shortcut: it can add many points. We kept our existing full-screen sequence.
- [JEO's webcam prototype](https://github.com/JEOresearch/EyeTracker/blob/main/Webcam3DTracker/MonitorTracking.py): stores a head-attached approximate eye center and draws iris-to-center rays. It assumes eye radius and screen geometry. Its legacy [FaceMesh attention graph](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/modules/face_landmark/tensors_to_face_landmarks_with_attention.pbtxt) assigns iris depth using surrounding eyelid depth. Copying that construction would not establish accurate physical gaze. The existing preview therefore continues to distinguish measured eye movement from a calibrated 3D ray.
- [HiFiGaze paper](https://arxiv.org/html/2603.19588v1): screen-reflection segmentation adds useful signals when high-resolution eye reflections and known screen content are available. Its measurement/refinement workload and capture assumptions are different from ordinary low-resolution mobile/webcam frames. We did not add an expensive segmentation pipeline to phones already constrained by inference cost.
- [RGBDGaze paper](https://rikky0611.github.io/resource/paper/rgbdgaze_icmi2022_paper.pdf) and [fusion model](https://github.com/FIGLAB/RGBDGaze/blob/master/GazeEstimation/models/two_stream.py): RGB and synchronized measured depth are separate inputs. A grayscale IR stream or MediaPipe relative landmark depth is not a substitute for its depth channel.
- [Tobii webcam product description](https://www.tobii.com/products/eye-trackers/screen-based/webcam-eye-tracking): appearance-based webcam tracking is offered with guided setup and quality checks and is positioned for areas of interest. It does not provide an open model that can establish equivalent performance here.

### Evidence and remaining limits

Synthetic tests now cover new target/head-pose combinations, perimeter targets, IR projected ocular/head separation, invalid/missing representation rejection, a noisy candidate losing to the baseline, per-corner/jitter selection guards, and profile round trips. These verify implementation contracts; they are not measurements of human gaze accuracy. The prior private camera export has no appearance embeddings, so it cannot validate the new representation's real-user accuracy.

The optional center head hold still fits an additive pose residual. A center fixation cannot identify a gaze-dependent change in peripheral gain: a multiplicative error can be zero at the center. No physical camera-to-screen registration, per-eye metric rays, depth sensor, or guaranteed return-session accuracy was invented by this change. Saved profiles and short return alignment remain available, but camera placement/lighting/person changes may still require adjustment. A wearable fixation recording with separate corner, head-motion and distance checks is required before a production accuracy claim.

Verification for this implementation: 1,030 frontend tests pass (51,779 assertions across 111 files); typecheck, lint and production build pass. Chrome exercised the actual detector/model worker with a generated local feed at desktop and narrow layouts: finite 16-value appearance features, all three vector overlays, no page errors or horizontal overflow. Approximately 30ms post-startup processing on the development Mac does not measure Android FPS. Independent code review found no actionable correctness defects; its requested held-out-pose and IR-selection coverage was added.

## Bounded iris refinement — 2026-10-09

[HiFiGaze section 3.2](https://arxiv.org/html/2603.19588v1) motivates refining an iris landmark using its visible image boundary. Its complete segmentation/reflection pipeline is not suitable for our current mobile processing budget. This implementation independently searches dark-to-light limbus edges inside the detected eyelid polygon, rejects inconsistent arcs, and fits a center using the landmark ellipse as a shape prior. It uses 40 rays, 21 radial positions and at most 80 deterministic consensus trials per eye. Low contrast, small irises, insufficient arcs and off-crop measurements decline refinement. Accepted corrections are bounded and confidence-weighted; there is no temporal averaging or additional model inference.

The processor reuses its existing eye-crop readback. Neither the pretrained image/pose inputs nor legacy calibration features change. A separate `rgb-iris-boundary-v1` observation carries refined offsets, with original offsets as its explicit fallback. Calibration may choose `appearance-refined` / `blazegaze-dense16-pixel-iris-v1` using the ordinary captured points. It must beat the currently selected mapping on held-out targets, preserve individual target error and stability, and retain acceptable behavior when either or both iris boundaries disappear. The same fold-trained model is tested on refined and fallback readings; the guard uses the worse state's error and the combined states' jitter. This prevents two individually steady estimates from concealing jumps between them. Existing profiles continue using their saved representation; no extra targets, retry sequence or live model switching is added. The IR pupil detector remains separate and unchanged by this follow-up.

Independent review found the between-state jitter gap in the initial fallback check. Its stationary synthetic regression failed before the correction and passes afterward. Image tests also cover displaced landmarks, subpixel motion, ellipse roll, noise, glints, partial eyelid coverage, straight-edge distractors and cropped coordinate consistency. Whole-suite verification: **1,040 tests pass, 52,139 assertions, 112 files**; typecheck, lint, production build and whitespace checks pass.

Chrome exercised the production worker at desktop and narrow layouts without page errors. The drawn face fixtures correctly took the uncertain-boundary fallback; its added work measured approximately 0.3–0.4ms per frame on the Mac. A separate accepted-boundary microbenchmark measured approximately 0.36ms median for two synthetic eyes in Bun. These timings are development-machine measurements, not Android benchmarks. Synthetic center recovery and held-out mapping tests do not establish human gaze accuracy. Real users, lighting, eye colors, spectacles, head motion and camera distances still need evaluation before an accuracy claim. No depth channel, metric 3D eye ray, extra sensor or externally sourced weights were added. Changes remain uncommitted.
