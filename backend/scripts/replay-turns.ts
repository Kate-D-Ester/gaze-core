import { TurnOffset } from "../src/tracking/turn-offset";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { TrackingEngine } from "../src/tracking/engine";
import { TurnGuard } from "../src/tracking/turn-guard";
import {
  measurement,
  training,
} from "../../frontend/apps/web/src/features/remote-eye-tracking/preview";
import type {
  RemoteObservation,
  Point,
  CalibrationSample,
} from "../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

const dir =
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ??
  join(homedir(), "Downloads");
const wire = (x: unknown) => JSON.parse(JSON.stringify(x));
type Reading = {
  timestamp: number;
  point: Point | null;
  phase: string;
  targetId: number;
};
const groups = new Map<string, number[][]>();
const seen = new Set<string>();
function record(group: string, before: number, after: number) {
  const rows = groups.get(group) ?? [];
  rows.push([before, after]);
  groups.set(group, rows);
}
for (const name of readdirSync(dir)
  .filter((s) =>
    /^gazecore-(remote-(ir|webcam)-result.*\.json|(ir|webcam)-(calibration|session)-.*\.zip)$/.test(
      s,
    ),
  )
  .sort()) {
  const path = join(dir, name);
  const read = (f: string) =>
    JSON.parse(
      execFileSync("unzip", ["-p", path, f + ".json"], {
        encoding: "utf8",
        maxBuffer: 128 * 1024 * 1024,
      }),
    );
  const r = name.endsWith(".zip")
    ? read("manifest").results
    : JSON.parse(readFileSync(path, "utf8"));
  if (!r) {
    console.log(name, "incomplete");
    continue;
  }
  const { width, height } = r.viewport;
  const five = r.mode === "webcam" && r.calibration.targetCount === 5;
  const kind = five ? "five" : r.mode === "ir" ? "IR" : "nine";
  const error = (p: Point, t: Point) =>
    Math.hypot((p[0] - t[0]) * width, (p[1] - t[1]) * height);
  function pair() {
    const engines = [
      new TrackingEngine(null),
      new TrackingEngine(
        process.argv.includes("--responsive")
          ? new TurnOffset("responsive")
          : process.argv.includes("--offset")
            ? new TurnOffset()
            : process.argv.includes("--guard")
              ? new TurnGuard()
              : undefined,
      ),
    ];
    const setup = five
      ? {
          type: "fit",
          viewport: { width, height },
          mode: "webcam",
          samples: training(r.samples),
        }
      : { type: "restore", model: r.calibration };
    for (const e of engines) e.handle(wire(setup));
    return (o: RemoteObservation, sequence: number) => {
      const frame = wire({
        type: "frame",
        sequence,
        epoch: 0,
        observation: measurement(o),
      });
      const [a, b] = engines.map((e) => e.handle(frame).point);
      if (!!a !== !!b) throw Error("coverage changed");
      return [a, b];
    };
  }
  try {
    const predict = pair();
    let unique = 0,
      valid = 0;
    for (const [i, { observation: o, target }] of (
      r.validationSamples as CalibrationSample[]
    ).entries()) {
      const [a, b] = predict(o, i);
      const key = JSON.stringify([
        kind,
        o.timestamp,
        o.basePoint,
        o.feature,
        target,
      ]);
      if (seen.has(key)) continue;
      seen.add(key);
      unique++;
      if (!a || !b) continue;
      valid++;
      record(kind, error(a, target), error(b, target));
    }
    console.log(name, kind, unique, valid, Math.round(r.validation.meanPixels));
    if (!name.includes("-session-")) continue;
    const run = pair(),
      bench = r.freeMotionBenchmark;
    const labels = new Map<number, Reading>(
      bench.readings.map((x: Reading) => [x.timestamp, x]),
    );
    let previous:
      | { a: Point; b: Point; i: number; target: number; time: number }
      | undefined;
    let turnStart: number | undefined;
    let matched = 0,
      scored = 0,
      inward = 0,
      changed = 0;
    for (const [i, { observation: o }] of read("observations").entries()) {
      const [a, b] = run(o, i);
      const row = labels.get(o.timestamp);
      if (!row) continue;
      labels.delete(o.timestamp);
      matched++;
      if (!a || !b || !row.point || !o.pose || o.pose.yaw == null) continue;
      scored++;
      const target = bench.targets[row.targetId].target;
      const old = error(a, target),
        next = error(b, target);
      if (old !== next) changed++;
      if (!o.vectors) {
        record("legacy " + row.phase, old, next);
        continue;
      }
      record(row.phase, old, next);
      const continuous =
        previous &&
        previous.i === i - 1 &&
        previous.target === row.targetId &&
        o.timestamp - previous.time <= 200;
      if (row.phase === "free" && previous && continuous)
        record("free step", error(a, previous.a), error(b, previous.b));
      if (!continuous || Math.abs(o.pose.yaw) < 0.25) turnStart = undefined;
      if (Math.abs(o.pose.yaw) >= 0.25) turnStart ??= o.timestamp;
      previous = { a, b, i, target: row.targetId, time: o.timestamp };
      if (row.phase === "free" && Math.abs(o.pose.yaw) >= 0.45) {
        record("large", old, next);
        record(name.slice(-17, -5), old, next);
        if (turnStart !== undefined && o.timestamp - turnStart >= 1500)
          record("sustained", old, next);
        record(target[0] === 0.5 ? "center" : "corner", old, next);
        if ((a[0] - target[0]) * (target[0] - 0.5) < 0) inward++;
      }
    }
    console.log("motion", matched, scored, inward, changed);
  } catch (e) {
    console.log(name, String(e).slice(0, 160));
    process.exitCode = 1;
  }
}
for (const [group, rows] of groups) {
  const stats = [0, 1].map((i) => {
    const errors = rows.map((row) => row[i]).sort((a, b) => a - b);
    return [
      errors.reduce((a, b) => a + b, 0) / errors.length,
      errors[Math.ceil(errors.length * 0.95) - 1],
    ].map((x) => x.toFixed(1));
  });
  console.log(
    group,
    rows.length,
    stats.flat().join(" "),
    "better/worse",
    rows.filter(([a, b]) => a > b).length,
    rows.filter(([a, b]) => a < b).length,
  );
}
