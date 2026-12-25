import type { Compensation } from "./prediction";
import type { RemoteCalibration } from "../../../../frontend/apps/web/src/features/remote-eye-tracking/remote-eye-tracking.types";

// Clients restore the existing strict profile on a separate socket. Keep
// extra fitted parameters local, scoped to the authenticated owner and fit.
// A miss (including process restart) leaves the original profile usable.
function key(owner: string, model: RemoteCalibration) {
  // Movement checks adjust output only. They do not replace the spatial fit.
  const spatial = {
    ...model,
    webcamDrift: undefined,
    webcamTurnGain: undefined,
  };
  const serialized = JSON.stringify([owner, spatial], (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value,
  );
  return Bun.CryptoHasher.hash("sha256", serialized, "hex");
}

export class WebcamProfiles {
  private entries = new Map<string, { expires: number; fit: Compensation }>();
  constructor(
    private limit = 128,
    private ttl = 24 * 60 * 60 * 1000,
  ) {}
  get(owner: string, model: RemoteCalibration) {
    const id = key(owner, model);
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    if (entry.expires <= Date.now()) return;
    this.entries.set(id, { expires: Date.now() + this.ttl, fit: entry.fit });
    return entry.fit;
  }
  set(owner: string, model: RemoteCalibration, fit: Compensation) {
    const now = Date.now();
    const id = key(owner, model);
    this.entries.delete(id);
    for (const [k, v] of this.entries) {
      if (v.expires > now && this.entries.size < this.limit) break;
      this.entries.delete(k);
    }
    this.entries.set(id, { expires: now + this.ttl, fit });
  }
}
