import * as T from "three"
import { cameraCenters, colors, eyeRoles, targets, v } from "./model.js"

// The renderer in eye-camera.ts uses a 13.25 mm sphere cut by an iris
// plane 12 mm from its centre, with a pupil diameter of 4.7 mm.
const north = v(0, 1, 0)
const cap = Math.acos(12 / 13.25)
const irisRadius = Math.sqrt(13.25 ** 2 - 12 ** 2)

function irisTexture() {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext("2d")
  ctx.translate(128, 128)
  const gradient = ctx.createRadialGradient(0, 0, 44, 0, 0, 128)
  gradient.addColorStop(0, "#775d3d")
  gradient.addColorStop(0.36, "#648384")
  gradient.addColorStop(0.85, "#41636e")
  gradient.addColorStop(1, "#162126")
  ctx.fillStyle = gradient
  ctx.fillRect(-128, -128, 256, 256)
  for (let i = 0; i < 180; i++) {
    ctx.rotate(Math.PI / 90)
    ctx.fillStyle = i % 3 ? "#e0f4ec38" : "#000c1880"
    ctx.fillRect(47 + 10 * Math.sin(i), 0, 61 + 9 * Math.cos(i * 7), 1.9)
  }
  ctx.fillStyle = "#070c11"
  ctx.beginPath()
  ctx.arc(0, 0, (128 * 2.35) / irisRadius, 0, 2 * Math.PI)
  ctx.fill()
  ctx.fillStyle = "#ffffffdb"
  ctx.beginPath()
  ctx.arc(19, -20, 6, 0, 2 * Math.PI)
  ctx.fill()
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

function makeEye(texture) {
  const eye = new T.Group()
  const sclera = new T.Mesh(
    new T.SphereGeometry(13.25, 80, 52, 0, Math.PI * 2, cap, Math.PI - cap),
    new T.MeshStandardMaterial({ color: 0xf2eee7, roughness: 0.46 })
  )
  const iris = new T.Mesh(
    new T.CircleGeometry(irisRadius, 80),
    new T.MeshBasicMaterial({ map: texture })
  )
  iris.position.y = 12
  iris.rotation.x = -Math.PI / 2
  eye.add(sclera, iris)
  return eye
}

function targetDisc() {
  const image = document.createElement("canvas")
  image.width = image.height = 256
  const ctx = image.getContext("2d")
  for (const [r, fill] of [
    [130, "#fffcf0"],
    [96, "#292321"],
    [64, "#fffcf0"],
    [32, "#d04721"],
  ]) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(128, 128, r, 0, Math.PI * 2)
    ctx.fill()
  }
  const map = new T.CanvasTexture(image)
  map.colorSpace = T.SRGBColorSpace
  return new T.Mesh(
    new T.CircleGeometry(12, 48),
    new T.MeshBasicMaterial({ map })
  )
}

export function createFixation(scene) {
  const group = new T.Group()
  const texture = irisTexture()
  const disc = targetDisc()
  const eyes = {}
  group.add(disc)
  for (const role of eyeRoles) {
    const eye = makeEye(texture)
    eye.position.copy(targets[role])
    group.add(eye)
    eyes[role] = eye
  }
  scene.add(group)
  const camera = new T.PerspectiveCamera(72, 1, 1, 12000)
  camera.position.set(0, 140, 104)
  camera.lookAt(0, 81, 4)

  // The straight-ahead target follows the bridge, independently of the
  // scene camera's lateral offset. z is measured from the scene lens.
  function aim(z, position) {
    const lateral = { left: -0.25, bridge: 0, right: 0.25 }[position]
    const target = disc.position
    target.set(lateral * (z + 40), 40, cameraCenters.scene.z - z)
    const angles = []
    const narrow = []
    for (const role of eyeRoles) {
      const axis = target.clone().sub(targets[role]).normalize()
      eyes[role].quaternion.setFromUnitVectors(north, axis)
      angles.push(axis)
      const pupil = targets[role].clone().addScaledVector(axis, 12)
      const towardLens = cameraCenters[role].clone().sub(pupil).normalize()
      if (axis.dot(towardLens) < 0.18) narrow.push(role)
    }
    if (narrow.length) {
      const names = narrow.map(
        (r) => r[0].toUpperCase() + r.slice(1) + " pupil"
      )
      return names.join(" and ") + " nearly edge-on. Check the live view."
    }
    if (angles.length === 1) return "Single eye · supply the working distance."
    const degrees = T.MathUtils.radToDeg(angles[0].angleTo(angles[1]))
    return "Angle between gaze rays · " + degrees.toFixed(2) + "°"
  }

  function showSensor(role) {
    // Each socket hides the opposite eye from the inward camera.
    for (const side of eyeRoles) eyes[side].visible = role === side
    disc.visible = role === "scene"
  }

  function markScene(ctx, sensor) {
    const p = disc.position.clone().project(sensor)
    const { width, height } = ctx.canvas
    ctx.save()
    ctx.translate(((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2)
    const r = 22 + (430 * 12) / (cameraCenters.scene.z - disc.position.z)
    ctx.lineCap = "round"
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2)
      ctx.beginPath()
      ctx.moveTo(-r + 13, -r)
      ctx.lineTo(-r, -r)
      ctx.lineTo(-r, -r + 13)
      ctx.lineWidth = 7
      ctx.strokeStyle = "#fff9"
      ctx.stroke()
      ctx.lineWidth = 4
      ctx.strokeStyle = "#28221d"
      ctx.stroke()
    }
    ctx.restore()
  }

  function overview(renderer, area, labels) {
    for (const side of eyeRoles) eyes[side].visible = true
    disc.visible = true
    const w = area.clientWidth,
      h = area.clientHeight
    if (!w || !h) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    renderer.render(scene, camera)
    const pixel = (point) => {
      const p = point.clone().project(camera)
      return [((1 + p.x) * w) / 2, ((1 - p.y) * h) / 2]
    }
    // Overlay true projected bearings so thin rays remain visible out to
    // 10 m. These lines never appear in the simulated camera images.
    labels.setAttribute("viewBox", "0 0 " + w + " " + h)
    labels.replaceChildren()
    function draw(tag, attrs) {
      const shape = document.createElementNS("http://www.w3.org/2000/svg", tag)
      for (const [name, value] of Object.entries(attrs))
        shape.setAttribute(name, value)
      labels.appendChild(shape)
    }
    const [cx, cy] = pixel(disc.position)
    for (const role of eyeRoles) {
      const [x, y] = pixel(targets[role])
      const color = "#" + colors[role].toString(16).padStart(6, "0")
      const d = "M" + x + " " + y + " L" + cx + " " + cy
      draw("path", { d, stroke: "#fff9", "stroke-width": 4 })
      draw("path", { d, stroke: color, "stroke-width": 2 })
      draw("circle", { cx: x, cy: y, r: 4, fill: color, stroke: "white" })
    }
    draw("circle", {
      cx,
      cy,
      r: 9,
      fill: "#fff9ef",
      stroke: "#2c2420",
      "stroke-width": 2.5,
    })
    draw("circle", { cx, cy, r: 3.5, fill: "#c74522" })
  }
  return { group, aim, overview, showSensor, markScene }
}
