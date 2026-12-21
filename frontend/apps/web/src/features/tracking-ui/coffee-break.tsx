import { useId } from "react"

export function CoffeeBreak() {
  const prefix = useId()
  return (
    <svg
      className="coffee-break"
      viewBox="0 0 680 224"
      aria-hidden="true"
      fill="none"
    >
      <defs>
        <radialGradient id={`${prefix}-sky`} cx="54%" cy="58%" r="56%">
          <stop stopColor="#ffdc9b" />
          <stop offset=".3" stopColor="#ed9563" />
          <stop offset=".63" stopColor="var(--horizon)" />
          <stop offset="1" stopColor="var(--background)" />
        </radialGradient>
        <linearGradient id={`${prefix}-water`} x2="0" y2="1">
          <stop stopColor="#f4ab74" />
          <stop offset="1" stopColor="var(--horizon)" />
        </linearGradient>
        <radialGradient id={`${prefix}-vignette`}>
          <stop offset=".42" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={`${prefix}-fade`}>
          <ellipse
            cx="340"
            cy="112"
            rx="340"
            ry="112"
            fill={`url(#${prefix}-vignette)`}
          />
        </mask>
        <filter id={`${prefix}-paper`}>
          <feTurbulence
            baseFrequency=".69"
            numOctaves="3"
            stitchTiles="stitch"
          />
        </filter>
        <path
          id={`${prefix}-fir`}
          d="M0 0l-4 12 2-1-5 9 3-1-6 12 8-2v6h4v-6l8 2-6-12 3 1-5-9 2 1Z"
        />
      </defs>
      <g mask={`url(#${prefix}-fade)`}>
        <path fill={`url(#${prefix}-sky)`} d="M0 0h680v224H0z" />
        <circle cx="370" cy="90" r="35" fill="#fff2c6" />
        <path
          fill="#ad5b45"
          opacity=".48"
          d="M55 116l122-44 32 9 27-5 63 31 28-6 37 16 76-29 16 3 39-22 110 50v29H55Z"
        />
        <path
          fill="#894739"
          d="M0 87l116-23 39 22 45 4 22 12 42 3 26 13 68 15 51-18 24-2 55-22 33-1 159-62v117H0Z"
        />
        <path fill={`url(#${prefix}-water)`} d="M0 131h680v97H0Z" />
        <g stroke="#ffe8b2" strokeLinecap="round" opacity=".85">
          <path d="M342 132h51m-40 3h30m-25 3h16m4 0h12m-37 3h20m-6 3h19m-35 3h23m-12 4h26m-45 3h25m7 0h6m-21 5h29m-45 6h24m7 0h22m-42 5h24m-41 8h64" />
          <path
            opacity=".56"
            d="M227 140h40m-16 5h39m-90 6h28m30 3h17m140-17h27m-17 5h32m-60 7h33m19 6h25m-62 7h23"
          />
        </g>
        <g fill="#492c2b">
          <path d="M0 76q126 10 164 26t122 29l-80 6-72 15H0ZM680 64Q565 87 518 110t-92 21l40 3 44 10h170Z" />
          {[
            118, 152, 167, 190, 204, 220, 232, 462, 478, 499, 515, 539, 559,
          ].map((left, index) => (
            <use
              key={left}
              href={`#${prefix}-fir`}
              transform={`translate(${left} 131) scale(${0.28 + (index % 4) * 0.18}) translate(0 -35)`}
            />
          ))}
        </g>
        <path
          stroke="#552f28"
          strokeWidth="1.7"
          strokeLinecap="round"
          d="M276 66q6-2 10 4 2-7 8-8m5-11q4-1 7 3 2-4 6-5m-8 27q4-1 6 2 1-4 5-5"
        />
        <g fill="#261c1c">
          <path d="M0 119q160 23 220 56l71 8 88 40H0ZM680 100l-116 26-56 28-57 22-48 48h277Z" />
          <path d="M172 175h221v6H172zm191 5h5v28h-5zm-98 0h6v29h-6Z" />
          <path d="M308 175q-6-11 2-25l5-10q-8-6-5-14l1-11 8 7q6-2 11 0l8-7-1 12q3 7-5 13 0 5 6 15 6 15 0 20Z" />
          <path
            stroke="#261c1c"
            strokeWidth="6"
            strokeLinecap="round"
            d="M313 171c-11 5-20-2-28 4s-1 18-12 18"
          />
          <path d="M350 164h15l-2 11h-11Z" />
          <path stroke="#261c1c" strokeWidth="2" d="M364 166q10-1 0 6" />
        </g>
        <path
          stroke="#ffefc7"
          strokeWidth="1.6"
          strokeLinecap="round"
          d="M356 160c-5-5 5-7 0-13m5 13q-2-3 1-6"
        />
        <path
          filter={`url(#${prefix}-paper)`}
          opacity=".17"
          d="M0 0h680v224H0z"
        />
      </g>
    </svg>
  )
}
