import { inspection, Fixation, edge, visibleGaze } from "./gaze"
import * as T from "three"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { buildAssembly } from "./assembly"
import { project } from "./projection"
import type { controls } from "./controls"

export function workshop(
  canvas: HTMLCanvasElement,
  state: ReturnType<typeof controls>
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: innerWidth > 700 })
  renderer.toneMapping = T.ACESFilmicToneMapping
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(45, 1, 0.1, 60)
  scene.background = new T.Color(0x101820)
  scene.fog = new T.FogExp2(0x09121c, 0.085)
  const pm = new T.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const env = pm.fromScene(room, 0.04)
  scene.environment = env.texture
  scene.environmentIntensity = 0.44
  pm.dispose()
  room.dispose()
  const { device, parts, halo, map } = buildAssembly(scene)
  const ray = new T.Raycaster()
  function pick(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (x - rect.left)) / rect.width - 1,
        1 - (2 * (y - rect.top)) / rect.height
      ),
      camera
    )
    return (
      ray.intersectObjects(parts, true).find((hit) => hit.object !== halo)
        ?.object.userData.part ?? -1
    )
  }
  const close = [0, 0, 0]
  const destination = new T.Vector3()
  const fixation = new Fixation()
  const projected = new T.Vector3()
  const lift = [0, 0, 0]
  let lastSeen = -Infinity
  let pan = 0
  let tilt = 0
  let ratio = Math.min(devicePixelRatio, 1.6)
  let spread = 0
  let last = performance.now()
  let slow = 0
  function resize() {
    renderer.setPixelRatio(ratio)
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  function render(now: number) {
    if (document.hidden || !canvas.clientWidth || !canvas.clientHeight) {
      return
    }
    const dt = Math.max(0, Math.min(100, now - last))
    last = now
    if (dt > 36 && ++slow > 35 && ratio > 0.78) {
      ratio = Math.max(0.75, ratio * 0.78)
      slow = 0
      resize()
    }
    const [x, y, z] = state.head.map((v) =>
      Math.max(-2, Math.min(2, v * state.sensitivity))
    )
    const gain = state.reduced ? 0.34 : 1
    const target = visibleGaze(state.gaze)
    state.inspecting = inspection(
      state.inspecting,
      target ? state.focus : -1,
      z,
      state.eyeMode && state.explode && !state.reduced
    )
    const locked = state.inspecting >= 0
    const gaze = locked ? null : state.gaze
    if (gaze) {
      lastSeen = now
    }
    const hold = state.eyeMode && !gaze && now - lastSeen < 180
    const smooth = 1 - Math.exp(-dt / 220)
    if (!hold) {
      pan += ((gaze ? -edge(gaze[0]) * 0.19 : 0) - pan) * smooth
      tilt += ((gaze ? -edge(gaze[1]) * 0.13 : 0) - tilt) * smooth
    }
    camera.rotation.set(tilt * gain, pan * gain, 0, "YXZ")
    project(
      camera,
      canvas.clientWidth / canvas.clientHeight,
      x * 1.65 * gain,
      y * 1.4 * gain,
      Math.max(2.6, 5 + z * gain)
    )
    spread +=
      (Number(state.explode) - spread) *
      (state.reduced ? 1 : 1 - Math.exp(-dt / 160))
    device.rotation.y = state.turn - 0.16
    device.scale.setScalar(0.94 - 0.23 * spread)
    parts.forEach((p, i) => {
      p.position.x = (i - 1) * spread * 2.12
    })
    if (locked) {
      state.focus = state.inspecting
    } else if (!hold) {
      const hit =
        target && !state.explode
          ? pick(
              target[0] * canvas.clientWidth,
              target[1] * canvas.clientHeight
            )
          : -1
      let distances: number[] = []
      if (!state.explode) {
        distances = parts.map((_, i) => (i === hit ? 0 : 2))
      } else if (target) {
        distances = parts.map((p) => {
          p.getWorldPosition(projected).project(camera)
          const dx = (projected.x + 1) / 2 - target[0]
          const dy = (1 - projected.y) / 2 - target[1]
          return Math.hypot(dx / 0.135, dy / 0.22)
        })
      }
      const focus = fixation.update(distances, now)
      state.focus = state.eyeMode ? focus : -1
    }
    parts.forEach((p, i) => {
      const targeted = state.eyeMode && state.explode && state.focus === i
      lift[i] += (Number(targeted) - lift[i]) * smooth
      const amount = state.reduced ? 0 : lift[i]
      close[i] += (Number(state.inspecting === i) - close[i]) * smooth
      const zoom = state.reduced ? 0 : close[i]
      const away = state.reduced
        ? 0
        : close.reduce((sum, v) => sum + v, 0) - zoom
      p.position.z = amount * 0.86
      p.position.y = 0
      destination.set(0, 0.16, -0.35)
      p.position.lerp(device.worldToLocal(destination), zoom)
      destination.set(
        i === 0 || (i === 1 && close[0] > close[2]) ? -3.4 : 3.4,
        0,
        -3
      )
      p.position.lerp(device.worldToLocal(destination), away)
      p.scale.setScalar(
        1 + 0.11 * amount + zoom * [0.25, 0.56, 0.91][i] - 0.35 * away
      )
      p.rotation.z = (i === 2 ? -0.18 : 0.26) * amount
      p.traverse((m) => {
        if (m instanceof T.Mesh && m.material.emissive) {
          m.material.emissive.setHex(i === state.focus ? 0x874209 : 0)
        }
      })
    })
    renderer.render(scene, camera)
  }
  renderer.setAnimationLoop(render)
  return {
    dispose() {
      observer.disconnect()
      renderer.setAnimationLoop(null)
      scene.traverse((m) => {
        if (m instanceof T.Mesh || m instanceof T.Sprite) {
          m.geometry.dispose()
          m.material.dispose()
        }
      })
      map.dispose()
      env.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
