import type { RigRole, RigView } from "../scene-eye-tracking/rig-vision.types"
import type {
  SceneTicket,
  SceneFrame,
  ScenePrediction,
  SceneRig,
  SceneSetup,
  SceneStream,
  SceneWearer,
} from "./scene.types"

// Shared by the website, Tauri and React Native. Only deliberate board snapshots
// use the image endpoint. The live channel accepts timed numeric rays only.
export class SceneClient {
  private readonly base: string
  constructor(
    endpoint: string,
    private readonly bearer?: string,
    private readonly onUnauthorized?: () => void
  ) {
    const url = new URL(endpoint)
    const loopback = ["localhost", "127.0.0.1", "[::1]", "10.0.2.2"].includes(
      url.hostname
    )
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(url.protocol === "https:" || (loopback && url.protocol === "http:"))
    ) {
      throw new Error(
        "Use HTTPS for the tracking service outside local development."
      )
    }
    this.base = endpoint.replace(/\/+$/, "") + "/api/scene"
  }

  private async request<T>(
    path: string,
    method = "GET",
    body?: unknown
  ): Promise<T> {
    const headers: Record<string, string> = {}
    if (this.bearer) {
      headers.Authorization = "Bearer " + this.bearer
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json"
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      const response = await fetch(this.base + path, {
        method,
        headers,
        credentials: this.bearer ? "omit" : "include",
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      })
      if (response.status === 401) {
        this.onUnauthorized?.()
      }
      const data = await response.json().catch(() => null)
      if (!response.ok || data === null) {
        const message =
          typeof data?.error === "string"
            ? data.error
            : "Scene service unavailable. Check your connection."
        throw new Error(message)
      }
      return data as T
    } finally {
      clearTimeout(timer)
    }
  }
  list() {
    return this.request<SceneRig[]>("/rigs")
  }
  observe(role: RigRole, jpeg: string) {
    return this.request<RigView>("/observe", "POST", { role, jpeg })
  }
  create(setup: SceneSetup) {
    return this.request<SceneRig>("/rigs", "POST", setup)
  }
  activate(id: string) {
    return this.request<SceneRig>(
      "/rigs/" + encodeURIComponent(id) + "/activate",
      "POST"
    )
  }
  async remove(id: string) {
    await this.request("/rigs/" + encodeURIComponent(id), "DELETE")
  }
  calibrate(id: string, data: SceneWearer) {
    return this.request<SceneRig>(
      "/rigs/" + encodeURIComponent(id) + "/wearer",
      "POST",
      data
    )
  }

  async connect(
    rig: SceneRig,
    onPoint: (point: ScenePrediction) => void,
    onError: (message: string) => void
  ): Promise<SceneStream> {
    const { ticket } = await this.request<SceneTicket>("/ticket", "POST", {
      id: rig.id,
      revision: rig.revision,
      checkId: rig.checkId,
    })
    const socket = new WebSocket(this.base.replace(/^http/, "ws") + "/stream")
    return new Promise<SceneStream>((resolve, reject) => {
      let ready = false
      let closed = false
      let lastReceived = -1
      let lastSent = -1
      function close() {
        if (closed) {
          return
        }
        closed = true
        clearTimeout(timeout)
        socket.close()
      }
      function fail(message: string) {
        if (closed) {
          return
        }
        close()
        if (ready) {
          onError(message)
        } else {
          reject(new Error(message))
        }
      }
      const timeout = setTimeout(
        () => fail("Scene connection timed out."),
        10000
      )
      function send(frame: SceneFrame) {
        if (
          !ready ||
          closed ||
          socket.readyState !== 1 ||
          frame.seq <= lastSent ||
          socket.bufferedAmount > 8192
        ) {
          return
        }
        lastSent = frame.seq
        socket.send(JSON.stringify(frame))
      }
      socket.onopen = () => socket.send(JSON.stringify({ ticket }))
      socket.onclose = (event) => {
        if (event.code === 4408) {
          return fail(
            "Scene stream expired. Start tracking again to reconnect."
          )
        }
        if (!closed && event.code === 4401) {
          this.onUnauthorized?.()
        }
        fail(
          "Scene stream closed. Check your account and active rig, then reconnect."
        )
      }
      socket.onerror = () => fail("Unable to reach the scene stream.")
      socket.onmessage = ({ data }) => {
        if (closed) {
          return
        }
        try {
          const message = JSON.parse(data)
          if (!ready) {
            if (message.ready !== true) {
              return fail("The selected rig is unavailable.")
            }
            clearTimeout(timeout)
            ready = true
            resolve({ send, close })
            return
          }
          if (!Number.isSafeInteger(message.seq) || message.seq > lastSent) {
            return fail("Invalid scene result.")
          }
          if (message.seq <= lastReceived) {
            return
          }
          lastReceived = message.seq
          const pixel = message.pixel
          if (
            pixel !== null &&
            (!Array.isArray(pixel) ||
              pixel.length !== 2 ||
              !pixel.every(Number.isFinite) ||
              pixel[0] < 0 ||
              pixel[0] >= rig.lenses.scene.width ||
              pixel[1] < 0 ||
              pixel[1] >= rig.lenses.scene.height)
          ) {
            return fail("The scene result is outside the camera frame.")
          }
          const depth = message.depthMm
          if (
            depth !== null &&
            (!rig.depth ||
              rig.mode !== "both" ||
              !pixel ||
              !Number.isFinite(depth) ||
              depth < 80 ||
              depth > 10000)
          ) {
            return fail("Invalid scene depth.")
          }
          onPoint(message)
        } catch {
          fail("Invalid scene result.")
        }
      }
    })
  }
}
