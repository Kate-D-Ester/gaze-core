import {
  RemoteSession,
  browserEnvironment,
} from "@/features/remote-eye-tracking/session"
import { frameClock } from "./clock"
import { invoke } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { exit } from "@tauri-apps/plugin-process"
async function log(value: string) {
  await invoke("smoke_report", { value })
}
export async function smoke() {
  try {
    await new Promise((resolve) => setTimeout(resolve, 500))
    await log(
      "welcome " +
        document.querySelector("h1")?.textContent +
        " media=" +
        !!navigator.mediaDevices
    )
    const click = (text: string) =>
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent === text)!
        .click()
    const waitFor = async (selector: string) => {
      for (let i = 0; i < 100; i++) {
        if (document.querySelector(selector)) return
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      throw Error("Missing " + selector)
    }
    if (
      document.querySelectorAll("button").length !== 3 ||
      !document.body.innerText.includes("Continue with Google")
    )
      throw Error("Unexpected sign-in action")
    const credentials = await (await fetch("/test-login.json")).json()
    const email = document.querySelector<HTMLInputElement>("input[name=email]")!
    const password = document.querySelector<HTMLInputElement>(
      "input[name=password]"
    )!
    email.value = credentials.email
    password.value = "wrong-password"
    click("Sign in")
    await waitFor("[role=alert]")
    await log("invalid login rejected")
    password.value = credentials.password
    click("Sign in")
    await waitFor(".onboard section > button")
    for (
      let i = 0;
      i < 100 &&
      document.querySelector("h1")?.textContent !== "Allow camera access";
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 100))
    await log("permission UI " + document.querySelector("h1")?.textContent)
    // Never request a hardware camera in the test binary.
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => new MediaStream(),
    })
    click("Allow camera")
    await new Promise((resolve) => setTimeout(resolve, 500))
    if (!document.querySelector("main.remote-app"))
      throw Error("Remote page failed to mount")
    if (document.querySelectorAll(".remote-mode-card").length !== 1)
      throw Error("Expected webcam only")
    await log("mounted " + document.querySelector("h1")?.textContent)
    const worker = new Worker(
      new URL(
        "../web/src/features/remote-eye-tracking/remote.worker.ts",
        import.meta.url
      ),
      { type: "module" }
    )
    const message = () =>
      new Promise<
        import("@/features/remote-eye-tracking/remote-eye-tracking.types").RemoteResponse
      >((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("worker timeout")), 90000)
        worker.onmessage = ({ data }) => {
          clearTimeout(timer)
          resolve(data)
        }
        worker.onerror = (e) =>
          reject(Error(e.message + " " + e.filename + ":" + e.lineno))
      })
    const init = message()
    worker.postMessage({ type: "init", mode: "webcam" })
    const ready = await init
    await log(JSON.stringify(ready))
    if (ready.type !== "ready") throw Error("worker failed")
    const canvas = document.createElement("canvas")
    canvas.width = 640
    canvas.height = 480
    const frame = async () => {
      const bitmap = await createImageBitmap(canvas)
      const result = message()
      worker.postMessage(
        {
          type: "frame",
          frame: bitmap,
          timestamp: performance.now(),
          settings: {},
        },
        [bitmap]
      )
      const data = await result
      if (data.type !== "result" || data.observation.basePoint)
        throw Error("bad blank response " + data.type)
    }
    await frame()
    await log("blank frame correctly rejected")
    worker.terminate()
    const context = canvas.getContext("2d")!
    const face = new Image()
    if (import.meta.env.VITE_FACE_FIXTURE === "1") {
      face.src = "/test-frame.jpg"
      await face.decode()
      canvas.width = face.naturalWidth
      canvas.height = face.naturalHeight
    }
    const track = canvas.captureStream(30)
    let n = 0
    const clock = frameClock()
    let timer = 0
    const paint = () => {
      context.fillStyle = n++ % 2 ? "black" : "gray"
      context.fillRect(0, 0, 640, 480)
      if (face.naturalWidth) context.drawImage(face, n % 2, 0)
      timer = clock.request(paint)
    }
    paint()
    const video = document.createElement("video")
    video.muted = true
    video.playsInline = true
    document.body.appendChild(video)
    let detected = 0
    let seen = 0,
      last = 0,
      error = ""
    const session = new RemoteSession(
      video,
      (state) => {
        if (state.error) error = state.error
        if (state.observation && state.observation.timestamp > last) {
          last = state.observation.timestamp
          if (state.observation.basePoint) detected++
          seen++
          if (seen === 2 || seen % 20 === 0)
            void log(
              state.observation.method +
                " " +
                JSON.stringify(state.observation.timing)
            )
        }
      },
      {
        ...browserEnvironment(video),
        getStream: async () => track,
        enumerate: async () => [],
      }
    )
    await session.start("webcam")
    const start = performance.now()
    while (seen < 2 && !error && performance.now() - start < 65000)
      await new Promise((r) => setTimeout(r, 100))
    if (seen < 2) throw Error(error || "no video samples")
    await log("RemoteSession started")
    await invoke("smoke_overlay")
    await new Promise((r) => setTimeout(r, 800))
    await getCurrentWindow().close()
    await new Promise((r) => setTimeout(r, 300))
    await log(
      "window visible after close: " + (await getCurrentWindow().isVisible())
    )
    if (await getCurrentWindow().isVisible()) throw Error("Window did not hide")
    const before = seen
    const startCount = detected
    const startTime = performance.now()
    for (let i = 0; i < 80; i++) {
      await invoke("publish", {
        timestamp: performance.now(),
        quality: 1,
        point: [0.1 + (0.8 * i) / 80, 0.5],
      })
      await invoke("frame_delay")
    }
    clock.cancel(timer)
    session.dispose()
    await log("RemoteSession hidden readings: " + (seen - before) + " " + error)
    await log(
      "hidden face estimates " +
        (detected - startCount) +
        " elapsed ms " +
        (performance.now() - startTime)
    )
    if (face.naturalWidth && detected === startCount)
      throw Error("no face estimates")
    if (seen - before < 5 || error) throw Error("hidden stream stalled")
    if (track.getTracks().some((source) => source.readyState !== "ended"))
      throw Error("Camera track leaked")
    await log("camera released")
    await exit(0)
  } catch (e) {
    await log(String(e))
    await exit(1)
  }
}
