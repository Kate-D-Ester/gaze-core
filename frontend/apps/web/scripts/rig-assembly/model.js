import * as T from "three"
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"
const patterns = CARD_BITS
export const v = (...xyz) => new T.Vector3(...xyz)
const requested = new URLSearchParams(location.search).get("mode")
export const mode = ["left", "right"].includes(requested) ? requested : "both"
export const eyeRoles = mode === "both" ? ["left", "right"] : [mode]
export const roles = [...eyeRoles, "scene"]
export const colors = { left: 0x00887f, right: 0xc44a20, scene: 0x4059cb }
export const cameraCenters = {
  left: v(-53, 40, 7),
  right: v(53, 40, 7),
  scene: v(33, 62, -10),
}
export const targets = {
  left: v(-30, 40, 30),
  right: v(30, 40, 30),
  scene: v(0, 62, -120),
}
export const assembly = new T.Group(),
  fixture = new T.Group(),
  glasses = new T.Group(),
  supports = new T.Group()
assembly.add(fixture, glasses, supports)
const solid = (color, roughness = 0.52, metalness = 0.1) =>
  new T.MeshStandardMaterial({ color, roughness, metalness })
const acetate = solid(0x202128, 0.28, 0.08),
  black = solid(0x12181c),
  glass = solid(0x1a4c62, 0.12, 0.5)
const gold = solid(0xe2a05a, 0.4, 0.45),
  copper = solid(0xb76b3d, 0.5, 0.44)
const steel = solid(0x8896a1, 0.36, 0.62),
  dark = solid(0x39404a),
  green = solid(0x20493e)
const tape = solid(0xeadab7, 0.8, 0),
  tapeEdge = solid(0xb6a688),
  paper = solid(0xf4eee0),
  grey = solid(0x717f89)
const up = v(0, 1, 0)
const group = (parent, pos = v()) => {
  const g = new T.Group()
  g.position.copy(pos)
  parent.add(g)
  return g
}
function mesh(parent, geometry, material, pos = v()) {
  const m = new T.Mesh(geometry, material)
  m.position.copy(pos)
  m.castShadow = true
  m.receiveShadow = true
  parent.add(m)
  return m
}
function box(parent, p, w, h, d, material, r = 0) {
  const geo = r
    ? new RoundedBoxGeometry(w, h, d, 2, r)
    : new T.BoxGeometry(w, h, d)
  return mesh(parent, geo, material, p)
}
function rod(parent, start, end, r, material, top = r, sides = 18) {
  const delta = end.clone().sub(start)
  const m = mesh(
    parent,
    new T.CylinderGeometry(top, r, delta.length(), sides),
    material,
    start.clone().lerp(end, 0.5)
  )
  m.quaternion.setFromUnitVectors(up, delta.normalize())
  return m
}
function pipe(parent, coords, r, mat, closed = false) {
  const path = new T.CatmullRomCurve3(
    coords.map((a) => v(...a)),
    closed
  )
  return mesh(
    parent,
    new T.TubeGeometry(path, coords.length * 5, r, 9, closed),
    mat
  )
}
function rail(parent, from, to, w, h, mat, r = 0.7) {
  const ob = box(
    parent,
    from.clone().lerp(to, 0.5),
    w,
    h,
    from.distanceTo(to),
    mat,
    r
  )
  ob.lookAt(to)
  return ob
}
function texture(role, front) {
  const canvas = document.createElement("canvas")
  canvas.width = 900
  canvas.height = 700
  const ctx = canvas.getContext("2d")
  ctx.fillStyle = front ? "#fffef9" : "#e6e2d8"
  ctx.fillRect(0, 0, 900, 700)
  const color = "#" + colors[role].toString(16).padStart(6, "0")
  ctx.fillStyle = color
  if (!front) {
    ctx.fillRect(0, 0, 900, 34)
    ctx.font = "bold 280px Arial"
    ctx.textAlign = "center"
    ctx.fillText(role[0].toUpperCase(), 450, 425)
    ctx.font = "bold 62px Arial"
    ctx.fillText("BACK", 450, 540)
  } else {
    ctx.fillRect(0, 0, 900, 15)
    ctx.fillStyle = "#141616"
    ctx.font = "bold 45px Arial"
    ctx.fillText("O", 44, 85)
    ctx.fillText("X", 821, 85)
    ctx.fillText("Y", 44, 651)
    let index = 0
    for (let row = 0; row < 5; row++)
      for (let col = 0; col < 7; col++) {
        const x = 100 + col * 100,
          y = 100 + row * 100
        if ((row + col) % 2 === 0) {
          ctx.fillRect(x, y, 100, 100)
          continue
        }
        ctx.fillRect(x + 15, y + 15, 70, 70)
        const code = patterns[role][index++]
        ctx.fillStyle = "#fffef9"
        for (let bit = 0; bit < 25; bit++) {
          if (code & (1 << (24 - bit)))
            ctx.fillRect(
              x + 25 + (bit % 5) * 10,
              y + 25 + Math.floor(bit / 5) * 10,
              10,
              10
            )
        }
        ctx.fillStyle = "#141616"
      }
  }
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  return new T.MeshBasicMaterial({ map: tex })
}
export const cards = {}
const cameras = {},
  carriers = {},
  holders = {}
