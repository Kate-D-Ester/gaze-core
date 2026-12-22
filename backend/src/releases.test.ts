import { expect, test } from "bun:test";
import { releaseRoutes } from "./releases";

const assets = [
  "macos-arm64.dmg",
  "macos-x64.dmg",
  "windows-x64.exe",
  "linux-x64.AppImage",
].map((id) => "GazeCore-1.2.3-" + id);
const stable = {
  tag_name: "v1.2.3",
  draft: false,
  prerelease: false,
  assets: [...assets, "latest.json"].map((name) => ({
    name,
    state: "uploaded",
    size: 100,
    browser_download_url: "https://example.org",
  })),
};
function fixture() {
  let time = 0;
  let calls = 0;
  let result = () => Response.json(stable);
  const app = releaseRoutes(
    (async () => {
      calls++;
      return result();
    }),
    () => time,
  );
  return {
    get: () => app.handle(new Request("http://localhost/api/releases/latest")),
    calls: () => calls,
    advance: (minutes: number) => {
      time += minutes * 60000;
    },
    set: (next: () => Response) => {
      result = next;
    },
  };
}
test("concurrent requests share one lookup and only GitHub installer URLs are returned", async () => {
  const f = fixture();
  const responses = await Promise.all(Array.from({ length: 20 }, f.get));
  expect(f.calls()).toBe(1);
  expect(await responses[0].json()).toEqual({
    version: "1.2.3",
    downloads: assets.map(
      (name) =>
        "https://github.com/Kate-D-Ester/gaze-core-releases/releases/download/v1.2.3/" +
        name,
    ),
  });
  f.advance(2);
  f.set(() => new Response(null, { status: 403 }));
  expect((await f.get()).status).toBe(200);
  expect(f.calls()).toBe(2);
  f.advance(15);
  expect((await f.get()).status).toBe(503);
});
test("no release is cached, new releases refresh and bursts are limited", async () => {
  const f = fixture();
  f.set(() => new Response(null, { status: 404 }));
  expect(await (await f.get()).json()).toEqual({
    version: null,
    downloads: [],
  });
  for (let i = 1; i < 120; i++) await f.get();
  expect((await f.get()).status).toBe(429);
  expect(f.calls()).toBe(1);
  f.advance(2);
  f.set(() => Response.json(stable));
  expect(((await (await f.get()).json()) as { version: string }).version).toBe(
    "1.2.3",
  );
});
test("incomplete and prerelease builds stay hidden", async () => {
  for (const patch of [
    { assets: [] },
    { draft: true },
    { prerelease: true },
    { tag_name: "v1.2.3-rc" },
  ]) {
    const f = fixture();
    f.set(() => Response.json({ ...stable, ...patch }));
    expect((await f.get()).status).toBe(503);
  }
});
