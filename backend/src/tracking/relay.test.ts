import { expect, test } from "bun:test";
import { Relay } from "./relay";

function peer(id: string) {
  const data: object[] = [];
  const closed: number[] = [];
  return {
    id,
    data,
    closed,
    send: (message: object) => data.push(message),
    close: (code: number) => closed.push(code),
  };
}

test("relay requires authorization, limits data and revokes readers when the owner stops", () => {
  const tickets = new Map([
    ["owner", { publisher: "key-a" }],
    ["reader", { reader: "key-a" }],
    ["unknown", { reader: "key-b" }],
    ["conflict", { publisher: "key-a" }],
    ["session", {}],
  ]);
  const relay = new Relay((ticket) => {
    const grant = tickets.get(ticket);
    tickets.delete(ticket);
    return grant;
  });
  const owner = peer("owner");
  const reader = peer("reader");
  const other = peer("other");
  relay.receive(owner, { ticket: "owner" });
  try {
    expect(owner.data).toEqual([{ type: "sharing", version: 1 }]);
    relay.receive(other, { ticket: "owner" });
    relay.receive(other, { ticket: "unknown" });
    relay.receive(other, { ticket: "session" });
    relay.receive(other, { ticket: "conflict" });
    expect(other.closed).toEqual([4401, 4403, 4403, 4409]);
    relay.receive(reader, { ticket: "reader" });
    const sample = { point: [0.1, 0.9], quality: 0.8, timestamp: 10 };
    relay.receive(owner, sample);
    expect(reader.data[1]).toMatchObject({
      normalized: sample.point,
      sequence: 1,
      valid: true,
    });
    relay.receive(owner, { ...sample, point: null });
    expect(reader.data[2]).toMatchObject({
      normalized: null,
      sequence: 2,
      valid: false,
    });
    relay.receive(reader, sample);
    expect(reader.closed).toEqual([4403]);
    relay.receive(owner, { ...sample, pixels: "invalid" });
    expect(owner.closed).toEqual([4400]);
    expect(reader.data.length).toBe(3);
  } finally {
    relay.close(owner.id);
  }
  expect(reader.closed.at(-1)).toBe(1000);
});
