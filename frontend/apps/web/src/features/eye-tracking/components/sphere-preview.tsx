import { useEffect, useRef } from "react"
import {
  EyeSphereMetricsStyles,
  EyeSphereStyles,
} from "../../tracking-ui/camera-styles"
import { reflectRayX, transformRay } from "../geometry"
import type { SpherePreviewProps } from "./sphere-preview.types"
export function SpherePreview({
  frame,
  eye,
  pose,
  eyeReflected,
  sceneReflected,
}: SpherePreviewProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const width = eye ? 168 : 280
  const height = eye ? 144 : 220
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext("2d")
    if (!canvas || !context) {
      return
    }
    const colors = getComputedStyle(canvas)
    const x = width / 2
    const y = height / 2 - 5
    const radius = eye ? 61 : 74
    const rings = eye ? [radius / 3, (radius * 2) / 3] : [24, 50]
    const gazeScale = eye ? radius * 1.55 : 115
    context.clearRect(0, 0, width, height)
    context.strokeStyle = colors.getPropertyValue(eye ? "--dim" : "--line")
    context.globalAlpha = eye ? 0.72 : 1
    context.lineWidth = 1
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.stroke()
    for (const ring of rings) {
      context.beginPath()
      context.ellipse(x, y, ring, radius, 0, 0, Math.PI * 2)
      context.stroke()
      context.beginPath()
      context.ellipse(x, y, radius, ring, 0, 0, Math.PI * 2)
      context.stroke()
    }
    context.globalAlpha = 1
    const ray = frame?.gaze
    const sceneRay =
      ray && pose && transformRay(reflectRayX(ray, eyeReflected), pose)
    const gaze = pose
      ? sceneRay && reflectRayX(sceneRay, sceneReflected).direction
      : ray?.direction
    if (!gaze) {
      return
    }
    context.strokeStyle = colors.color
    context.lineWidth = 3
    context.beginPath()
    context.moveTo(x, y)
    context.lineTo(x + gaze[0] * gazeScale, y + gaze[1] * gazeScale)
    context.stroke()
    context.fillStyle = colors.color
    context.beginPath()
    context.arc(x + gaze[0] * radius, y + gaze[1] * radius, 6, 0, Math.PI * 2)
    context.fill()
  }, [eye, eyeReflected, frame, height, pose, sceneReflected, width])
  const model = frame?.model
  const canvas = (
    <canvas
      className={
        eye ? "block h-auto w-full text-[var(--eye-sphere)]" : undefined
      }
      width={width}
      height={height}
      ref={ref}
      aria-label={
        eye
          ? `${eye} gaze in ${pose ? "scene-camera" : "eye-camera"} axes`
          : "Projected spherical eye model and gaze direction"
      }
    />
  )
  if (eye) {
    return (
      <div className="min-w-0 text-center text-xs">
        {canvas}
        <span>{eye}</span>
        <span className="block text-[10px] text-[var(--dim)]">
          {model?.ready ? "Fitted" : "Collecting"}
        </span>
      </div>
    )
  }
  return (
    <div className={`eye-sphere ${EyeSphereStyles}`}>
      <div className="eye-section-label">
        EYE MODEL <span>{model?.ready ? "Fitted" : "Collecting"}</span>
      </div>
      {canvas}
      <div className={`eye-sphere-metrics ${EyeSphereMetricsStyles}`}>
        <span>
          {model?.samples ?? 0}
          <small>observations</small>
        </span>
        <span>
          {Math.round((model?.coverage ?? 0) * 100)}%<small>coverage</small>
        </span>
        <span>
          {model ? model.residual.toFixed(1) : "—"}
          <small>fit error · px</small>
        </span>
      </div>
    </div>
  )
}
