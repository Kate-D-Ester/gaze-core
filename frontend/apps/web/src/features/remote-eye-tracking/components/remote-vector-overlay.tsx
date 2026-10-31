import type {
  RemoteVectorOverlayProps,
  VectorArrowProps,
  RemoteSphereOverlayProps,
} from "./remote-vector-overlay.types"

export function RemoteSphereOverlay({ spheres }: RemoteSphereOverlayProps) {
  const [right, left] = spheres
  return (
    <g fill="none" stroke="#8bd3ed" strokeWidth="2">
      <line
        data-eye-baseline="calibrated"
        x1={right.center[0]}
        y1={right.center[1]}
        x2={left.center[0]}
        y2={left.center[1]}
        strokeDasharray="5 4"
        opacity="0.65"
      />
      {spheres.map((sphere, i) => (
        <g key={i} data-eye-sphere={i === 0 ? "right" : "left"}>
          <title>{`Calibrated ${i === 0 ? "right" : "left"} eyeball sphere`}</title>
          <path
            d={`M ${sphere.outline.map((p) => p.join(" ")).join(" L ")} Z`}
            strokeDasharray="5 4"
          />
          <circle cx={sphere.center[0]} cy={sphere.center[1]} r="3" />
        </g>
      ))}
    </g>
  )
}

/** Eyes are enlarged only for display; numeric values remain the measured values. */
export const EYE_VECTOR_DISPLAY_SCALE = 4

function VectorArrow({ origin, delta, color, label }: VectorArrowProps) {
  const length = Math.hypot(...delta)
  const endX = origin[0] + delta[0]
  const endY = origin[1] + delta[1]
  const angle = Math.atan2(delta[1], delta[0])
  const head = Math.min(8, length / 2)
  const firstX = endX - head * Math.cos(angle - Math.PI / 6)
  const firstY = endY - head * Math.sin(angle - Math.PI / 6)
  const secondX = endX - head * Math.cos(angle + Math.PI / 6)
  const secondY = endY - head * Math.sin(angle + Math.PI / 6)
  return (
    <g data-vector={label} stroke={color} strokeWidth="2" fill={color}>
      <title>{label}</title>
      <circle cx={origin[0]} cy={origin[1]} r="2.5" stroke="none" />
      <line x1={origin[0]} y1={origin[1]} x2={endX} y2={endY} />
      {length > 2 && (
        <path
          d={`M ${firstX} ${firstY} L ${endX} ${endY} L ${secondX} ${secondY}`}
          fill="none"
        />
      )}
    </g>
  )
}

export function RemoteVectorOverlay({
  vectors,
  faceWidth,
}: RemoteVectorOverlayProps) {
  const face = vectors.face
  const faceScale = Math.max(20, faceWidth * 0.3)
  return (
    <g>
      {face && (
        <VectorArrow
          origin={face.origin}
          delta={[face.direction[0] * faceScale, face.direction[1] * faceScale]}
          color="#8bd3ed"
          label="Face direction (3D projected into camera image)"
        />
      )}
      {[vectors.rightEye, vectors.leftEye].map((eye) => {
        if (!eye) {
          return null
        }
        return (
          <VectorArrow
            key={eye.side}
            origin={eye.origin}
            delta={[
              (eye.center[0] - eye.origin[0]) * EYE_VECTOR_DISPLAY_SCALE,
              (eye.center[1] - eye.origin[1]) * EYE_VECTOR_DISPLAY_SCALE,
            ]}
            color={eye.side === "right" ? "#ffc078" : "#ff8d9a"}
            label={`${eye.side} eye movement (2D, display ×${EYE_VECTOR_DISPLAY_SCALE})`}
          />
        )
      })}
    </g>
  )
}
