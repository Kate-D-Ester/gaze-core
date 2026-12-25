import { hasRgbBasePoint } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/base-point-input";
import { median } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/ir-fixation-statistics";
import type { CalibrationSample } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const minimum = 18;
// Conservative tolerances, in radians, image fractions and log face scale.
// These define a relative hold, not a requirement to face straight ahead.
const tolerance = [0.1, 0.1, 0.12, 0.045, 0.045, 0.12];

function center(rows: number[][]) {
  return rows[0].map((_, i) => median(rows.map((row) => row[i])));
}

function distance(a: number[], b: number[], limits: number[]) {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i]) / limits[i]));
}

/**
 * Trim only surplus frames that depart clearly from an established hold.
 * No sorting by time, target coordinates or error against a requested dot.
 * A dot recorded entirely in a different pose cannot be reconstructed here.
 */
export function prepareCalibration(
  samples: CalibrationSample[],
): CalibrationSample[] {
  const groups = new Map<number, CalibrationSample[]>();
  const poses = new Map<CalibrationSample, number[]>();
  for (const sample of samples) {
    const { observation: o, targetId, target } = sample;
    if (!hasRgbBasePoint(o) || o.singleRgbEye) return samples;
    poses.set(sample, poseVector(sample));
    const group = groups.get(targetId) ?? [];
    if (group.length && group[0].target.some((v, i) => v !== target[i]))
      return samples;
    group.push(sample);
    groups.set(targetId, group);
  }
  const dots = [...groups.values()];
  if (
    dots.length !== 5 ||
    dots.some((g) => g.length < minimum) ||
    new Set(dots.map((g) => g[0].target.join(","))).size !== 5
  )
    return samples;
  const poseOf = (s: CalibrationSample) => poses.get(s)!;
  const centers = dots.map((g) => center(g.map(poseOf)));
  const common = center(centers);
  // Each dot gets one vote, irrespective of frame count.
  const consensus =
    centers.filter((p) => distance(p, common, tolerance) <= 1).length >= 3;
  const reject = new Set<CalibrationSample>();
  for (const [index, group] of dots.entries()) {
    if (group.length === minimum) continue;
    const local = centers[index];
    const supported = (p: number[]) =>
      group.filter((s) => distance(poseOf(s), p, tolerance) <= 1).length >=
      minimum;
    const anchor = consensus && supported(common) ? common : local;
    if (!supported(anchor)) continue;
    const gaze = center(group.map((s) => s.observation.basePoint!));
    const candidates = group.filter((s) => {
      const motion = distance(poseOf(s), anchor, tolerance);
      const eye = distance(s.observation.basePoint!, gaze, [0.18, 0.18]);
      return motion > 1.5 || (motion > 1 && eye > 1);
    });
    if (group.length - candidates.length >= minimum)
      for (const s of candidates) reject.add(s);
  }
  return reject.size ? samples.filter((s) => !reject.has(s)) : samples;
}

function poseVector(sample: CalibrationSample) {
  const p = sample.observation.pose!;
  return [p.yaw!, p.pitch!, p.roll!, p.x, p.y, Math.log(p.scale)];
}
// Only prioritize an outlier already implicated by a failed fit.
export function firstRetry(holds: CalibrationSample[][], retry: number[]) {
  if (
    retry.length < 2 ||
    holds.length !== 5 ||
    holds.some(
      (h) =>
        h.length < minimum || h.some((s) => !hasRgbBasePoint(s.observation)),
    )
  )
    return retry;
  const poses = holds.map((h) => center(h.map(poseVector)));
  const common = center(poses);
  const deviations = poses.map((p) => distance(p, common, tolerance));
  if (deviations.filter((d) => d <= 1).length !== 4) return retry;
  const outlier = deviations.findIndex((d) => d > 1.5);
  return retry.includes(outlier) ? [outlier] : retry;
}

// Only on a rejected live fit. Select actual frames from one moving hold
// nearest the other four poses. The caller must revalidate all five dots.
export function recoverMovingHold(
  holds: CalibrationSample[][],
  retry: number[],
) {
  if (
    holds.length !== 5 ||
    holds.some(
      (g) =>
        g.length < minimum ||
        g.some(
          (s) => !hasRgbBasePoint(s.observation) || s.observation.singleRgbEye,
        ),
    )
  )
    return null;
  const centers = holds.map((g) => center(g.map(poseVector)));
  const common = center(centers);
  if (centers.filter((p) => distance(p, common, tolerance) <= 1).length < 4)
    return null;
  const offset = (s: CalibrationSample) =>
    distance(poseVector(s), common, tolerance);
  let best = -1,
    spread = 0.5;
  for (const i of retry) {
    const g = holds[i];
    if (!g || g.length <= minimum) continue;
    const scores = g.map(offset).sort((a, b) => a - b);
    const range = scores.at(-2)! - scores[1];
    if (range > spread) {
      spread = range;
      best = i;
    }
  }
  if (best < 0) return null;
  const keep = new Set(
    [...holds[best]].sort((a, b) => offset(a) - offset(b)).slice(0, minimum),
  );
  return holds.flatMap((g, i) =>
    i === best ? g.filter((s) => keep.has(s)) : g,
  );
}

function pose(s: CalibrationSample) {
  const p = s.observation.pose!;
  return [p.yaw!, p.pitch!, p.roll!, 2 * p.x, 2 * p.y, Math.log(p.scale) * 0.5];
}
// Only after both ordinary and single-hold fits fail. Revalidate the full fit.
// Keep every target and the original order. Never infer missing observations.
export function recoverConsensus(holds: CalibrationSample[][]) {
  if (
    holds.length !== 5 ||
    holds.some(
      (h) =>
        h.length < minimum ||
        h.some(
          (s) => s.observation.singleRgbEye || !hasRgbBasePoint(s.observation),
        ),
    )
  )
    return null;
  const centers = holds.map((h) => center(h.map(pose)));
  const reference = center(centers);
  const distance = (v: number[]) =>
    Math.hypot(...v.map((x, i) => x - reference[i]));
  if (centers.filter((v) => distance(v) < 0.22).length < 3) return null;
  // Prefer face-on yaw only when the typical posture already supports it.
  if (Math.abs(reference[0]) < 0.15) reference[0] = 0;
  const kept = holds.flatMap((h) => {
    const rank = h
      .map((s) => ({ s, d: distance(pose(s)) }))
      .sort((a, b) => a.d - b.d);
    const keep = new Set(rank.slice(0, minimum).map((r) => r.s));
    return h.filter((s) => keep.has(s));
  });
  return kept.length < holds.flat().length ? kept : null;
}
