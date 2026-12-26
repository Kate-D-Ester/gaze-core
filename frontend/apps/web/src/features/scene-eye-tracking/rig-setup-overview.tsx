import { useId } from "react"

export function RigFixtureOverview() {
  const arrow = useId()
  const card = (x: number, y: number, turn: number, faceSide: number) => (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <rect x="-33" y="-3.5" width="66" height="7" fill="#b7a595" />
      <path d={`M-33 ${faceSide * 4}h66`} stroke="#e8a050" strokeWidth="4" />
    </g>
  )
  const camera = (x: number, y: number, turn: number) => (
    <g transform={`translate(${x} ${y}) rotate(${turn})`}>
      <rect x="-15" y="-8" width="30" height="17" rx="4" fill="#9d7d65" />
      <rect x="-7" y="-13" width="14" height="8" rx="2" fill="#c9ab91" />
      <path d="M-5 -14h10" stroke="var(--primary)" strokeWidth="3" />
    </g>
  )
  return (
    <figure className="rounded-md border border-[var(--line)] p-3">
      <svg
        viewBox="0 0 460 232"
        className="mx-auto w-full max-w-xl"
        role="img"
        aria-label="Top view of the wire Y. Only the forward ESP leg ends in a T. The eye cards lie along two straight branches. Dimension marks show the Y center, ESP housing edge and T center."
      >
        <defs>
          <marker
            id={arrow}
            markerWidth="5"
            markerHeight="5"
            refX="4.5"
            refY="2.5"
            orient="auto"
          >
            <path d="M0 0l5 2.5L0 5" fill="var(--primary)" />
          </marker>
        </defs>
        <g stroke="#958277" fill="none" strokeWidth="7" strokeLinecap="round">
          <path d="M197 27h66M230 27v108l-107 60m107-60 107 60" />
        </g>
        {card(230, 27, 0, 1)}
        {card(123, 195, -29.3, -1)}
        {card(337, 195, 29.3, -1)}
        <g
          fill="none"
          stroke="var(--primary)"
          strokeWidth="2"
          strokeDasharray="4 3"
          markerEnd={`url(#${arrow})`}
        >
          <path d="M230 75V38" />
          <path d="M107 165l11 20" />
          <path d="M353 165l-11 20" />
        </g>
        {camera(230, 92, 0)}
        {camera(100, 152, 151)}
        {camera(360, 152, 209)}
        <g fill="none" stroke="currentColor" strokeWidth="1" opacity=".65">
          <path d="M264 27h28m-47 57h47m-55 51h55M286 27v108" />
        </g>
        <circle cx="230" cy="135" r="7" fill="#291f19" stroke="#e3d1bd" />
        <text x="230" y="139" textAnchor="middle" fill="white" fontSize="10">
          C
        </text>
        <g fill="currentColor" fontSize="12">
          <text x="230" y="14" textAnchor="middle">
            ESP card on T
          </text>
          <text x="216" y="95" textAnchor="end">
            ESP camera
          </text>
          <text x="298" y="55">
            Edge to T
          </text>
          <text x="298" y="114">
            C to housing edge
          </text>
          <text x="100" y="130" textAnchor="middle">
            Left eye camera
          </text>
          <text x="360" y="130" textAnchor="middle">
            Right eye camera
          </text>
          <text x="94" y="222" textAnchor="middle">
            Left eye card
          </text>
          <text x="365" y="222" textAnchor="middle">
            Right eye card
          </text>
        </g>
      </svg>
      <figcaption className="mt-2 text-xs">
        One example from above. The scene card sits across the forward T. Turn
        or tilt the eye cards to face their own cameras. Orange marks the
        printed side. Keep the wire clear of the lenses and mark the shared
        junction C.
      </figcaption>
    </figure>
  )
}
