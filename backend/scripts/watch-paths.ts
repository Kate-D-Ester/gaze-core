// Run from backend/. Coolify evaluates watch paths relative to the repository.
const build = await Bun.build({
  entrypoints: ["src/index.ts"],
  target: "bun",
  metafile: true,
  external: ["sharp", "@techstark/opencv-js"],
})
if (!build.metafile) throw new Error("Missing backend dependency graph")

const shared = Object.keys(build.metafile.inputs)
  .filter((path) => path.startsWith("../frontend/"))
  .map((path) => path.slice(3))
  .sort()
if (!shared.length) throw new Error("No shared tracker dependencies found")
console.log(["backend/**", "frontend/apps/web/tsconfig.json", ...shared].join("\n"))

export {}