function target(role) {
  const scene = role === "scene"
  const w = scene ? 72 : 36,
    h = scene ? 56 : 28,
    center = targets[role]
  const g = group(fixture, center)

  const trim = solid(colors[role])
  box(g, v(0, 0, -0.82), w + 0.7, h + 0.7, 1.54, trim, 0.35)
  const page = mesh(g, new T.PlaneGeometry(w, h), texture(role, true))
  page.castShadow = false
  const back = mesh(
    g,
    new T.PlaneGeometry(w, h),
    texture(role, false),
    v(0, 0, -1.61)
  )
  back.rotation.y = Math.PI
  cards[role] = g
  if (!scene) {
    // Rotate the clamp behind the print. The support foot stays on its branch.
    const holder = (holders[role] = group(fixture, v(center.x, 0, center.z)))
    rod(holder, v(), v(0, 5, 0), 2.5, copper)
    rod(holder, v(0, 4, 0), v(0, 4, -18), 1.3, gold)
    rod(holder, v(0, 4, -18), v(0, center.y, -18), 1.3, gold)
    rod(holder, v(0, center.y, -18), v(0, center.y, -2), 1.3, gold)
    box(g, v(0, 0, -3), 11, 8, 2.8, copper, 0.6)
    return
  }
  for (const x of [-23, 23]) {
    rod(g, v(x, -center.y, 0), v(x, -h / 2, -0.02), 1.32, gold)
    box(g, v(x, -h / 2 - 0.8, -0.72), 6, 3.4, 3.6, copper, 0.5)
    box(g, v(x, -h / 2 + 1, -2.35), 6, 5, 1.55, copper, 0.5)
    rod(g, v(x, -center.y, 0), v(x, 3.1 - center.y, 0), 2.5, copper)
  }
}
for (const role of roles) target(role)
rail(fixture, v(), v(0, 0, -120), 5, 3.4, gold)
rail(fixture, v(-38, 0, -120), v(38, 0, -120), 5, 3.4, gold)
for (const role of eyeRoles)
  rail(fixture, v(), v(role === "left" ? -45 : 45, 0, 45), 5, 3.4, gold)
