import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { fitSize } from "@/features/gaze-bubble/bubble-size"
import { BubbleAnimator } from "@/features/gaze-bubble/bubble-motion"
import { GazeBubbleProcessor } from "@/features/gaze-bubble/gaze-bubble"
import type { PreviewOutput } from "@/features/remote-eye-tracking/preview.types"
import "./overlay.css"
const cursor = document.getElementById("cursor")!
const ring = cursor.querySelector("i")!
const filter = new GazeBubbleProcessor()
let testFrames = 0
let expiry = 0
let sequence = -1
const animator = new BubbleAnimator((x, y, transform) => {
  cursor.style.transform = `translate3d(${x}px,${y}px,0)`
  ring.style.transform = "translate(-50%,-50%) " + transform
  if (import.meta.env.VITE_NATIVE_TEST === "1" && ++testFrames === 12)
    void invoke("smoke_report", {
      value:
        "overlay animated: " +
        innerWidth +
        "x" +
        innerHeight +
        " " +
        cursor.style.transform,
    })
})
function clear() {
  cursor.classList.remove("visible")
  animator.clear()
  filter.reset()
}
type Sample = {
  size: PreviewOutput["size"]
  sequence: number
  timestampMs: number
  normalized: PreviewOutput["point"]
  motion: PreviewOutput["motion"]
}
void listen<Sample>("sample", ({ payload }) => {
  if (payload.sequence <= sequence) return
  sequence = payload.sequence
  clearTimeout(expiry)
  const { normalized: point, timestampMs: timestamp, motion } = payload
  if (!point) {
    clear()
    return
  }
  // The main and overlay webviews have different time origins. Preserve source
  // intervals for the filter and expire locally if the publisher disappears.
  const bubble = filter.update(
    { point, timestamp, motion: motion ?? undefined },
    {
      width: innerWidth,
      height: innerHeight,
      profile: "remote-webcam",
      stabilize: false,
      verified: false,
      errorRadiusPx: null,
    },
    timestamp
  )
  if (!bubble) {
    clear()
    return
  }
  const size = fitSize(payload.size, innerWidth, innerHeight)
  ring.style.width = ring.style.height = size.diameter + "px"
  animator.move(
    bubble.center[0] * innerWidth,
    bubble.center[1] * innerHeight,
    size.maximum / size.diameter,
    bubble.serviceStabilized
  )
  cursor.classList.add("visible")
  expiry = window.setTimeout(clear, 350)
})
