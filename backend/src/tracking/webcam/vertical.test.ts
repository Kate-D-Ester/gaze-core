import { expect, test } from "bun:test";
import { upperField } from "./vertical";
test("upper-field correction respects center, depth, lower field and unavailable evidence", () => {
  for (const p of [
    [0.5, 0.4],
    [0.2, 0.8],
  ] as [number, number][])
    expect(upperField(p, -0.5, 0.15, 0.22, 0.3, 0.75)).toEqual(p);
  expect(upperField([0.2, 0.45], -0.5, 0.15, 0, 0.3, 0.75)).toEqual([
    0.2, 0.45,
  ]);
  expect(upperField([0.2, 0.45], -0.5, 0.15, 0.2, NaN, 0.75)).toEqual([
    0.2, 0.45,
  ]);
});
test("correction follows relative direction, mirrors across the screen and stays bounded", () => {
  const a = upperField([0.2, 0.45], -0.5, 0.15, 0.22, 0.3, 0.75);
  const b = upperField([0.8, 0.45], 0.5, 0.15, 0.22, 0.3, 0.75);
  expect(a[1]).toBeCloseTo(b[1]);
  expect(a[1]).toBeLessThan(0.45);
  expect(a[1]).toBeGreaterThan(0.34);
  expect(upperField([0.8, 0.45], -0.3, 0, 0.22, 0.7, 0.4)[1]).toBeLessThan(
    0.45,
  );
});
