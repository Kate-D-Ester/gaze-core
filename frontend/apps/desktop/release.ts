import { mkdir, copyFile, readdir } from "node:fs/promises"
import { join } from "node:path"
const {
  VERSION: version,
  RELEASE_REPOSITORY: repository,
  TARGET: target,
} = process.env
if (
  !version ||
  !/^\d+\.\d+\.\d+$/.test(version) ||
  !repository ||
  !/^[-\w.]+\/[-\w.]+$/.test(repository)
)
  throw Error("Missing release coordinates")
const base = "https://github.com/" + repository + "/releases"
const platforms = {
  "aarch64-apple-darwin": ["macos-arm64", "darwin-aarch64", "dmg"],
  "x86_64-apple-darwin": ["macos-x64", "darwin-x86_64", "dmg"],
  "x86_64-pc-windows-msvc": ["windows-x64", "windows-x86_64", "exe"],
  "x86_64-unknown-linux-gnu": ["linux-x64", "linux-x86_64", "AppImage"],
}
const out = "artifacts"
await mkdir(out, { recursive: true })
switch (process.argv[2]) {
  case "configure": {
    if (
      process.env.VITE_NATIVE_TEST === "1" ||
      process.env.VITE_MOBILE === "1" ||
      process.env.VITE_FACE_FIXTURE === "1"
    )
      throw Error("A desktop release cannot include a mobile or test runtime")
    const key = process.env.UPDATER_PUBLIC_KEY
    if (
      !key ||
      !process.env.VITE_API_URL?.startsWith("https://") ||
      !process.env.VITE_SITE_URL?.startsWith("https://")
    )
      throw Error("Supply signed release configuration")
    const config = await Bun.file("src-tauri/tauri.conf.json").json()
    if (key === config.plugins.updater.pubkey)
      throw Error("A separate production key is required")
    const api = new URL(process.env.VITE_API_URL)
    const site = new URL(process.env.VITE_SITE_URL)
    if (
      api.origin !== process.env.VITE_API_URL ||
      site.origin !== process.env.VITE_SITE_URL
    )
      throw Error("Use bare HTTPS origins for the API and website")
    config.app.security.csp = config.app.security.csp.replace(
      "http://localhost:4000 ws://localhost:4000",
      api.origin + " wss://" + api.host
    )
    if (
      !config.app.security.csp.includes(api.origin + " wss://" + api.host) ||
      config.app.security.csp.includes("localhost:4000") ||
      !config.plugins.updater.requireSignedVersion
    ) {
      throw Error("Incomplete release security configuration")
    }
    config.version = version
    config.identifier = "app.gazecore.desktop"
    config.productName = "GazeCore"
    config.app.windows[0].title = "GazeCore"
    Object.assign(config.plugins.updater, {
      pubkey: key,
      endpoints: [base + "/latest/download/latest.json"],
      dangerousInsecureTransportProtocol: false,
    })
    await Bun.write("src-tauri/tauri.conf.json", JSON.stringify(config))
    break
  }
  case "collect": {
    if (!target || !(target in platforms)) throw Error("Unknown target")
    const [label, platform, ext] = platforms[target as keyof typeof platforms]
    const path = join("src-tauri/target", target, "release/bundle")
    async function collect(extension: string) {
      const folder =
        extension === "app.tar.gz"
          ? "macos"
          : extension === "exe"
            ? "nsis"
            : extension.toLowerCase()
      const directory = join(path, folder)
      const files = (await readdir(directory, { withFileTypes: true })).filter(
        (file) =>
          file.isFile() &&
          file.name.startsWith("GazeCore") &&
          file.name.endsWith("." + extension)
      )
      if (files.length !== 1)
        throw Error(
          `Expected one GazeCore ${extension} in ${folder}, found ${files.length}`
        )
      const source = join(directory, files[0].name)
      const name = "GazeCore-" + version + "-" + label + "." + extension
      await copyFile(source, join(out, name))
      return { source, name }
    }
    const installer = await collect(ext)
    const update = ext === "dmg" ? await collect("app.tar.gz") : installer
    const signature = (await Bun.file(update.source + ".sig").text()).trim()
    if (!signature) throw Error("No updater signature")
    await Bun.write(
      join(out, platform + ".json"),
      JSON.stringify({
        url: base + "/download/v" + version + "/" + update.name,
        signature,
      })
    )
    break
  }
  case "manifest": {
    const entries = await Promise.all(
      Object.values(platforms).map(async ([label, platform, ext]) => {
        const entry = await Bun.file(join(out, platform + ".json")).json()
        const prefix = "GazeCore-" + version + "-" + label + "."
        const file = prefix + (ext === "dmg" ? "app.tar.gz" : ext)
        if (
          !entry.signature ||
          entry.url !== base + "/download/v" + version + "/" + file ||
          !Bun.file(join(out, file)).size ||
          !Bun.file(join(out, prefix + ext)).size
        )
          throw Error("Incomplete installer set")
        return [platform, entry]
      })
    )
    await Bun.write(
      join(out, "latest.json"),
      JSON.stringify({
        version,
        channel: "stable",
        platforms: Object.fromEntries(entries),
      })
    )
    break
  }
  default:
    throw Error("Expected configure, collect or manifest")
}
