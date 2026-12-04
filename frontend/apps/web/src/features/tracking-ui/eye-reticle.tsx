import type { EyeReticleProps } from "./eye-reticle.types"

/** Decorative marks around a detected eye. Coordinates remain in the source frame. */
export function eyeReticleGeometry(x: number, y: number, radius: number) {
  const r = Math.max(0, radius)
  const wing = Math.max(2, r * 0.085)
  const tip = r + Math.max(2, r * 0.09)
  const base = tip + wing * 1.8
  return {
    outerRadius: r + Math.max(8, r * 0.4),
    arrows: [
      `M ${x - wing} ${y - base} L ${x} ${y - tip} L ${x + wing} ${y - base} Z`,
      `M ${x + base} ${y - wing} L ${x + tip} ${y} L ${x + base} ${y + wing} Z`,
      `M ${x - wing} ${y + base} L ${x} ${y + tip} L ${x + wing} ${y + base} Z`,
      `M ${x - base} ${y - wing} L ${x - tip} ${y} L ${x - base} ${y + wing} Z`,
    ],
    wing,
    tip,
    base,
  }
}

const RETICLE_COLOR = "#6deeff"

export function drawEyeReticle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number
) {
  const { outerRadius, wing, tip, base } = eyeReticleGeometry(x, y, radius)
  const previousStrokeStyle = ctx.strokeStyle
  const previousLineWidth = ctx.lineWidth
  const previousShadowColor = ctx.shadowColor
  const previousShadowBlur = ctx.shadowBlur
  ctx.strokeStyle = RETICLE_COLOR
  ctx.lineWidth = 1.8
  ctx.shadowColor = "rgba(0, 215, 255, 0.9)"
  ctx.shadowBlur = Math.max(5, radius * 0.06)
  ctx.beginPath()
  ctx.arc(x, y, outerRadius, 0, Math.PI * 2)
  ctx.moveTo(x - wing, y - base)
  ctx.lineTo(x, y - tip)
  ctx.lineTo(x + wing, y - base)
  ctx.lineTo(x - wing, y - base)
  ctx.moveTo(x + base, y - wing)
  ctx.lineTo(x + tip, y)
  ctx.lineTo(x + base, y + wing)
  ctx.lineTo(x + base, y - wing)
  ctx.moveTo(x - wing, y + base)
  ctx.lineTo(x, y + tip)
  ctx.lineTo(x + wing, y + base)
  ctx.lineTo(x - wing, y + base)
  ctx.moveTo(x - base, y - wing)
  ctx.lineTo(x - tip, y)
  ctx.lineTo(x - base, y + wing)
  ctx.lineTo(x - base, y - wing)
  ctx.stroke()
  ctx.strokeStyle = previousStrokeStyle
  ctx.lineWidth = previousLineWidth
  ctx.shadowColor = previousShadowColor
  ctx.shadowBlur = previousShadowBlur
}

export function EyeReticle({ x, y, radius }: EyeReticleProps) {
  const { outerRadius, arrows } = eyeReticleGeometry(x, y, radius)
  return (
    <g
      fill="none"
      stroke={RETICLE_COLOR}
      strokeWidth="1.8"
      style={{ filter: "drop-shadow(0 0 3px rgba(0, 220, 255, .95))" }}
      strokeLinejoin="round"
      strokeLinecap="round"
      pointerEvents="none"
      data-eye-reticle="true"
    >
      <circle cx={x} cy={y} r={outerRadius} />
      {arrows.map((path) => (
        <path key={path} d={path} />
      ))}
    </g>
  )
}
