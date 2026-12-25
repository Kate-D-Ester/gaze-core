import * as T from "three"
import { cockpit } from "./cockpit"
import { project } from "../bulb/projection"
import { Steering } from "./steering"
import { visibleGaze } from "../bulb/gaze"
import { CatchTracker } from "./catch"
import { tropicalFish } from "./fish"
import { ocean } from "./ocean"
import type { DiveInput, DiveStatus, FishTarget } from "./reef.types"

export async function loadReef() {
  return Promise.all(
    ["water", "steel", "fish"].map(async (name) => {
      const image = new Image()
      image.src = "/reef/" + name + ".webp"
      await image.decode()
      return image
    })
  )
}

function texture(image: HTMLImageElement) {
  const map = new T.Texture(image)
  map.colorSpace = T.SRGBColorSpace
  map.needsUpdate = true
  return map
}

export function dive(
  [reef, steel, atlas]: HTMLImageElement[],
  canvas: HTMLCanvasElement,
  glass: HTMLCanvasElement,
  ring: HTMLDivElement,
  reward: HTMLSpanElement,
  input: DiveInput,
  report: (status: DiveStatus) => void
) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6))
  const camera = new T.PerspectiveCamera(45, 1, 0.1, 60)
  const scene = new T.Scene()
  const background = texture(reef)
  const scales = texture(atlas)
  const water = ocean(scene, background)
  const fish = Array.from({ length: 8 }, (_, id) => {
    const model = tropicalFish(id, scales)
    scene.add(model.fish)
    return { ...model, id, returnAt: 0 }
  })
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
  let tracker = new CatchTracker()
  let round = 0
  let score = 0
  let elapsed = 0
  let clock = 0
  const steering = new Steering()
  let completed: FishTarget | null = null
  let last = performance.now()
  let lastSeen = -Infinity
  let won = -Infinity
  let previous: DiveStatus = { seconds: 60, score: 0, lost: false }
  const projection = new T.Vector3()
  const frame = cockpit(glass, steel)
  const resize = () => {
    frame.draw()
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  function render(now: number) {
    const dt = Math.max(0, (now - last) / 1000)
    last = now
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h || document.hidden) {
      return
    }
    if (round !== input.round) {
      round = input.round
      previous = { seconds: 60, score: 0, lost: false }
      score = elapsed = clock = 0
      won = lastSeen = -Infinity
      tracker = new CatchTracker()
      for (const item of fish) {
        item.returnAt = 0
      }
    }
    const gaze = input.gaze
    if (gaze) {
      lastSeen = now
    }
    const lost = now - lastSeen > 350
    const active = input.playing && !lost
    if (active) {
      elapsed += dt
    }
    if (active || !round) {
      clock += dt
    }
    const seconds = Math.max(0, Math.ceil(60 - elapsed))
    if (!seconds) {
      input.playing = false
    }
    const gain = reduced ? 0.35 : 1
    const [x, y, z] = steering.update(input, dt, lost)
    camera.rotation.set(steering.tilt * gain, steering.pan * gain, 0, "YXZ")
    const depth = Math.max(3.5, 5 + z * gain)
    project(camera, w / h, x * gain * 1.5, y * gain * 1.25, depth)
    const swell = water(clock, camera, w / h)
    frame.move(
      x * gain,
      y * gain,
      camera.rotation.y,
      camera.rotation.x,
      clock,
      swell
    )
    const point = visibleGaze(gaze)
    const pane = point ? frame.paneAt(...point) : -1
    const targets: FishTarget[] = []
    const halfHeight = Math.max(2.05, (2.15 * h) / w)
    const halfWidth = (halfHeight * w) / h
    for (const item of fish) {
      const { fish: body, id } = item
      const direction = id % 2 ? 1 : -1
      const phase = (clock * (0.042 + 0.006 * (id % 4)) + id * 0.382 + 0.08) % 1
      const distance =
        -0.25 - (id % 3) * 0.74 + 0.35 * Math.sin(clock * 0.68 + id)
      const lane = (((id * 3) % 8) - 3.5) * 0.16
      body.position.set(
        direction * (phase * 2 - 1) * (halfWidth + 0.85) * (1 - distance / 5),
        (lane + 0.095 * Math.sin(clock * 0.86 + id * 2)) *
          halfHeight *
          (1 - distance / 5),
        distance
      )
      body.rotation.y =
        (direction === 1 ? 0 : Math.PI) + 0.18 * Math.sin(clock * 2.4 + id)
      body.rotation.z = 0.1 * Math.cos(clock * 0.86 + id * 2)
      item.phase.value = clock * (6.4 + id * 0.29) + id
      body.rotation.y += 0.065 * Math.cos(item.phase.value)
      const remaining = item.returnAt - clock
      body.visible = remaining <= 0
      if (!body.visible) {
        continue
      }
      body.scale.setScalar(item.returnAt ? Math.min(1, -remaining * 3) : 1)
      projection.copy(body.position).project(camera)
      const px = ((projection.x + 1) * w) / 2
      const py = ((1 - projection.y) * h) / 2
      const radius = Math.max(
        32,
        Math.min(w, h) * 0.083,
        (h * 0.38 * depth) / (2 * halfHeight * (depth - distance))
      )
      if (
        body.scale.x === 1 &&
        pane >= 0 &&
        frame.paneAt(px / w, py / h) === pane &&
        px > radius &&
        px < w - radius &&
        py > h * 0.14 &&
        py < h * 0.86
      ) {
        targets.push({ id, x: px, y: py, radius })
      }
    }
    const caught = tracker.update(
      active && seconds && point ? [point[0] * w, point[1] * h] : null,
      input.timestamp,
      targets
    )
    if (caught) {
      const item = fish[caught.id]
      item.returnAt = clock + 3
      item.fish.visible = false
      score++
      completed = caught
      won = now
      reward.style.left = caught.x + "px"
      reward.style.top = caught.y + "px"
    }
    const finishing = now - won < 210 && input.playing
    const focus = finishing ? completed : tracker.target
    ring.hidden = !focus
    if (focus) {
      ring.style.left = focus.x + "px"
      ring.style.top = focus.y + "px"
      ring.style.width = focus.radius * 2 + "px"
      ring.style.setProperty(
        "--arc",
        (finishing ? 1 : tracker.progress) * 360 + "deg"
      )
    }
    const age = (now - won) / 740
    reward.hidden = age >= 1 || !input.playing
    if (!reward.hidden) {
      reward.style.opacity = String(1 - age)
      reward.style.transform = "translateY(" + -age * 52 + "px)"
    }
    if (
      previous.seconds !== seconds ||
      previous.score !== score ||
      previous.lost !== lost
    ) {
      previous = { seconds, score, lost }
      report(previous)
    }
    renderer.render(scene, camera)
  }
  renderer.setAnimationLoop(render)
  return () => {
    renderer.setAnimationLoop(null)
    observer.disconnect()
    const resources = new Set<T.BufferGeometry | T.Material>()
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.Points) {
        resources.add(obj.geometry)
        resources.add(obj.material)
      }
      if (obj instanceof T.InstancedMesh) {
        obj.dispose()
      }
    })
    resources.forEach((resource) => resource.dispose())
    background.dispose()
    scales.dispose()
    renderer.dispose()
  }
}
