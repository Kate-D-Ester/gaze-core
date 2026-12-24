import type { PerspectiveCamera } from "three"
export function project(
  camera: PerspectiveCamera,
  aspect: number,
  x: number,
  y: number,
  z: number
) {
  const halfY = Math.max(2.05, 2.15 / aspect)
  const halfX = halfY * aspect
  const scale = camera.near / z
  camera.position.set(x, y, z)
  camera.projectionMatrix.makePerspective(
    (-halfX - x) * scale,
    (halfX - x) * scale,
    (halfY - y) * scale,
    (-halfY - y) * scale,
    camera.near,
    camera.far
  )
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  camera.updateMatrixWorld()
}
