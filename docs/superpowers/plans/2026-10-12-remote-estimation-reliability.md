# Remote estimation reliability implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task. The user authorized implementation in the current checkout. Keep the research changes uncommitted after the requested checkpoint commit.

**Goal:** Improve the existing RGB appearance and measured IR pupil estimators without changing calibration, saved-profile compatibility, or the bubble interface.

**Architecture:** Retain the separate measurement pipelines and existing feature representations. Use target-balanced, quality-weighted Huber ridge fitting for remote feature calibration; learn head residuals in identifiable principal motion directions; bound head extrapolation along its original direction rather than independently clipping each coordinate. Preserve independent raw-frame validation and finite live output.

**Tech stack:** TypeScript, existing Bun tests and numerical helpers; no new runtime dependency or model weights.

**Spec:** Latest user request and the implementation audit in `docs/head-compensation-research.md`. RGB appearance personalization is supported by EyeMU and Valliappan et al.; IR pupil geometry by Świrski et al. These numerical improvements are engineering choices, not implementations claimed by those papers.

## Constraints

- Keep the nine-dot order, capture rules, validation prompts, uncertainty bubble, and scene calibration unchanged.
- Keep pretrained RGB crop/inference conventions and feature versions unchanged. Preserve the IR pupil pipeline; do not apply RGB model weights to IR data.
- Preserve target balance, paired eye/head observations, neutral gaze, profile shape, raw validation readings, and visible finite predictions outside trained pose coverage.
- Do not introduce synthetic metric depth, an unqualified 3D gaze model, extra user holds, or claims of hardware accuracy/FPS from numerical tests.

## Tasks

### 1. Robust feature fitting

- [x] Add failing synthetic regressions for contaminated but otherwise valid frames, uneven target durations, and head/eye paired response in RGB and IR feature fits.
- [x] Extract weighted ridge fitting from `remote-eye-tracking/calibration.ts` into `feature-regression.ts` and its `.types.ts` contract. Validate finite inputs. Normalize per-target quality weights, then perform bounded Huber reweighting without dropping targets or frames.
- [x] Keep held-out location scoring on all original frames and retain the existing candidate/range checks.
- [x] Run calibration, personalized appearance, joint motion, range, and profile tests.

### 2. Supported head motion

- [x] Reproduce unstable extrapolation from correlated head axes and the loss of cancellation caused by independent coordinate clipping.
- [x] Add a small symmetric principal-component decomposition in `head-motion-basis.ts`. Fit residual slopes in supported motion directions and expand coefficients back to the existing six-axis profile format.
- [x] Apply a common bounded scale to the observed head delta, preserving its direction and existing maximum correction magnitude.
- [x] Run tests for six independent axes, correlated axes, neutral anchoring, temporal hold-outs, saved profiles, and continuous finite output beyond captured motion.

### 3. Verification and evidence

- [x] Document primary sources, their hardware requirements, the chosen changes, numerical results, and unverified physical limits in the existing research document.
- [x] Run focused tests, full tests, type checking, lint, production build, diff checks, and a diff secret scan. Do not alter thresholds just to pass a particular personal recording.
- [x] Confirm no additional model inference, UI changes, package changes, commit, push, branch, or worktree was introduced.

## Review focus

Outliers must not shrink edge response. Longer target holds must not dominate. Legitimate center head motion must not be treated as missing gaze. Correlated poses cannot establish independent six-axis accuracy. Old profiles must remain readable, and new corrections must not move neutral gaze or hide output at unseen poses.

## Execution record

- Checkpoint: `9c8323b`; later estimation changes remain uncommitted.
- Robust fitting: the three contaminated-frame calibration tests failed before the change and pass afterward. Equal-quality contamination also reproduced a masked-outlier defect and now passes. Uneven target durations and paired head/eye response remain covered.
- Head fitting: near-collinear motion and coupled-bound cancellation both failed before their fixes and pass afterward. Six-axis, temporal, neutral, finite-output and profile checks pass.
- Review correction: avoid unconditional robust refits; use within-target MAD, frozen feature units, and converged-weight termination. Independent review reran 45 focused tests successfully and found no remaining material defect.
- Final verification: 1,110 tests across 117 files, zero failures; type checking, lint, production build, diff checks and secret scans passed. No further commit, push, branch or worktree created.
