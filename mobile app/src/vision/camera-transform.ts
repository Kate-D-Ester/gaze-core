export type CameraTransform = {
  rotation: number
  mirrorX: boolean
  mirrorY: boolean
}

/** Maps a normalized camera point through clockwise rotation and displayed-axis mirrors. */
export function transformCameraPoint(
  point: readonly [number, number],
  transform: CameraTransform,
): [number, number] {
  const angle = (transform.rotation * Math.PI) / 180
  const cosine = Math.abs(Math.cos(angle)) < 1e-10 ? 0 : Math.cos(angle)
  const sine = Math.abs(Math.sin(angle)) < 1e-10 ? 0 : Math.sin(angle)
  const mirrorX = transform.mirrorX ? -1 : 1
  const mirrorY = transform.mirrorY ? -1 : 1
  const a = mirrorX * cosine
  const b = mirrorY * sine
  const c = -mirrorX * sine
  const d = mirrorY * cosine
  const x = point[0] - 0.5
  const y = point[1] - 0.5
  return [a * x + c * y + 0.5, b * x + d * y + 0.5]
}
