import { cp, rm } from "node:fs/promises"
await rm("public", { recursive: true, force: true })
for (const path of [
  "models/remote-eye-tracking",
  "vision-runtime/gaze-direction",
  "vision-runtime/LICENSE",
]) {
  await cp("../web/public/" + path, "public/" + path, { recursive: true })
}

// Build into the desktop bundle without changing the web app's public files.
if (process.env.VITE_MOBILE !== "1") {
  const { prepareRigAssembly } =
    await import("../web/scripts/rig-assembly/build")
  await prepareRigAssembly("public/calibration")
  const guide = Bun.file("public/calibration/assembly.html")
  const html = await guide.text()
  const bundle = html.match(/<script>([\s\S]*?)<\/script>/)
  if (!bundle?.[1]?.trim()) throw Error("Missing assembly guide script")
  // Keep script-src restricted to packaged scripts, including in the iframe.
  await Bun.write("public/calibration/assembly.js", bundle[1])
  await Bun.write(
    guide,
    html.replace(bundle[0], '<script src="./assembly.js"></script>')
  )
}
