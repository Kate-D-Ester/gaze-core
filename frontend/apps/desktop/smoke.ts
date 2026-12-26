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
    const sceneOnly = import.meta.env.VITE_SCENE_TEST === "1"
    const credentials = sceneOnly
      ? { email: "fixture@example.invalid", password: crypto.randomUUID() }
      : await (await fetch("/test-login.json")).json()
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
    if (!document.body.innerText.includes("Scene tracking"))
      throw Error("Missing scene tracking choice")
    if (sceneOnly) {
      click("Scene tracking")
      await waitFor('.scene-studio select[aria-label="Cameras"]')
      for (const mode of ["both", "left", "right"]) {
        const picker = document.querySelector<HTMLSelectElement>(
          'select[aria-label="Cameras"]'
        )!
        picker.value = mode
        picker.dispatchEvent(new Event("change", { bubbles: true }))
        await new Promise((resolve) => setTimeout(resolve, 100))
        click("3D assembly")
        await waitFor("dialog[open] iframe")
        const guide =
          document.querySelector<HTMLIFrameElement>("dialog iframe")!
        for (
          let i = 0;
          i < 100 && !guide.contentDocument?.querySelector("#leaders text");
          i++
        )
          await new Promise((resolve) => setTimeout(resolve, 100))
        if (
          guide.contentDocument?.querySelector<HTMLSelectElement>("#mode")
            ?.value !== mode ||
          !guide.contentDocument?.querySelector("#leaders text")
        )
          throw Error("Guide missing for " + mode)
        const model = guide.contentDocument
        model
          .querySelector<HTMLButtonElement>('[data-view="distance"]')
          ?.click()
        for (const mm of [350, 5000]) {
          model
            .querySelector<HTMLButtonElement>('[data-mm="' + mm + '"]')
            ?.click()
          const status = model.querySelector("#caption")?.textContent ?? ""
          const angle = mm === 350 ? "8.80°" : "0.68°"
          const expected = mode === "both" ? angle : "Single eye"
          if (
            !status.includes(expected) ||
            !model.querySelector("#feeds:not([hidden])")
          ) {
            throw Error(
              "Missing fixation view for " + mode + " at " + mm + " mm"
            )
          }
        }
        await log("Scene assembly and near/far views ready for " + mode)
        click("Close guide")
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      click("Back")
      await waitFor(".onboard section > button")
      await log("Scene tracking closed")
      await exit(0)
      return
    }
    click("Webcam tracking")
    await waitFor("main.remote-app")
    if (document.querySelector(".remote-mode-card, #scene-trials"))
      throw Error("Native app exposed a web tracker menu")
    await waitFor('[aria-label="Camera"]')
    await log("Camera setup opened without using the camera")
    document.querySelector<HTMLButtonElement>(".control-trigger")!.click()
    await waitFor("dialog[open]")
    await waitFor(".sdk-controls")
    click("Switch tracking")
    await waitFor(".onboard section > button")
    if (document.querySelector("main.remote-app, dialog[open]"))
      throw Error("Webcam setup still mounted after switch")
    click("Webcam tracking")
    await waitFor("main.remote-app")
    await log("App controls and SDK access ready")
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
    video.defaultMuted = true
    video.autoplay = true
    video.muted = true
    video.playsInline = true
    video.style.cssText =
      "position:fixed;top:0;left:0;width:320px;height:240px;z-index:1000"
    document.body.appendChild(video)
    let detected = 0
    let seen = 0,
      last = 0,
      error = ""
    const session = new RemoteSession(
      video,
      (state) => {
        if (state.error) error = state.error
        if (state.resumePreview && !document.getElementById("play-fixture")) {
          const button = document.createElement("button")
          button.id = "play-fixture"
          button.style.cssText =
            "position:fixed;bottom:30px;left:40px;background:white;color:black;padding:20px;z-index:9999"
          button.textContent = "Play simulated preview"
          button.onclick = () => {
            button.remove()
            void state.resumePreview?.()
          }
          document.body.appendChild(button)
          void log("Playback requires a user gesture")
        }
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
    await invoke("capture_display")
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
