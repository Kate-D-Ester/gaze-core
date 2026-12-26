# Offline fixture and card stress checks

From `frontend/`, with the workspace dependencies and Chrome installed, run

```sh
bun apps/web/scripts/rig-assembly/build.ts
open apps/web/public/calibration/assembly.html
bun tests/scene-eye-tracking/card-stress.ts
bun run test:assembly
```

The single HTML file works offline. Use **Eye cameras** to select Left only, Right only or Both. Changing mode reloads the guide and resets the example mounts. Direct links use `assembly.html?mode=left`, `assembly.html?mode=right` or `assembly.html?mode=both`. Missing and unknown modes default to both. The scene camera stays on the glasses in every mode. A mono rig has one rear branch and one eye target. Both rims remain for occlusion.

## What the numbers measure

Chrome renders the guide at each native 4:3 resolution. The test reads each participating canvas, degrades the pixels and runs the production board detector and pose solver. A pass requires a valid board and a pose within the solver's reprojection limits. Mono runs use only the selected eye and scene. Each cell counts individual camera frames, so a failed scene frame makes the corresponding simultaneous hold unusable even when both eyes pass.

Each lens is fitted independently using the existing compact-card simulation. Held-out RMS was 0.253 px for left, 0.250 px for right and 0.271 px for scene. The test scales those intrinsics with the render size, preserving pixel centers and field of view. Real sensors may crop or change optics between modes.

| Hold | Left mount and roll | Right mount and roll | Scene |
| --- | --- | --- | --- |
| Level | Outer +45° | Nose −45° | Right |
| Turn +5° | Bottom +90° | Outer −90° | Bridge |
| Turn −5° | Nose −45° | Bottom +45° | Left |

Each row below uses the same three holds. Processing order is Gaussian blur (σ in pixels), brightness multiplier, seeded uniform RGB noise (± levels on an 8-bit scale), JPEG compression and optional grayscale or binary conversion. The binary threshold is 102. The final column is the largest per-frame RMS among accepted poses.

| Input | σ / brightness / noise / JPEG quality | Left + scene | Right + scene | Both + scene | Max RMS px |
| --- | --- | --- | --- | --- | --- |
| 640 × 480 clean | Original | 6/6 | 6/6 | 9/9 | 0.130 |
| 640 × 480 dim grayscale | 0.8 / 0.35 / 6 / 64 | 6/6 | 6/6 | 9/9 | 0.184 |
| 640 × 480 1-bit | 0.65 / 0.80 / 5 / 75 | 3/6 | 3/6 | 6/9 | 0.827 |
| 320 × 240 | 0.5 / 0.70 / 4 / 72 | 5/6 | 5/6 | 8/9 | 0.315 |
| 1280 × 960 | 1.6 / 0.45 / 8 / 55 | 6/6 | 6/6 | 9/9 | 0.131 |
| 320 × 240 severe | 4 / 0.08 / 16 / 22 | 0/6 | 0/6 | 0/9 | — |

**Keep grayscale detail in the scene feed.** All nine binary scene frames and three low-resolution scene frames had fewer than eight usable corners. The severe mix yielded no matching board in all 21 frames. All seven clean frames deliberately assigned to the wrong card were rejected. Counts describe this synthetic sample only. GPU rasterization and image-library versions can change borderline detections.

## Stereo alignment

The separate assembly check exercises all six guide views, including **Near & far**, and switches modes. For stereo it fits four simultaneous holds for each of 27 mount combinations and three additional roll combinations. Across 30 fits per lens model, maximum alignment RMS and maximum eye-center error were 0.321 px and 0.188 mm with nominal lenses, and 0.322 px and 0.998 mm with fitted lenses. The latter is close to the 1 mm test limit. The simulated direction-only check showed 29/30 samples with 0.054° RMS and 0.0925° maximum error. No point appeared during loss and all five recovery samples returned.

## Server setup from synthetic JPEGs

With dependencies installed in both `backend` and `frontend`, build the guide above, then run `bun tests/scene-eye-tracking/verify-setup.ts` from `frontend`. This test passes individual lens observations and four synchronized poses through the production setup schema and hardware solver. The pose images are JPEGs from the rendered camera views. The server decoder and detector run in process. The grids use 4 mm eye squares and 8 mm scene squares. Both solo eyes and the stereo configuration passed. The largest alignment RMS was 0.287 px and the largest camera center error was 0.881 mm.

The same test uses the estimated stereo geometry for a [near and far sweep](platform-tests.md#near-and-far-objects) and a separate sequence straight ahead of the bridge. These checks use synthetic images. Real lens focus, actual print dimensions, human fixation and live USB timing still require physical measurements.
