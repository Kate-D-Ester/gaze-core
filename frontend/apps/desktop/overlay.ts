import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { BubbleMotion } from "./motion"

import "./overlay.css"
const cursor = document.getElementById("cursor")!
const ring = cursor.querySelector("i")!
const motion = new BubbleMotion()
const reduced = matchMedia("(prefers-reduced-motion: reduce)")
let last = 0
let testFrames = 0
let request = 0
let expiry = 0
function clear() {
  cursor.classList.remove("visible")
  cancelAnimationFrame(request)
  request = 0
  last = 0
}
function draw(now: number) {
  const moving = motion.advance(now - last)
  last = now
  cursor.style.transform = `translate3d(${motion.x}px,${motion.y}px,0)`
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
  const s = motion.stretch
  ring.style.transform = `translate(-50%,-50%) rotate(${motion.angle}rad) scale(${1 + s},${1 - s * 0.38})`
  request = moving ? requestAnimationFrame(draw) : 0
}
void listen<{ valid: boolean; normalized: [number, number] }>(
  "sample",
  ({ payload }) => {
    clearTimeout(expiry)
    if (!payload.valid) {
      clear()
      return
    }
    const [x, y] = payload.normalized
    const now = performance.now()
    motion.move(x * innerWidth, y * innerHeight, now, reduced.matches || !last)
    cursor.classList.add("visible")
    if (!request) {
      // After a fixation the first animation step should last one display frame.
      last = now
      draw(now)
    }
    expiry = window.setTimeout(clear, 350)
  }
)
