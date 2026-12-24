import * as T from "three"
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"

const pi = Math.PI
export function buildAssembly(scene: T.Scene) {
  const metal = (color: number, roughness = 0.33) =>
    new T.MeshStandardMaterial({ color, metalness: 0.85, roughness })
  const light = (color: number) =>
    new T.MeshBasicMaterial({ color, toneMapped: false })
  const steel = metal(0x8996a3)
  const dark = metal(0x242b33)
  const black = metal(0x0d131c, 0.55)
  const brass = metal(0xe29448, 0.26)
  const silver = metal(0xd9dfe4, 0.22)
  const amber = light(0xffad43)
  const white = light(0xfff3ca)
  const blue = light(0x86dbea)
  const group = (parent: T.Object3D, x = 0, y = 0, z = 0) => {
    const g = new T.Group()
    parent.add(g)
    g.position.set(x, y, z)
    return g
  }
  function mesh(
    parent: T.Object3D,
    geometry: T.BufferGeometry,
    material: T.Material,
    x = 0,
    y = 0,
    z = 0
  ) {
    const m = new T.Mesh(geometry, material)
    parent.add(m)
    m.position.set(x, y, z)
    return m
  }
  const box = (
    g: T.Object3D,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 0
  ) =>
    mesh(
      g,
      r ? new RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d),
      m,
      x,
      y,
      z
    )
  const ring = (
    g: T.Object3D,
    m: T.Material,
    r: number,
    t: number,
    z = 0,
    arc = 2 * pi
  ) => mesh(g, new T.TorusGeometry(r, t, 10, 96, arc), m, 0, 0, z)
  const disk = (g: T.Object3D, m: T.Material, r: number, d: number, z = 0) => {
    const a = mesh(g, new T.CylinderGeometry(r, r, d, 64), m, 0, 0, z)
    a.rotation.x = pi / 2
    return a
  }
  function band(
    g: T.Object3D,
    m: T.Material,
    r: number,
    w: number,
    d: number,
    start = 0,
    length = pi * 2
  ) {
    const path = new T.Shape()
    path.absarc(0, 0, r, 0, length, false)
    path.absarc(0, 0, r - w, length, 0, true)
    path.closePath()
    const b = mesh(
      g,
      new T.ExtrudeGeometry(path, {
        depth: d,
        bevelSize: 0.009,
        bevelThickness: 0.009,
        bevelSegments: 2,
        curveSegments: 48,
      }),
      m,
      0,
      0,
      -d / 2
    )
    b.rotation.z = start
  }
  // Bake rigid subassemblies by finish to keep the draw count independent of detail.
  function bake(g: T.Group) {
    g.updateMatrixWorld(true)
    const inverse = g.matrixWorld.clone().invert()
    const batches = new Map<T.Material, T.BufferGeometry[]>()
    g.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) {
        return
      }
      const geo = obj.geometry.index
        ? obj.geometry.toNonIndexed()
        : obj.geometry
      geo.applyMatrix4(inverse.clone().multiply(obj.matrixWorld))
      if (!batches.has(obj.material)) {
        batches.set(obj.material, [])
      }
      batches.get(obj.material)!.push(geo)
    })
    g.clear()
    for (const [mat, geos] of batches) {
      mesh(g, mergeGeometries(geos), mat)
    }
  }
  const lab = group(scene)
  box(lab, black, 0, -2.27, -3, 32, 0.22, 13)
  for (let i = -24; i <= 24; i++) {
    box(lab, dark, i * 0.55, -2.154, -3, 0.009, 0.008, 12)
    box(lab, dark, 0, -2.154, i * 0.55, 26, 0.008, 0.009)
  }
  for (let i = -7; i <= 7; i++) {
    const x = i * 2.3
    box(lab, dark, x, 0, -10, 2.25, 14, 0.5, 0.08)
    box(lab, black, x, 0, -9.66, 1.92, 7, 0.24, 0.09)
    for (let j = 0; j < 13; j++) {
      box(lab, steel, x, 1 + j * 0.14, -9.5, 1.68, 0.04, 0.1)
    }
    box(lab, i % 3 ? steel : blue, x - 1, 0, -9.4, 0.026, 8, 0.04)
    box(lab, black, x, -1, -8.7, 2.22, 1.9, 1.6, 0.08)
    for (let j = 0; j < 4; j++) {
      box(lab, steel, x, -0.36 - j * 0.38, -7.88, 1.75, 0.034, 0.09)
    }
  }
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      box(lab, black, s * 5, 2.85 + j * 0.32, -6, 5, 0.23, 0.4)
      box(
        lab,
        j === 0 ? white : steel,
        s * 5,
        2.84 + j * 0.32,
        -5.79,
        4.9,
        0.055,
        0.03
      )
    }
    for (let j = 0; j < 6; j++) {
      const x = s * (3.5 + j * 0.26)
      const tube = group(lab, x, 0.2, -6.2)
      tube.rotation.x = -pi / 2
      disk(tube, j % 2 ? steel : dark, 0.1, 6)
      for (const z of [-1, 1.5, 2]) {
        disk(tube, brass, 0.12, 0.12, z)
      }
    }
    box(lab, dark, s * 3.5, -1.75, -3, 2.2, 0.8, 1.6, 0.09)
    for (let j = 0; j < 8; j++) {
      box(
        lab,
        j < 3 ? amber : steel,
        s * (2.8 + j * 0.13),
        -1.6,
        -2.19,
        0.075,
        0.035,
        0.03
      )
    }
    const tool = group(lab, s * 2.1, -1.99, 0.32)
    tool.rotation.y = s * 1.22
    disk(tool, dark, 0.16, 1)
    disk(tool, brass, 0.165, 0.09, -0.43)
    disk(tool, silver, 0.055, 0.95, -0.92)
    for (let j = 0; j < 10; j++) {
      disk(tool, steel, 0.164, 0.015, j * 0.075 - 0.31)
    }
    for (let j = 0; j < 3; j++) {
      const spool = group(lab, s * (3 + j * 0.55), -2, -0.8 + j * 0.4)
      spool.rotation.x = -pi / 2
      disk(spool, dark, 0.24, 0.45)
      disk(spool, steel, 0.25, 0.08, 0.23)
      ring(spool, brass, 0.18, 0.018, 0.28)
    }
  }
  const plinth = group(lab, 0, -2.11, -1.55)
  plinth.rotation.x = -pi / 2
  disk(plinth, black, 1.85, 0.16)
  disk(plinth, steel, 1.68, 0.06, 0.11)
  disk(plinth, dark, 1.64, 0.08, 0.16)
  for (const r of [0.5, 0.63, 0.96, 1.4, 1.6]) {
    ring(plinth, r === 1.4 ? amber : steel, r, 0.012, 0.21)
  }
  for (let i = 0; i < 72; i++) {
    box(
      group(plinth),
      silver,
      0,
      1.51,
      0.21,
      0.012,
      0.08,
      0.01
    ).parent!.rotation.z = (i * pi) / 36
  }
  bake(lab)
  for (const item of lab.children) {
    const m = item as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
    if (m.material.isMeshStandardMaterial) {
      m.material = m.material.clone()
      m.material.envMapIntensity = 0.22
    }
  }
  const device = group(scene, 0, 0.29, -1.55)
  const parts = [group(device), group(device), group(device)]
  const [shell, core, lens] = parts
  shell.rotation.y = -0.55
  shell.rotation.x = 0.23
  band(shell, dark, 1.67, 0.21, 0.32)
  for (const z of [-0.18, 0.18]) {
    ring(shell, silver, 1.65, 0.022, z)
    ring(shell, brass, 1.48, 0.034, z)
  }
  for (let j = 0; j < 12; j++) {
    const slice = group(shell)
    slice.rotation.z = (j * pi) / 6
    band(slice, j % 3 ? steel : brass, 1.74, 0.085, 0.38, 0.035, 0.44)
    box(slice, black, 1.61, 0, 0.2, 0.19, 0.125, 0.06, 0.018)
    disk(group(slice, 1.61, 0, 0.24), silver, 0.039, 0.035)
  }
  for (let j = 0; j < 144; j++) {
    const tick = group(shell)
    tick.rotation.z = (j * pi) / 72
    box(
      tick,
      j % 6 ? silver : amber,
      1.55,
      0,
      0.172,
      j % 6 ? 0.05 : 0.12,
      0.012,
      0.01
    )
  }
  const gimbal = group(core)
  gimbal.rotation.set(-0.55, 0.83, 0.24)
  band(gimbal, brass, 1.35, 0.11, 0.21)
  ring(gimbal, white, 1.27, 0.015, 0.12)
  for (let j = 0; j < 8; j++) {
    band(gimbal, dark, 1.39, 0.08, 0.26, (j * pi) / 4, 0.66)
  }
  for (const s of [-1, 1]) {
    const pivot = group(core, 0, s * 1.32)
    pivot.rotation.x = pi / 2
    disk(pivot, dark, 0.19, 0.39)
    disk(pivot, brass, 0.21, 0.07)
    disk(pivot, silver, 0.15, 0.48)
  }
  ring(core, steel, 1.02, 0.062)
  ring(core, amber, 0.95, 0.023)
  for (let i = 0; i < 6; i++) {
    const arm = group(core)
    arm.rotation.z = (i * pi) / 3
    box(arm, dark, 0.81, 0, 0, 0.45, 0.18, 0.18, 0.035)
    box(arm, brass, 0.83, 0, 0.1, 0.3, 0.055, 0.02)
    band(arm, steel, 0.76, 0.15, 0.58, 0.09, 0.82)
    band(arm, black, 0.78, 0.09, 0.48, 0.14, 0.69)
  }
  mesh(core, new T.SphereGeometry(0.56, 48, 32), white)
  for (let i = -3; i <= 3; i++) {
    ring(core, amber, Math.sqrt(0.33 - (i * 0.14) ** 2), 0.024, i * 0.14)
  }
  lens.rotation.y = 0.48
  for (const s of [-1, 1]) {
    const cell = group(lens, 0, 0, 0.89 * s)
    band(cell, dark, 0.72, 0.14, 0.18)
    ring(cell, silver, 0.715, 0.022, 0.1)
    ring(cell, amber, 0.577, 0.019, 0.11)
    for (let j = 0; j < 8; j++) {
      band(cell, brass, 0.756, 0.062, 0.21, (j * pi) / 4, 0.49)
    }
    const glass = mesh(
      cell,
      new T.SphereGeometry(0.57, 48, 24),
      new T.MeshStandardMaterial({
        color: 0x23576b,
        transparent: true,
        opacity: 0.21,
        metalness: 0.55,
        roughness: 0.12,
        depthWrite: false,
      })
    )
    glass.scale.z = 0.32
  }
  parts.forEach((p, i) => {
    bake(p)
    p.children.forEach((m) => {
      m.userData.part = i
      const a = m as T.Mesh<T.BufferGeometry, T.Material>
      a.material = a.material.clone()
    })
  })
  const glow = document.createElement("canvas")
  glow.width = glow.height = 128
  const ctx = glow.getContext("2d")!
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, "#ffb135")
  gradient.addColorStop(0.35, "#ff721455")
  gradient.addColorStop(1, "#ff600000")
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  const map = new T.CanvasTexture(glow)
  const halo = new T.Sprite(
    new T.SpriteMaterial({
      map,
      blending: T.AdditiveBlending,
      depthWrite: false,
    })
  )
  halo.scale.setScalar(2.5)
  halo.position.z = 1.15
  core.add(halo)
  const shadow = mesh(
    scene,
    new T.PlaneGeometry(5, 4),
    new T.MeshBasicMaterial({
      map,
      transparent: true,
      color: 0,
      depthWrite: false,
    }),
    0,
    -1.89,
    -1.55
  )
  shadow.rotation.x = -pi / 2
  function lamp(color: number, power: number, x: number, y: number, z: number) {
    const l = new T.PointLight(color, power)
    l.position.set(x, y, z)
    scene.add(l)
  }
  lamp(0xff9234, 8, 0, 0.16, -1.55)
  lamp(0xffb563, 48, -3, 3, 1)
  lamp(0x8addff, 68, 3, 2, -4)
  return { device, parts, halo, map }
}
