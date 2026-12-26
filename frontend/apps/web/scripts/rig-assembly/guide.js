import * as T from "three"
import { createFixation } from "./fixation.js"
import {
  assembly,
  fixture,
  glasses,
  supports,
  mode,
  eyeRoles,
  roles,
  cards,
  targets,
  cameraCenters,
  v,
  colors,
  setMount,
  roll,
} from "./model.js"
const root = document.getElementById("gc")
const el = (selector) => root.querySelector(selector)
const all = (selector) => [...root.querySelectorAll(selector)]
const labels = el("#leaders"),
  area = el(".drawing"),
  rig = el("#rig"),
  feeds = el("#feeds")
const scene = new T.Scene(),
  cam = new T.OrthographicCamera(-1, 1, 1, -1, 2, 2000)
const up = v(0, 1, 0),
  pivot = v(0, 40, 0)
scene.add(assembly)
const sun = new T.DirectionalLight(0xfff4df, 2.35)
sun.position.set(-140, 320, 55)
sun.castShadow = true
Object.assign(sun.shadow.camera, {
  left: -205,
  right: 205,
  top: 205,
  bottom: -205,
  near: 1,
  far: 780,
})
sun.shadow.camera.updateProjectionMatrix()
sun.shadow.mapSize.set(1536, 1536)
sun.shadow.bias = -0.00035
sun.shadow.normalBias = 0.24
const fill = new T.DirectionalLight(0xe2eeff, 1.6)
fill.position.set(170, 95, -210)
scene.add(sun, fill, new T.HemisphereLight(0xf8faff, 0xe4d5c5, 1.7))
const ground = new T.Mesh(
  new T.PlaneGeometry(600, 600),
  new T.ShadowMaterial({ opacity: 0.115 })
)
ground.rotation.x = -Math.PI / 2
ground.position.y = -6.3
ground.receiveShadow = true
scene.add(ground)
let renderer
let fixation
const assemblyLabel = rig.getAttribute("aria-label")
const views = {
  assembly: [
    -13,
    33,
    "One card per lens.",
    "Aim each small print at its own inward lens. Aim the large print back at the scene camera. Letters mark the backs.",
  ],
  top: [
    0,
    89.99,
    "Looking down, as the wearer.",
    "The scene card is ahead, each eye card is behind the rims. The orange base passes under the bridge without touching it.",
  ],
  stand: [
    -8,
    43,
    "One rigid stand with a single T.",
    "Stand the large card across the T. Put each small grid center above its branch. Turn and tilt the clips before locking them. Measure from C.",
  ],
  eyes: [
    180,
    9,
    "Looking at the glasses from the front.",
    "The wearer’s right is now on your left. Each print faces its own lens. The frame is hidden for clarity.",
  ],
  feeds: [
    0,
    0,
    "Simulated camera views.",
    "The scene target can sit off center because the lens is offset. Check for sharp corners in every real feed before fixing the stand.",
  ],
  distance: [
    0,
    0,
    "Near and far",
    "Remove the stand. Look straight ahead from the bridge at eye height. Measure forward from the scene lens. Try each side and watch the pupils. Brackets locate the target. The top marker is enlarged. This view illustrates geometry only.",
  ],
}
const poses = [
  [0, 0, "Level"],
  [5, 0, "Turn 5°"],
  [-5, 0, "Turn −5°"],
  [0, 5, "Tip up 5°"],
]
let view = "assembly",
  yaw = 49,
  elevation = 39,
  step = 0,
  playing = false,
  raf = 0,
  angle = [0, 0]
