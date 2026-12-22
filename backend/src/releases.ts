import { Elysia } from "elysia";

const repository = "Kate-D-Ester/gaze-core-releases";
const installers = [
  "macos-arm64.dmg",
  "macos-x64.dmg",
  "windows-x64.exe",
  "linux-x64.AppImage",
];
const minute = 60_000;

export function releaseRoutes(fetcher: (url: string, init: RequestInit) => Promise<Response> = fetch, now = Date.now) {
  let snapshot: { version: string | null; at: number } | undefined;
  let pending: Promise<void> | undefined;
  let refreshAt = 0;
  let windowEnd = 0;
  let requests = 0;
  const clients = new Map<string, number>();

  async function refresh() {
    try {
      const response = await fetcher(
        `https://api.github.com/repos/${repository}/releases/latest`,
        {
          redirect: "error",
          signal: AbortSignal.timeout(4000),
          headers: { "User-Agent": "GazeCore-release-catalog" },
        },
      );
      if (response.status === 404) {
        snapshot = { version: null, at: now() };
      } else {
        if (!response.ok) throw Error("GitHub unavailable");
        const release = (await response.json()) as {
          tag_name: string;
          draft: boolean;
          prerelease: boolean;
          assets: { name: string; size: number; state: string }[];
        };
        if (
          release.draft !== false ||
          release.prerelease !== false ||
          !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(release.tag_name)
        )
          throw Error("Invalid stable release");
        const version = release.tag_name.slice(1);
        const names = new Set(
          release.assets
            .filter((a) => a.state === "uploaded" && a.size > 0)
            .map((a) => a.name),
        );
        if (
          !names.has("latest.json") ||
          !installers.every((id) => names.has(`GazeCore-${version}-${id}`))
        )
          throw Error("Incomplete release");
        snapshot = { version, at: now() };
      }
      refreshAt = now() + 2 * minute;
    } catch {
      refreshAt = now() + minute;
    }
  }

  return new Elysia().get(
    "/api/releases/latest",
    async ({ request, server }) => {
      const time = now();
      if (time >= windowEnd) {
        windowEnd = time + minute;
        clients.clear();
        requests = 0;
      }
      // Bound memory and total load even behind a shared reverse proxy.
      const ip = server?.requestIP(request)?.address ?? "unknown";
      const count = (clients.get(ip) ?? 0) + 1;
      if (++requests > 3000 || count > 120)
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": "60", "Cache-Control": "no-store" },
        });
      clients.set(ip, count);
      if (time >= refreshAt)
        await (pending ??= refresh().finally(() => {
          pending = undefined;
        }));
      if (!snapshot || now() - snapshot.at > 15 * minute)
        return new Response(null, {
          status: 503,
          headers: { "Retry-After": "60", "Cache-Control": "no-store" },
        });
      const { version } = snapshot;
      const downloads = version
        ? installers.map(
            (id) =>
              `https://github.com/${repository}/releases/download/v${version}/GazeCore-${version}-${id}`,
          )
        : [];
      return Response.json(
        { version, downloads },
        {
          headers: {
            "Cache-Control":
              "public, max-age=30, s-maxage=60, stale-while-revalidate=30",
          },
        },
      );
    },
  );
}
