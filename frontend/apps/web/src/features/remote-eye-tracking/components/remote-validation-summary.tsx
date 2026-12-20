import { memo, useState } from "react"
import {
  SCREEN_AREAS,
  QUARTERS,
  screenArea,
} from "../../tracking-calibration/session-alignment"
import type {
  AreaFitDecision,
  CenterCheckIssue,
  RefinementScope,
} from "../../tracking-calibration/session-alignment.types"
import { EyeButtonStyles } from "@/features/tracking-ui/control-styles"
import type {
  AccuracyMapProps,
  AreaAccuracyProps,
  RemoteValidationSummaryProps,
} from "./remote-validation-summary.types"
import { Hint } from "../remote-controls"
import {
  RemoteCameraPanelStyles,
  RemoteMutedStyles,
  RemoteDetailsStyles,
  RemoteFieldStyles,
  RemoteMetricsStyles,
} from "@/features/tracking-ui/remote-styles"
export const AccuracyMap = memo(function AccuracyMap({
  validation,
  width,
  height,
  previous,
}: AccuracyMapProps) {
  const [selected, setSelected] = useState<string | number | null>(null)
  const targets = validation.targets ?? []
  const active = targets.find((dot) => dot.targetId === selected)
  let detail = "Select a target"
  if (active) {
    detail =
      active.meanPixels === null
        ? "No readings"
        : `${Math.round(active.meanPixels)} px mean error`
  }
  const size = Math.min(width, height) / 52
  return (
    <section
      aria-label="Accuracy map"
      className={`${RemoteCameraPanelStyles} py-4`}
    >
      <div className="flex items-baseline justify-between gap-3 text-xs text-[var(--dim)]">
        <span className="text-sm font-medium text-[var(--ink)]">
          {previous ? "Previous check" : "Accuracy map"}
        </span>
        <span>
          {validation.targetCount} targets · {validation.sampleCount} samples
        </span>
      </div>
      <div
        className="relative my-4 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--background)]"
        style={{
          aspectRatio: `${width} / ${height}`,
          backgroundImage:
            "radial-gradient(circle, color-mix(in srgb, var(--dim) 21%, transparent) 0.8px, transparent 1px), radial-gradient(ellipse at 50% 45%, color-mix(in srgb,var(--primary) 10%,transparent),transparent 75%)",
          backgroundSize: "16px 16px, cover",
        }}
      >
        <svg
          className="absolute inset-0 size-full"
          aria-hidden="true"
          viewBox={`0 0 ${width} ${height}`}
        >
          <g stroke="var(--dim)" opacity=".18" strokeDasharray="5 8">
            <path d={`M0 ${height / 2}h${width}M${width / 2} 0v${height}`} />
          </g>
          {targets.map(({ targetId, target, biasPixels }) => {
            const left = target[0] * width
            const top = target[1] * height
            const endX = left + (biasPixels?.[0] ?? 0)
            const endY = top + (biasPixels?.[1] ?? 0)
            return (
              <g
                key={targetId}
                opacity={active && selected !== targetId ? 0.35 : 1}
              >
                {biasPixels && (
                  <>
                    <line
                      x1={left}
                      y1={top}
                      x2={endX}
                      y2={endY}
                      stroke="var(--primary)"
                      strokeWidth={size / 7}
                    />
                    <circle
                      cx={endX}
                      cy={endY}
                      r={size * 1.6}
                      fill="var(--primary)"
                      opacity=".12"
                    />
                    <circle
                      cx={endX}
                      cy={endY}
                      r={size * 0.58}
                      fill="var(--primary)"
                    />
                  </>
                )}
                <circle
                  cx={left}
                  cy={top}
                  r={size}
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth={size / 6}
                />
              </g>
            )
          })}
        </svg>
        {targets.map(({ targetId, target, meanPixels }, index) => (
          <button
            key={targetId}
            type="button"
            aria-label={`Target ${index + 1}: ${meanPixels === null ? "no readings" : Math.round(meanPixels) + " px mean error"}`}
            aria-pressed={selected === targetId}
            onClick={() => setSelected(selected === targetId ? null : targetId)}
            className="absolute size-10 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full hover:bg-current/5 focus-visible:outline"
            style={{ left: `${target[0] * 100}%`, top: `${target[1] * 100}%` }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--dim)]">
        <span className="flex items-center gap-2">
          <span className="size-3 rounded-full border border-[var(--ink)]" />
          Target
        </span>
        <span className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-[var(--primary)]" />
          Mean gaze
        </span>
        <span aria-live="polite" className="ml-auto tabular-nums">
          {detail}
        </span>
      </div>
    </section>
  )
})
export function RemoteValidationSummary({
  validation,
  adjustedSinceValidation,
  previousTrackingSession = false,
  assessment,
  outsideCheckedPose = false,
  webcam = false,
}: RemoteValidationSummaryProps) {
  let message = assessment.message
  if (outsideCheckedPose && assessment.status === "checked") {
    message = webcam
      ? "Results reflect your last accuracy check."
      : "Outside your accuracy-checked head range. Gaze remains available."
  }
  if (previousTrackingSession) {
    message =
      "Previous accuracy check. Your calibration is available. Use the three-dot check to measure accuracy from your current position."
  }
  return (
    <>
      {adjustedSinceValidation && (
        <p className={`remote-muted ${RemoteMutedStyles}`}>
          Previous accuracy check · gaze has been adjusted.
        </p>
      )}
      {!adjustedSinceValidation && (
        <p className={`remote-muted ${RemoteMutedStyles}`} role="status">
          {message}
        </p>
      )}
      {validation && (
        <>
          <div className={`remote-metrics ${RemoteMetricsStyles}`}>
            <Hint label="Mean target error">
              <strong>
                {validation.meanPixels.toFixed(0)}
                <small className="text-base!"> px</small>
              </strong>
              <span>Mean error</span>
            </Hint>
            <Hint label="95th percentile error">
              <strong>
                {validation.p95Pixels.toFixed(0)}
                <small> px</small>
              </strong>
              <span>P95 error</span>
            </Hint>
            <Hint label="Within-target jitter">
              <strong>
                {validation.jitterPixels.toFixed(0)}
                <small> px</small>
              </strong>
              <span>Jitter</span>
            </Hint>
          </div>
          <details className={RemoteDetailsStyles}>
            <summary>Measurement details</summary>
            <p className={`remote-muted ${RemoteMutedStyles}`}>
              {validation.targetCount} targets · {validation.sampleCount}{" "}
              samples
              {validation.validFraction !== undefined &&
                ` · ${(validation.validFraction * 100).toFixed(0)}% of attempts produced a prediction`}
            </p>
            {validation.displayed?.jitterPixels != null && (
              <p className={`remote-muted ${RemoteMutedStyles}`}>
                Cursor jitter after stabilization:{" "}
                {validation.displayed.jitterPixels.toFixed(1)} px. Accuracy uses
                unfiltered coordinates.
              </p>
            )}
          </details>
        </>
      )}
    </>
  )
}

function areaOutcome(decision: AreaFitDecision) {
  const dot = decision.dot ? ` at dot ${decision.dot}` : ""
  switch (decision.reason) {
    case "applied":
      return `Updated · ${Math.round(decision.beforePx!)} → ${Math.round(decision.afterPx!)} px on two check dots`
    case "incomplete":
      return `Kept · too few usable readings${dot}`
    case "unsteady":
      return `Kept · the gaze estimate varied too much${dot}`
    case "out-of-range":
      return `Kept · the tracker couldn't correct the error${dot} within this area`
    case "worse-dot":
      return `Kept · the correction made dot ${decision.dot} worse`
    case "worse-other-area":
      return "Kept · the combined correction made another area's check dot worse"
    case "worse-reference":
      return "Kept · the correction made a dot from your previous accuracy check worse"
    case "compressed-response":
      return "Kept · the correction made gaze move too little between dots"
    case "no-gain":
      return "Kept · the two check dots showed too little improvement"
  }
}

export function centerCheckFeedback(issue: CenterCheckIssue, repeated = false) {
  const exportResults = "Use Export results so we can investigate the tracker."
  switch (issue) {
    case "insufficient-frames":
      return {
        detail:
          "The tracker captured too few continuous readings at the center.",
        next: repeated
          ? exportResults
          : "Check that both eyes are visible in the camera preview, then try Recenter eye tracking.",
      }
    case "variable-estimate":
      return {
        detail: "The gaze estimate varied too much during the center hold.",
        next: repeated ? exportResults : "Try Recenter eye tracking again.",
      }
    case "too-far":
      return {
        detail:
          "The tracker estimated a center shift larger than it can safely apply.",
        next: repeated
          ? exportResults
          : "Run the Detailed check to see where the current mapping is off.",
      }
    case "missing-area-checks":
      return {
        detail:
          "Too few quarters had usable check readings to verify the center shift.",
        next: repeated
          ? exportResults
          : "Run the Detailed check to see which areas the tracker can measure.",
      }
    case "missing-reference":
      return {
        detail:
          "There was no complete accuracy check for the current setup to verify the center shift.",
        next: repeated
          ? exportResults
          : "Run the Five-dot check or Detailed check before trying all quarters again.",
      }
    case "area-checks":
      return {
        detail:
          "The proposed center shift increased error or lost readings on an accuracy check.",
        next: repeated
          ? exportResults
          : "Run the Detailed check to see the error with the mapping in use.",
      }
    case "mapping":
      return {
        detail: "The tracker couldn't verify a consistent center correction.",
        next: exportResults,
      }
  }
}
const CENTER_OUTCOME = {
  adjusted: "Center updated.",
  aligned: "Center already aligned.",
  kept: "Center kept.",
}

export function AreaAccuracy({
  areas: activeAreas,
  lastAttempt,
  repeatedCenterIssue,
  comparison,
  validation,
  expectedDots,
  stale,
  disabled,
  restoreFiveDots,
  refine,
}: AreaAccuracyProps) {
  const [choice, setChoice] = useState<RefinementScope | null>(null)
  const targets = validation?.targets ?? []
  const perArea = expectedDots === 13 ? 3 : 1
  const areas = QUARTERS.map((area) => {
    const dots = targets.filter((t) => screenArea(t.target) === area)
    const measured =
      expectedDots !== 3 &&
      dots.length === perArea &&
      dots.every(
        (t) =>
          t.meanPixels !== null && t.validFraction >= 0.9 && t.sampleCount >= 18
      )
    const error = measured
      ? dots.reduce((sum, t) => sum + t.meanPixels!, 0) / dots.length
      : null
    return { area, error }
  })
  const ranked = areas
    .filter((a) => a.error !== null)
    .sort((a, b) => b.error! - a.error!)
  const worst =
    !stale &&
    ranked.length === areas.length &&
    Math.round(ranked[0]!.error!) > Math.round(ranked[1]!.error!)
      ? ranked[0]
      : null
  const selected = choice ?? worst?.area ?? "top-left"
  const applied =
    lastAttempt?.decisions.filter((d) => d.reason === "applied").length ?? 0
  let outcome = "No quarter corrections applied."
  if (applied && lastAttempt) {
    outcome =
      lastAttempt.scope === "all"
        ? `${applied} of ${lastAttempt.decisions.length} quarter corrections applied.`
        : "Quarter correction applied."
  }
  const areaReadingsMissing = lastAttempt?.decisions.some(
    (d) => d.reason === "incomplete" || d.reason === "unsteady"
  )
  const centerFeedback =
    lastAttempt?.centerIssue &&
    centerCheckFeedback(lastAttempt.centerIssue, repeatedCenterIssue)
  return (
    <section aria-label="Area accuracy" className="grid gap-2">
      <p className={RemoteMutedStyles}>
        Active quarter corrections ·{" "}
        {QUARTERS.filter((area) => activeAreas?.[area])
          .map((area) => SCREEN_AREAS[area])
          .join(", ") || "None"}
      </p>
      {restoreFiveDots && (
        <div>
          <button
            className={EyeButtonStyles}
            type="button"
            onClick={restoreFiveDots}
          >
            Restore five-dot calibration
          </button>
        </div>
      )}
      {lastAttempt && (
        <section
          aria-label="Last refinement result"
          className="grid gap-2 rounded border border-current/15 px-3 py-2.5"
        >
          <h3 className="text-sm font-semibold">Last refinement result</h3>
          <p role="status">{outcome}</p>
          <ul className="grid gap-1">
            {lastAttempt.decisions.map((d) => (
              <li key={d.area}>
                {SCREEN_AREAS[d.area]} · {areaOutcome(d)}
              </li>
            ))}
          </ul>
          {lastAttempt.center && (
            <p>
              <strong>{CENTER_OUTCOME[lastAttempt.center]}</strong>
              {centerFeedback &&
                ` ${centerFeedback.detail} ${centerFeedback.next}`}
            </p>
          )}
          {areaReadingsMissing && (
            <p className={RemoteMutedStyles}>
              For a quarter with missing or variable readings, check the camera
              preview and retry that quarter once. If it repeats, use Export
              results.
            </p>
          )}
          {!areaReadingsMissing &&
            applied < lastAttempt.decisions.length &&
            !centerFeedback && (
              <p className={RemoteMutedStyles}>
                Use the Detailed check to measure the accuracy of the mapping in
                use.
              </p>
            )}
        </section>
      )}
      {comparison && !stale && (
        <p>
          On the same {comparison.dots} check dots ·{" "}
          {Math.round(comparison.beforePx)} px before the last refinement,{" "}
          {Math.round(comparison.afterPx)} px after.
        </p>
      )}
      {validation && expectedDots !== 3 && (
        <>
          {worst && (
            <p>
              Largest measured error ·{" "}
              <strong>{SCREEN_AREAS[worst.area]}</strong> (
              {Math.round(worst.error!)} px)
            </p>
          )}
          <dl aria-label="Error by area" className="grid grid-cols-2 gap-2">
            {areas.map(({ area, error }) => (
              <div
                key={area}
                className="rounded border border-current/15 px-3 py-2"
              >
                <dt>{SCREEN_AREAS[area]}</dt>
                <dd>
                  {error === null
                    ? "Too few readings"
                    : Math.round(error) + " px"}
                </dd>
              </div>
            ))}
          </dl>
          <p className={RemoteMutedStyles}>
            {stale ? "Previous check" : "Mean error"} · distance from the{" "}
            {perArea === 1 ? "one dot tested" : "three dots tested"} in each
            area.
          </p>
          {expectedDots === 13 && (
            <details className={RemoteDetailsStyles}>
              <summary>Individual dots</summary>
              <ol>
                {targets.map((t) => (
                  <li key={t.targetId}>
                    {Math.round(t.target[0] * 100)}% across,{" "}
                    {Math.round(t.target[1] * 100)}% down ·{" "}
                    {t.meanPixels === null
                      ? "No readings"
                      : Math.round(t.meanPixels) + " px"}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
      <details className={RemoteDetailsStyles}>
        <summary>Improve accuracy</summary>

        <label className={RemoteFieldStyles}>
          Area to improve{" "}
          <select
            aria-label="Area to improve"
            value={selected}
            onChange={(e) => setChoice(e.target.value as RefinementScope)}
          >
            {areas.map(({ area }, index) => (
              <option key={area} value={area}>
                Q{index + 1} · {SCREEN_AREAS[area]}
              </option>
            ))}
            <option value="all">All quarters</option>
          </select>
        </label>
        <p>
          {selected === "all"
            ? "Five dots per quarter, then one center dot."
            : "Five dots in this quarter."}
        </p>
        <button
          className={EyeButtonStyles}
          type="button"
          disabled={disabled}
          onClick={() => refine(selected)}
        >
          {selected === "all" ? "Improve all quarters" : "Improve this area"}
        </button>
      </details>
    </section>
  )
}
