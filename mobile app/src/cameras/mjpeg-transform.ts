export type MjpegTransform = { rotation: number; flipX: boolean; flipY: boolean }
export type MjpegTransformAction = "clockwise" | "counterclockwise" | "horizontal" | "vertical"

export const defaultMjpegTransform: MjpegTransform = { rotation: 0, flipX: false, flipY: false }

export function nextMjpegTransform(current: MjpegTransform, action: MjpegTransformAction): MjpegTransform {
  if (action === "clockwise") return { ...current, rotation: (current.rotation + 90) % 360 }
  if (action === "counterclockwise") return { ...current, rotation: (current.rotation + 270) % 360 }
  if (action === "horizontal") return { ...current, flipX: !current.flipX }
  return { ...current, flipY: !current.flipY }
}
