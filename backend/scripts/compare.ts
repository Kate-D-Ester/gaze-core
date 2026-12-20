import {
  createAdaptiveCalibration,
  finishAdaptiveCapture,
} from "../../frontend/apps/web/src/features/remote-eye-tracking/adaptive-calibration";
import { execFileSync } from "node:child_process";
import { TrackingEngine } from "../src/tracking/engine";
import {
  measurement,
  training,
} from "../../frontend/apps/web/src/features/remote-eye-tracking/preview";
import { WebcamPrediction } from "../../frontend/apps/web/src/features/remote-eye-tracking/calibration";

const total = {
  archives: 0,
  frames: 0,
  available: 0,
  changed: 0,
  missingMismatch: 0,
  worst: 0,
  errors: 0,
};
for (const path of process.argv.slice(2)) {
  const read = (file: string) =>
    JSON.parse(
      execFileSync("unzip", ["-p", path, file], {
        maxBuffer: 128 * 1024 * 1024,
        encoding: "utf8",
      }),
    );
  const { results: r } = read("manifest.json");
  const entries = read("observations.json");
  const wire = (payload: unknown) => JSON.parse(JSON.stringify(payload));
  const engine = new TrackingEngine();
  const refit =
    !!r.samples?.length &&
    !r.calibration.headCorrection &&
    !r.calibration.motionFit &&
    !r.calibration.webcamDrift &&
    r.calibration.webcamTurnGain === undefined;
  try {
    const viewport = { width: r.viewport.width, height: r.viewport.height };
    const model = refit
      ? finishAdaptiveCapture(
          createAdaptiveCalibration("webcam", false, false, true),
          r.samples,
          viewport,
        ).result!.model
      : r.calibration;
    const predictor = new WebcamPrediction(model);
    engine.handle(
      wire(
        refit
          ? { type: "fit", samples: training(r.samples), viewport }
          : { type: "restore", model: r.calibration },
      ),
    );
    total.archives++;
    let changed = 0;
    for (const [sequence, { observation }] of entries.entries()) {
      const expected = predictor.predict(observation);
      const actual = engine.handle(
        wire({
          type: "frame",
          sequence,
          epoch: 0,
          observation: measurement(observation),
        }),
      ).point;
      total.frames++;
      if (Boolean(expected) !== Boolean(actual)) {
        total.missingMismatch++;
        continue;
      }
      if (expected && actual) {
        total.available++;
        const difference = Math.hypot(
          (actual[0] - expected[0]) * viewport.width,
          (actual[1] - expected[1]) * viewport.height,
        );
        if (difference > 1e-6) {
          total.changed++;
          changed++;
        }
        total.worst = Math.max(total.worst, difference);
      }
    }
    console.log({ refit, frames: entries.length, changed });
  } catch (e) {
    total.errors++;
    console.error(String(e).slice(0, 340));
  }
}
console.log(total);
if (!total.frames || total.errors || total.changed || total.missingMismatch)
  process.exitCode = 1;
