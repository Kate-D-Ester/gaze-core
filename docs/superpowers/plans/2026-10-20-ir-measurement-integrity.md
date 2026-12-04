# IR measurement integrity and source audit

**Goal:** improve measurements that feed the existing IR calibration without changing its targets, animation, validation, saved profiles or bubble.

**Scope:** existing full-face IR acquisition and reflection association. Implement inline in the current checkout; no commits, branches or worktrees. The user's standing instruction to proceed without approval takes precedence over skill approval/commit steps.

## Verified boundaries

- Published product specifications are not a disclosure of proprietary firmware.
- The supplied patent list spans Tobii, Seeing Machines, SUNY and Apple.
- Our current full-face IR readout uses pixel pupils, eye landmarks and learned head correction; it does not reconstruct corneas in metric 3D.
- A true geometric replacement needs camera intrinsics/distortion, camera-to-screen registration, identified illuminator positions, reliable glints and calibrated eye parameters. Do not fabricate these from camera labels or pupil radius.
- Video inspection measures detection and coordinate consistency; the recording has no synchronized screen targets for physical gaze-error measurement.

## Tasks

1. [x] Audit the supplied primary sources and write a concise implementation requirements report with citations and unresolved hardware inputs.
2. [x] Investigate an anatomically plausible but biased RGB iris prior excluding a real IR pupil. Test a soft prior within the independently measured opening, then reject it if recording inspection exposes identity switches. Do not ship broader bounds based on availability alone.
3. [x] Reproduce pupil movement incorrectly moving an already head-remapped reflection prediction. Use the independent eye frame for full-face reference association; preserve close-up translation behavior and ambiguity rejection.
4. [x] Replay original recording pixels through the production detector using saved face detections, compare before/after availability and measured center changes, and inspect changed fits. Do not infer screen accuracy from increased availability.
5. [x] Run focused red/green tests, full suite, lint, types, build, formatting and diff checks; request an independent review of these changes.

## Review focus

- Wrong but plausible iris predictions must not block genuine corner pupil motion.
- Keep blank, closed-eye and reflection rejection. A compact dark ellipse alone is not sufficient evidence of pupil identity; synthetic ellipse tests cannot establish this distinction on glasses/lids.
- Glint association must follow independently observed head motion rather than pupil movement; old references must expire.
- Missing reflections must preserve current pupil feedback without fabricating a PCCR observation.
- RGB/mobile, near-eye/scene tracking, profile compatibility and the consumer calibration sequence must remain unchanged.

## Ledger

- Pre-flight: search bounds feed the same detector in every IR contrast path; reference coordinates are already remapped by `IrEyeTrack`. No changes to mapping representations are required.
- Ruling: defer enabling a physical PCCR gaze mode until hardware geometry is measured; invented metric parameters would create an apparently sophisticated but unvalidated tracker.
- Search experiment: biased-prior synthetic cases reproduced missing pupils. However, paired replay on 589 original video frames with saved face proposals increased binocular availability from 420 to 429 while visual inspection exposed plausible switches onto canthus/lid patches. The wider search and its implementation-only tests were removed. Existing pupil bounds and the previously implemented detector remain in place. Better acquisition needs independently tested pupil identity, not only a larger search region.
- Source audit: read the 2005 presentation, 2004 extended abstract and FTR_BY_WLP technical manual. The 2006 chapter returned 401. The manual documents limbus/reflection measurements and nine-point calibration, but explicitly withholds the full algorithm. Findings and four implementation requirements are recorded in `docs/head-compensation-research.md`.
- Independent review approved the retained glint correction and rejected unrestricted wider pupil selection. The synthetic regressions failed before the glint correction and passed after it; no physical gaze-accuracy claim follows from these tests.
- Final verification after removing the experiment: 1,149 tests passed across 118 files, zero failures. Type checking, lint, production build, changed-source formatting and diff checks passed. A redacted credential-pattern scan of changed/untracked files found no matches. No commit, push, branch or worktree was created.

## Follow-up: source comparison and controlled acquisition

**Intent:** the user requested a comparison of both supplied collections and Tobii, followed by implementation suited to the existing single-camera IR hardware. Preserve the consumer workflow, existing successful pupil measurements, RGB/mobile processing and profile formats. Proceed inline without commits or further approval, as already instructed by the user.

**Design:** a bounded extension of existing IR acquisition. Retain the normal native/enhanced/local search as the preferred measurement. Only if it fails, try one native-pixel search over the independently measured eye opening. That recovery must have fresh original-image rim support, confidence at least 0.82, and a fresh unambiguous reflection inside the fitted pupil. Require two consecutive compatible observations no more than 750 ms apart. Compare candidates in canthus-relative coordinates when available so head translation/scale/roll do not prevent confirmation. Reset on loss, incompatible coordinate space or an explicit tracker reset. No stale pupil output, extra face inference or unmeasured PCCR geometry.

**Files:** modify `ir-eye-tracker.ts` (acquisition policy), `ir-eye-tracker.types.ts` (pending recovery type), `ir-processor.ts` (full-face-only recovery bounds), and their existing tests. Keep all declarations in existing type files. Extend the research report with a source inventory, applicability table and test results.

### Checks

- [x] Inventory each entry in Walter's list, distinguishing full method reads, screened unrelated work and unavailable texts. Read ISCAN technical pages and relevant published studies using its hardware; do not attribute external algorithms to ISCAN firmware. Compare Tobii's disclosures and prerequisites.
- [x] Reproduce blocked pixel pupils under biased iris proposals; prove a supported pupil is not displaced by a competing off-center patch. Add cold-recovery, blink/loss, stale timing and independent head-frame tests, then implement the smallest passing policy.
- [x] Replay the original recording through both policies. Inspect newly acquired fits; reject the change if it replaces existing supported measurements or materially adds wrong structures. Availability is not gaze accuracy.
- [x] Run focused tests, full suite, types, lint, build, formatting and diff checks; obtain a read-only final review.

**Ruling:** known optical geometry and labeled 3D training data are unavailable. Physical PCCR and a patent-described trained gaze network cannot be reconstructed by assigning guessed constants. This pass improves acquisition and calibration inputs; free-head metric accuracy remains an independently measurable requirement.

**Review fix:** temporal continuity alone falsely accepted repeated corner ellipses (P1). Added multiple-frame negatives with one real contralateral pupil or two corner patches; both failed before requiring the fresh interior reflection and passed afterward. Also reproduced face-loss bridging of pending evidence (P2) and added recovery-only reset on invalid face or unprocessable eye region, preserving ordinary pupil history. Raw/pose transitions and invalid-scale probes were checked by the independent reviewer. These findings were corrected in one test-driven fix pass; no reviewer request was made for speculative physical accuracy.

**Ruling:** wider acquisition may abstain when a reflection is unavailable, even with a visible dark ellipse. Supported narrow acquisition still works without glints. This conservatism prevents the reproduced known false-calibration input; it is not a claim to distinguish every possible spectacle reflection.

**Final replay:** 589 original frames with saved face proposals; 958 measured eyes and 420 binocular frames before and after, no supported replacements. The final policy rejected all three additions of the temporal-only experiment. No real-world accuracy gain is claimed. Synthetic pixel tests demonstrate recovery with fresh interior reflections. Full suite: 1,162 passed, zero failures; lint, types, production build, formatting and diff checks passed. No commits, pushes, new branches or worktrees.