for (const z of [0, -120]) {
  rod(fixture, v(0, -2.4, z), v(0, 2.3, z), 5.4, copper)
  rod(fixture, v(0, 2.3, z), v(0, 3.2, z), 3, steel)
  rod(fixture, v(0, 3.2, z), v(0, 3.5, z), 1.2, dark, 1.2, 6)
}
function makeCamera(role) {
  const point = cameraCenters[role]
  const g = group(glasses, point)
  cameras[role] = g
  box(g, v(0, 0, -6.7), 10, 10, 3.6, black, 0.9)
  for (const [a, b, r, mat] of [
    [-6, -3, 4.4, dark],
    [-3, -0.8, 4.8, acetate],
    [-0.8, -0.4, 3.85, steel],
    [-0.4, -0.1, 3.42, black],
    [-0.1, 0, 2.7, glass],
  ]) {
    rod(g, v(0, 0, a), v(0, 0, b), r, mat)
  }
  const accent = new T.MeshBasicMaterial({ color: colors[role] })
  mesh(g, new T.TorusGeometry(4.13, 0.42, 8, 36), accent, v(0, 0, -0.55))
}
for (const role of roles) makeCamera(role)
for (const s of [-1, 1]) {
  const outline = [
    [7, 52, 0],
    [16, 57, 0],
    [39, 59, 0],
    [61, 57, 1],
    [65, 52, 2],
    [62, 33, 2],
    [53, 21, 1],
    [33, 19, 0],
    [19, 21, 0],
    [12, 28, 0],
    [7, 43, 0],
  ]
  pipe(
    glasses,
    outline.map(([x, y, z]) => [s * x, y, z]),
    2.38,
    acetate,
    true
  )
  pipe(
    glasses,
    [
      [s * 6, 50, 0],
      [s * 19, 57, 0],
      [s * 39, 58, 0],
      [s * 65, 55, 1],
      [s * 68, 53, 3],
    ],
    2.7,
    acetate
  )
  box(glasses, v(s * 66, 53, 4), 7, 8, 10, acetate, 1.5)
  rod(glasses, v(s * 66, 49, 7), v(s * 66, 57.2, 7), 1.45, steel)
  rail(glasses, v(66 * s, 53, 7), v(68 * s, 52, 93), 4.4, 7.6, acetate, 1.8)
  pipe(
    glasses,
    [
      [68 * s, 52, 91],
      [68 * s, 51, 99],
      [66 * s, 46, 110],
      [60 * s, 36, 128],
      [58 * s, 34, 135],
    ],
    2.9,
    acetate
  )
  // The separate grey blocks only support the glasses.
  box(supports, v(67 * s, 24, 75), 5, 51, 13, grey, 1.4)
  box(supports, v(67 * s, -2, 75), 20, 3, 30, dark, 1.2)
  box(supports, v(67 * s, 48, 75), 10, 3, 16, dark, 0.7)
  // Taped diagonal camera carrier and leads returning to its hinge.
  const role = s < 0 ? "left" : "right"
  if (!eyeRoles.includes(role)) continue
  const carrier = (carriers[role] = group(glasses))
  const high = v(s * 66, 56, 1),
    low = v(s * 44, 21, 0)
  rail(carrier, high, low, 6.7, 5.7, dark)
  for (const t of [0.11, 0.34, 0.66, 0.86]) {
    const a = high.clone().lerp(low, t - 0.084),
      b = high.clone().lerp(low, t + 0.084)
    rod(carrier, a, b, 4.4, tape)
    rod(carrier, b, b.clone().lerp(low, 0.01), 4.45, tapeEdge)
  }
  for (const [a, b] of [
    [19, 25],
    [28, 34],
    [37, 43],
  ]) {
    rod(
      carrier,
      v(s * a, 20 + Math.abs(a - 34) * 0.12, 0),
      v(s * b, 20 + Math.abs(b - 34) * 0.12, 0),
      3,
      tape
    )
  }
  for (let i = 0; i < 2; i++)
    pipe(
      carrier,
      [
        [s * 59, 42, 2 + i],
        [s * 67, 54, 2 + i],
        [s * 69, 60, 6 + i],
        [s * 68, 54, 14 + i],
      ],
      0.5,
      i ? copper : black
    )
}
pipe(
  glasses,
  [
    [-11, 53, 0],
    [-5, 52, 0],
    [0, 51, 0],
    [5, 52, 0],
    [11, 53, 0],
  ],
  3.55,
  acetate
)
pipe(
  glasses,
  [
    [-8, 44, 0],
    [-4, 47, 0],
    [0, 47.5, 0],
    [4, 47, 0],
    [8, 44, 0],
  ],
  2.25,
  acetate
)
// The asymmetrical electronics are on the wearer's right temple.
box(glasses, v(69, 61, 28), 10, 18, 49, dark, 1.6)
box(glasses, v(74.3, 61, 28), 1.65, 18, 49, green, 0.45)
for (let k = 0; k < 12; k++)
  rod(glasses, v(75, 67, 7 + k * 3.7), v(76, 67, 7 + k * 3.7), 0.84, steel)
for (const z of [13, 28, 43]) box(glasses, v(75.3, 60, z), 2, 7, 9, black, 0.3)
for (const z of [8, 39]) box(glasses, v(69, 61, z), 14.6, 19.8, 5, tape, 0.9)
box(glasses, v(70, 61, 55), 6, 11, 12, steel, 0.5)
box(glasses, v(70, 61, 61.2), 4, 8, 1, black)
for (let j = 0; j < 3; j++)
  pipe(
    glasses,
    [
      [74, 67 - j, 40],
      [76, 70, 24],
      [73, 70, 6],
      [64, 65, 2 + j],
    ],
    0.42,
    j === 0 ? black : copper
  )
const lead = box(glasses, v(49, 61, -1), 1, 6, 1.5, copper)
const clamp = group(glasses)
box(clamp, v(32, 60, 0), 6, 14, 5, tape, 1)
box(clamp, v(29, 61, -2), 2, 11, 5, tape, 0.55)
box(glasses, v(-67, 58, 7), 6, 9, 13, green, 0.8)
box(glasses, v(-67, 56, 10), 9, 8, 6, tape, 0.8)

// World coordinates are in millimeters from the wearer's perspective.
// Fixture coordinates in the setup form reverse X and Z.
export const roll = { left: 0, right: 0, scene: 0 }
export function setMount(role, position, degrees) {
  const point = cameraCenters[role],
    housing = cameras[role]
  roll[role] = T.MathUtils.degToRad(degrees)
  if (role === "scene") {
    const x = { left: -33, center: 0, right: 33 }[position]
    point.x = x
    lead.position.x = (x + 65) / 2
    lead.scale.x = 65 - x
    clamp.position.x = x - 33
  } else {
    const side = role === "left" ? -1 : 1
    carriers[role].visible = position === "outer"
    point.set(side * 53, 40, 7)
    if (position === "nose") point.x = side * 7
    if (position === "bottom") point.set(side * 30, 17, 7)
    const direction = point.clone().sub(targets[role]).normalize()
    const yaw = Math.atan2(direction.x, direction.z)
    cards[role].rotation.set(-Math.asin(direction.y), yaw, 0, "YXZ")
    holders[role].rotation.y = yaw
  }
  housing.position.copy(point)
  housing.lookAt(role === "scene" ? v(point.x, 62, -120) : targets[role])
  housing.rotateZ(-roll[role])
}
