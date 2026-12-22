import { check } from "@tauri-apps/plugin-updater"
import { relaunch } from "@tauri-apps/plugin-process"

let busy = false
export function trackingBusy(value: boolean) {
  busy = value
}
export function startUpdates(report: (message: string) => void) {
  let checking = false
  async function run() {
    if (checking) return
    checking = true
    let update
    try {
      update = await check({ timeout: 10000 })
      if (!update) return
      const channel = import.meta.env.VITE_CHANNEL || "preview"
      if (update.rawJson.channel !== channel) throw Error("Wrong channel")
      report("Update available · downloading " + update.version)
      let bytes = 0
      await update.download((event) => {
        if (event.event === "Progress") {
          bytes += event.data.chunkLength
          report(
            "Downloading " +
              update!.version +
              " · " +
              (bytes / 1048576).toFixed(1) +
              " MB"
          )
        }
      })
      if (busy) report("Update ready · will restart when tracking stops")
      while (busy) await new Promise((resolve) => setTimeout(resolve, 2000))
      report("Installing " + update.version)
      await update.install()
      await relaunch()
    } catch {
      if (update) {
        report("Update paused · will retry automatically")
        setTimeout(() => report(""), 6000)
      }
    } finally {
      checking = false
      await update?.close().catch(() => {})
    }
  }
  void run()
  const timer = setInterval(run, 15 * 60 * 1000)
  return () => clearInterval(timer)
}