const deg = T.MathUtils.degToRad
function poseAt(a, b) {
  fixture.rotation.set(deg(b), deg(a), 0, "YXZ")
  fixture.position
    .copy(pivot)
    .sub(pivot.clone().applyQuaternion(fixture.quaternion))
  fixture.updateMatrixWorld(true)
}
function screen(p) {
  const q = p.clone().project(cam)
  return [
    ((q.x + 1) * area.clientWidth) / 2,
    ((1 - q.y) * area.clientHeight) / 2,
  ]
}
const tagNames = { left: "Left eye", right: "Right eye", scene: "Scene / ESP" }
const hex = (role) => "#" + colors[role].toString(16).padStart(6, "0")
function drawLabels() {
  const w = area.clientWidth,
    h = area.clientHeight,
    small = w < 490
  const point = (role) => screen(cards[role].getWorldPosition(v()))
  const svg = (tag, attrs, text) => {
    const shape = document.createElementNS("http://www.w3.org/2000/svg", tag)
    for (const [key, val] of Object.entries(attrs)) shape.setAttribute(key, val)
    if (text) shape.textContent = text
    labels.appendChild(shape)
  }
  labels.replaceChildren()
  labels.setAttribute("viewBox", "0 0 " + w + " " + h)
  const order = [...eyeRoles].sort((a, b) => point(a)[0] - point(b)[0])
  function caption(x, y, label, target, role, above = false) {
    const fill = role ? hex(role) : "#986134"
    const wd = Math.ceil((small ? 6.1 : 7) * label.length + 24)
    x = Math.max(wd / 2 + 6, Math.min(w - wd / 2 - 6, x))
    const [px, py] = target,
      sign = above ? 1 : -1
    const path =
      "M" + x + " " + (y + sign * 10) + " v" + sign * 7 + " L" + px + " " + py
    svg("path", {
      d: path,
      stroke: "var(--bg)",
      "stroke-width": 3,
      opacity: 0.89,
      fill: "none",
    })
    svg("path", { d: path, stroke: fill, "stroke-width": 1.35, fill: "none" })
    svg("circle", {
      cx: px,
      cy: py,
      r: 3.1,
      fill,
      stroke: "var(--bg)",
      "stroke-width": 1.1,
    })
    svg("rect", {
      x: x - wd / 2,
      y: y - 12,
      width: wd,
      height: 24,
      rx: 6,
      fill: "var(--bg)",
      opacity: 0.96,
    })
    svg("circle", { cx: x - wd / 2 + 10, cy: y, r: 3.5, fill })
    svg(
      "text",
      {
        x: x + 5,
        y: y + 4,
        "font-weight": 570,
        "font-size": small ? 11.5 : 13,
        "text-anchor": "middle",
        fill: "var(--fg)",
      },
      label
    )
  }
  const showScene = view !== "eyes"
  if (showScene) {
    const sceneTop = cards.scene.localToWorld(v(0, 28, 0))
    const p = screen(sceneTop)
    caption(p[0], 21, tagNames.scene, p, "scene", true)
  }
  for (const [i, r] of order.entries()) {
    const p = screen(cards[r].localToWorld(v(0, view === "top" ? 14 : -14, 0)))
    const onLeft = order.length === 1 ? p[0] < w / 2 : i === 0
    const x = onLeft
      ? Math.min(p[0] - 18, w * 0.32)
      : Math.max(p[0] + 18, w * 0.68)
    caption(x, h - 21, tagNames[r], p, r)
  }
  if (view === "stand" || view === "top") {
    const c = screen(fixture.localToWorld(v(0, 3.5, 0)))
    if (view === "stand")
      caption(
        c[0] + (small ? 44 : 66),
        Math.max(68, c[1] - Math.min(h * 0.32, 150)),
        "C · hub",
        c,
        null,
        true
      )
    else
      caption(
        c[0] - Math.min(w * 0.32, 139),
        c[1] - Math.min(h * 0.2, 95),
        "C · below",
        c,
        null,
        true
      )
  }
  if (view === "eyes" || view === "stand") return
  for (const r of roles) {
    const [ax, ay] = screen(cameraCenters[r])
    const [bx, by] = point(r),
      size = Math.hypot(bx - ax, by - ay)
    if (size < 10) continue
    const dx = (bx - ax) / size,
      dy = (by - ay) / size
    const x = bx - dx * 3,
      y = by - dy * 3
    const attr = { x1: ax, y1: ay, x2: x, y2: y }
    svg("line", {
      ...attr,
      stroke: "var(--bg)",
      "stroke-width": 3.7,
      opacity: 0.7,
    })
    svg("line", {
      ...attr,
      stroke: hex(r),
      "stroke-width": 2,
      "stroke-dasharray": "5 3",
    })
    svg("path", {
      d:
        "M" +
        (x - 8 * dx - 4 * dy) +
        " " +
        (y - 8 * dy + 4 * dx) +
        " L" +
        x +
        " " +
        y +
        " L" +
        (x - 8 * dx + 4 * dy) +
        " " +
        (y - 8 * dy - 4 * dx),
      fill: "none",
      stroke: hex(r),
      "stroke-width": 2,
    })
    svg("circle", {
      cx: ax,
      cy: ay,
      r: 3.3,
      fill: hex(r),
      stroke: "var(--bg)",
      "stroke-width": 1.1,
    })
  }
}
const sensor = new T.PerspectiveCamera(50, 640 / 480, 0.1, 450)
function cameraViews() {
  // Use the same nominal cameras as the synthetic alignment test, without lens distortion.
  const canvases = all("#feeds canvas")
  const prior = renderer.getPixelRatio()
  renderer.setPixelRatio(1)
  sensor.far = view === "distance" ? 12000 : 450
  renderer.setSize(canvases[0].width, canvases[0].height, false)
  scene.background = new T.Color(0x94999a)
  for (const [i, role] of roles.entries()) {
    if (view === "distance") fixation.showSensor(role)
    const f = role === "scene" ? 430 : 415
    sensor.fov = T.MathUtils.radToDeg(2 * Math.atan(240 / f))
    sensor.updateProjectionMatrix()
    sensor.position.copy(cameraCenters[role])
    sensor.lookAt(
      role === "scene" ? v(cameraCenters.scene.x, 62, -120) : targets[role]
    )
    sensor.rotateZ(roll[role])
    renderer.render(scene, sensor)
    const ctx = canvases[i].getContext("2d")
    ctx.drawImage(rig, 0, 0)
    if (view === "distance" && role === "scene") fixation.markScene(ctx, sensor)
  }
  renderer.setPixelRatio(prior)
  scene.background = null
}
function render() {
  poseAt(...angle)
  const checking = view === "distance"
  if (checking && !fixation) fixation = createFixation(scene)
  if (fixation) fixation.group.visible = checking
  fixture.visible = !checking
  const eyes = view === "eyes",
    stand = view === "stand",
    sensors = view === "feeds"
  // Keep the rims in the simulated camera views so they can occlude a target.
  glasses.visible = !stand && !eyes
  supports.visible = glasses.visible && !checking
  ground.visible = !sensors && !eyes && !checking
  cards.scene.visible = !eyes
  // Leave only the target faces and their supports in the eye close-up.
  for (const child of fixture.children)
    child.visible = !eyes || child === cards.left || child === cards.right
  if (checking) {
    const distance = Number(el('[data-mm][aria-pressed="true"]').dataset.mm)
    const position = el('[data-aim][aria-pressed="true"]').dataset.aim
    el("#caption").textContent = fixation.aim(distance, position)
    cameraViews()
    fixation.overview(renderer, area, labels)
    return
  }
  if (sensors) {
    cameraViews()
    return
  }
  const w = area.clientWidth,
    h = area.clientHeight
  if (!w || !h) return
  renderer.setSize(w, h, false)
  const dir = v(
    Math.sin(deg(yaw)) * Math.cos(deg(elevation)),
    Math.sin(deg(elevation)),
    Math.cos(deg(yaw)) * Math.cos(deg(elevation))
  )
  cam.position.copy(dir).multiplyScalar(630)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld()
  const sideways = v().crossVectors(up, dir).normalize(),
    vertical = v().crossVectors(dir, sideways)
  const range = [Infinity, -Infinity, Infinity, -Infinity]
  function include(p) {
    const x = p.dot(sideways),
      y = p.dot(vertical)
    range[0] = Math.min(range[0], x)
    range[1] = Math.max(range[1], x)
    range[2] = Math.min(range[2], y)
    range[3] = Math.max(range[3], y)
  }
  // The camera framing stays fixed throughout the pose demonstration.
  for (const s of [-1, 1]) {
    if (!eyes) for (const y of [0, 90]) include(v(s * 38, y, -120))
    for (const y of [0, 54]) for (const z of [17, 44]) include(v(s * z, y, z))
    if (glasses.visible) {
      for (const y of [20, 71]) include(v(75 * s, y, 1))
      include(v(75 * s, 64, 60))
      include(v(75 * s, -3, 75))
      include(v(61 * s, 33, 135))
      include(v(68 * s, 51, 98))
    }
  }
  const cx = (range[0] + range[1]) / 2,
    cy = (range[2] + range[3]) / 2
  const scale = Math.min(
    (w - 32) / (range[1] - range[0]),
    (h - 90) / (range[3] - range[2])
  )
  const offset = sideways.multiplyScalar(cx).addScaledVector(vertical, cy)
  cam.position.add(offset)
  cam.left = -w / scale / 2
  cam.right = -cam.left
  cam.top = h / scale / 2
  cam.bottom = -cam.top
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld()
  renderer.render(scene, cam)
  drawLabels()
}
const help = el("#viewHelp")
let pinned = false
function showHelp(visible) {
  help.setAttribute("aria-expanded", String(visible))
  el("#viewTip").hidden = !visible
  if (!visible) pinned = false
}
help.onpointerenter = (event) => {
  if (event.pointerType === "mouse") showHelp(true)
}
help.onpointerleave = () => {
  if (!pinned) showHelp(false)
}
help.onfocus = () => {
  if (help.matches(":focus-visible")) showHelp(true)
}
help.onclick = () => {
  pinned = !pinned
  showHelp(pinned)
}
help.onblur = () => showHelp(false)
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !el("#viewTip").hidden) {
    event.preventDefault()
    showHelp(false)
  }
})
document.addEventListener("pointerdown", (event) => {
  if (!help.contains(event.target)) showHelp(false)
})
function setView(name) {
  view = name
  ;[yaw, elevation] = views[name]
  for (const button of all("[data-view]"))
    button.setAttribute("aria-pressed", String(button.dataset.view === view))
  el("#caption").textContent = views[view][2]
  el("#viewTip").textContent = views[view][3]
  const sensors = view === "feeds"
  const checking = view === "distance"
  if (checking) {
    playing = false
    clearTimeout(holdTimer)
    cancelAnimationFrame(raf)
    angle = poses[step].slice(0, 2)
    updateState()
  }
  root.classList.toggle("checking", checking)
  for (const figure of all("#feeds figure")) {
    const role = figure.dataset.role
    const name = role === "scene" ? "Scene" : tagNames[role]
    figure.querySelector("figcaption").textContent = checking
      ? name
      : name + " camera"
  }
  el(".poses").hidden = checking
  el(".range-controls").hidden = !checking
  rig.setAttribute(
    "aria-label",
    checking
      ? "Simulated gaze rays from the glasses to the selected target"
      : assemblyLabel
  )
  area.hidden = sensors
  feeds.hidden = !sensors && !checking
  el(".key").hidden = sensors || checking
  el(".angles").hidden = sensors || checking
  el("#rays").hidden = view === "stand" || view === "eyes"
  render()
}
function selectTarget(button) {
  for (const option of button.parentElement.children)
    option.setAttribute("aria-pressed", String(option === button))
}
function updateState() {
  for (const button of all("[data-pose]"))
    button.setAttribute("aria-pressed", String(+button.dataset.pose === step))
  el("#state").textContent = "Hold " + (step + 1) + " · " + poses[step][2]
  el("#play span").textContent = playing ? "Pause" : "Play"
  el("#symbol").setAttribute(
    "d",
    playing ? "M3 2h4v12H3z M9 2h4v12H9z" : "M3 1L14 8 3 15Z"
  )
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)")
let holdTimer
function playStep(index) {
  clearTimeout(holdTimer)
  cancelAnimationFrame(raf)
  const from = angle.slice()
  const dest = poses[index]
  step = index
  updateState()
  const start = performance.now()
  function advance(now) {
    const t = reduced.matches
      ? 1
      : Math.min(1, Math.max(0, (now - start) / 580))
    const u = t * t * (3 - 2 * t)
    angle = [
      from[0] + (dest[0] - from[0]) * u,
      from[1] + (dest[1] - from[1]) * u,
    ]
    render()
    if (t < 1) {
      raf = requestAnimationFrame(advance)
      return
    }
    if (playing)
      holdTimer = setTimeout(() => {
        if (step === 3) {
          playing = false
          updateState()
          return
        }
        playStep(step + 1)
      }, 1450)
  }
  advance(start)
}
function applyMounts() {
  for (const role of roles) {
    const position = el("#" + role + "Mount").value
    const degrees = role === "scene" ? 0 : Number(el("#" + role + "Roll").value)
    setMount(role, position, degrees)
    if (role === "scene") continue
    const edges = {
      outer: role === "left" ? 135 : 45,
      nose: role === "left" ? 45 : 135,
      bottom: 90,
    }
    const tilt = position === "bottom" ? 45 : 0
    el("#" + role + "Angle").textContent =
      "O → X " + edges[position] + "° · tilt " + tilt + "°"
  }
}
const params = new URLSearchParams(location.search)
const theme = params.get("theme")
if (theme === "light" || theme === "dark") {
  document.documentElement.style.colorScheme = theme
}
const selector = el("#mode")
selector.value = mode
selector.onchange = () => {
  const url = new URL(location.href)
  url.searchParams.set("mode", selector.value)
  url.searchParams.set("view", view)
  for (const key of ["mm", "aim"]) {
    const active = el(`[data-${key}][aria-pressed="true"]`)
    url.searchParams.set(key, active.dataset[key])
  }
  location.assign(url)
}
root.classList.toggle("mono", mode !== "both")
for (const element of all("[data-role]"))
  if (!roles.includes(element.dataset.role)) element.remove()

