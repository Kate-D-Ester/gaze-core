import { invoke } from "@tauri-apps/api/core"
import type { PreviewOutput } from "@/features/remote-eye-tracking/preview.types"

type NativeBridge = { postMessage: (value: string) => void }
const bridge = window as Window & {
  GazeCoreAndroid?: NativeBridge
  webkit?: { messageHandlers?: { gazeCore?: NativeBridge } }
}
export const phone =
  import.meta.env.VITE_MOBILE === "1"
    ? bridge.GazeCoreAndroid
      ? "android"
      : "ios"
    : undefined
export function mobileEvent(type: string, payload: object = {}) {
  const receiver =
    bridge.GazeCoreAndroid ?? bridge.webkit?.messageHandlers?.gazeCore
  if (!receiver) throw Error("Open this page in GazeCore.")
  receiver.postMessage(JSON.stringify({ type, ...payload }))
}
export async function openDevice(code: string) {
  if (phone) mobileEvent("google", { code })
  else await invoke("open_device", { code })
}
export async function output(sample: PreviewOutput) {
  if (phone) {
    const { point, quality, timestamp } = sample
    if (phone === "android")
      mobileEvent("sample", { point, quality, timestamp, size: sample.size })
    return { point, desktopPixels: null }
  }
  return invoke<{
    point: PreviewOutput["point"]
    desktopPixels: PreviewOutput["point"]
  }>("publish", sample)
}

// Android suspends animation callbacks when the Activity is behind another app.
// Request one tick at a time. The service can continue the clock while active.
export function androidClock() {
  let generation = 0
  let pending: (() => void) | undefined
  return {
    request(callback: () => void) {
      if (pending) window.removeEventListener("gaze-frame", pending)
      pending = callback
      window.addEventListener("gaze-frame", pending, { once: true })
      mobileEvent("frame")
      return ++generation
    },
    cancel(id: number) {
      if (id === generation && pending) {
        window.removeEventListener("gaze-frame", pending)
        pending = undefined
      }
    },
  }
}
