import { z } from "zod";
const sample = z.strictObject({
  point: z
    .tuple([z.number().min(0).max(1), z.number().min(0).max(1)])
    .nullable(),
  quality: z.number().min(0).max(1),
  timestamp: z.number().nonnegative(),
});
type Peer = {
  id: string;
  send(data: object): unknown;
  close(code: number): unknown;
};
type Share = {
  owner: Peer;
  readers: Map<string, Peer>;
  timer: ReturnType<typeof setTimeout>;
  sequence: number;
};

// A grant exists only while its authenticated publisher is connected.
export class Relay {
  private grants = new Map<string, Share>();
  private memberships = new Map<string, string>();
  constructor(private redeem: (ticket: string, peer: Peer) => boolean) {}
  receive(peer: Peer, raw: unknown) {
    const code = this.memberships.get(peer.id);
    if (!code) {
      const request = z
        .strictObject({ ticket: z.string(), join: z.uuid().optional() })
        .safeParse(raw);
      if (!request.success || !this.redeem(request.data.ticket, peer))
        return peer.close(4401);
      if (request.data.join) {
        const grant = this.grants.get(request.data.join);
        if (!grant || grant.readers.size >= 8) return peer.close(4403);
        grant.readers.set(peer.id, peer);
        this.memberships.set(peer.id, request.data.join);
        peer.send({ type: "ready", version: 1 });
        return;
      }
      if (this.grants.size >= 256) return peer.close(4429);
      const key = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.close(peer.id);
        peer.close(4401);
      }, 900000);
      this.grants.set(key, {
        owner: peer,
        timer,
        readers: new Map(),
        sequence: 0,
      });
      this.memberships.set(peer.id, key);
      peer.send({ type: "sharing", code: key, expiresIn: 900 });
      return;
    }
    const grant = this.grants.get(code);
    if (!grant || grant.owner.id !== peer.id) return peer.close(4403);
    const result = sample.safeParse(raw);
    if (!result.success) return peer.close(4400);
    const { point, timestamp, quality } = result.data;
    const data = {
      type: "gaze",
      version: 1,
      sequence: ++grant.sequence,
      normalized: point,
      valid: !!point,
      timestampMs: timestamp,
      quality,
    };
    for (const reader of grant.readers.values()) reader.send(data);
  }
  close(id: string) {
    const code = this.memberships.get(id);
    if (!code) return;
    this.memberships.delete(id);
    const grant = this.grants.get(code);
    if (!grant) return;
    if (grant.owner.id !== id) {
      grant.readers.delete(id);
      return;
    }
    this.grants.delete(code);
    clearTimeout(grant.timer);
    for (const reader of grant.readers.values()) {
      this.memberships.delete(reader.id);
      reader.close(1000);
    }
  }
}
