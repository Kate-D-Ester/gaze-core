import { invoke } from "@tauri-apps/api/core"

// Keep one outstanding request. Hidden webviews can throttle JS timers to 1 Hz.
export function frameClock() {
  let generation = 0
  let running = false
  return {
    request(callback: () => void) {
      if (!running) {
        running = true
        void invoke("tracking_activity", { running })
      }
      const current = ++generation
      const tick = () => {
        if (current === generation) callback()
      }
      void invoke("frame_delay").then(tick, () => window.setTimeout(tick, 33))
      return current
    },
    cancel(id: number) {
      if (id === generation && running) {
        generation++
        running = false
        void invoke("tracking_activity", { running })
      }
    },
  }
}