function init() {
  applyMounts()
  for (const select of all(".mounts select"))
    select.onchange = () => {
      applyMounts()
      render()
    }

  renderer = new T.WebGLRenderer({
    canvas: rig,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  })
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  for (const button of all("[data-view]"))
    button.onclick = () => setView(button.dataset.view)
  for (const button of all("[data-mm], [data-aim]"))
    button.onclick = () => {
      selectTarget(button)
      render()
    }
  for (const button of all("[data-pose]"))
    button.onclick = () => {
      playing = false
      playStep(+button.dataset.pose)
    }
  el("#play").onclick = () => {
    playing = !playing
    if (playing) {
      playStep(step === 3 ? 0 : step)
      return
    }
    clearTimeout(holdTimer)
    updateState()
  }
  let pointer
  area.onpointerdown = (e) => {
    if (view === "distance") return
    area.setPointerCapture(e.pointerId)
    pointer = { x: e.clientX, y: e.clientY, az: yaw, alt: elevation }
  }
  area.onpointermove = (e) => {
    if (!pointer) return
    yaw = pointer.az - (e.clientX - pointer.x) * 0.45
    elevation = Math.min(
      89.99,
      Math.max(-6, pointer.alt + (e.clientY - pointer.y) * 0.38)
    )
    render()
  }
  area.onlostpointercapture = () => {
    pointer = null
  }
  el("#turnLeft").onclick = () => {
    yaw -= 30
    render()
  }
  el("#turnRight").onclick = () => {
    yaw += 30
    render()
  }
  new ResizeObserver(() => {
    if (view !== "feeds") render()
  }).observe(area)
  for (const key of ["mm", "aim"]) {
    const choices = all(`[data-${key}]`)
    const active = choices.find(
      (button) => button.dataset[key] === params.get(key)
    )
    if (active) selectTarget(active)
  }
  const initial = params.get("view")
  setView(Object.hasOwn(views, initial) ? initial : "assembly")
}
try {
  init()
} catch (error) {
  console.error(error)
  el(".mounts").hidden = true
  el(".views").hidden = true
  el(".angles").hidden = true
  el(".poses").hidden = true
  el(".key").hidden = true
  area.innerHTML = `<svg viewBox="0 0 352 310" style="font:13px system-ui" fill="var(--fg)" text-anchor="middle">
      <path d="M176 28V172 M120 28H232" fill="none" stroke="#bb804b" stroke-width="7"/>
      <path d="M31 274V152H321V274" stroke="currentColor" stroke-width="6" fill="none"/>
      <path d="M125 34H227" stroke="#248e85" stroke-width="5"/>
      <path d="M211 128L176 41" stroke="currentColor" stroke-dasharray="5 4" stroke-width="2"/>
      ${eyeRoles
        .map((role) => {
          const left = role === "left"
          return `<g transform="${left ? "" : "translate(352 0) scale(-1 1)"}">
          <path d="M176 172L100 250" stroke="#bb804b" stroke-width="7"/>
          <path d="M89 257L130 216" stroke="#248e85" stroke-width="5"/>
          <path d="M58 161L104 226" stroke="currentColor" stroke-dasharray="5 4" stroke-width="2"/>
        </g><text x="${left ? 88 : 264}" y="282">${tagNames[role]}</text>`
        })
        .join("")}
      <text x="176" y="16">Scene card</text><text x="249" y="122">Scene lens</text>
      <text x="176" y="305">Wearer side</text><text x="176" y="197">C</text>
    </svg>`
  el("#caption").textContent =
    "Top view. Teal lines mark the printed sides. Open in a WebGL 2 browser to rotate the stand."
}
