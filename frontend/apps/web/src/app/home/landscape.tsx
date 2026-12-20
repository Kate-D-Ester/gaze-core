import { useId } from "react"

export function Landscape() {
  const id = useId()
  return (
    <svg
      viewBox="0 0 800 480"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      className="gc-landscape"
    >
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="#392940" />
          <stop offset=".32" stopColor="#cd6950" />
          <stop offset=".57" stopColor="#ffca85" />
          <stop offset="1" stopColor="#402235" />
        </linearGradient>
        <radialGradient id={`${id}-sun`}>
          <stop stopColor="#ffdf9a" />
          <stop offset="1" stopColor="#ffa56e" stopOpacity="0" />
        </radialGradient>
        <path
          id={`${id}-pine`}
          d="M0 0l-6 18 3-1-8 17 6-2-10 21 13-4v9h4v-9l13 4-10-21 6 2-8-17 3 1Z"
        />
      </defs>
      <path fill={`url(#${id})`} d="M0 0h800v480H0z" />
      <circle cx="510" cy="174" r="215" fill={`url(#${id}-sun)`} />
      <circle cx="510" cy="174" r="58" fill="#ffedbb" />
      <path
        fill="#bb645b"
        d="M0 150l88-29 87 52 47-8 128 76 75-23 33 8 68-20 51 8 92-37 58 16 73-32v132H0Z"
      />
      <path
        fill="#87424d"
        d="M0 103l99 51 78 16 109 67 98 32 71-11 83 4 118-44 41 7 103-61v121H0Z"
      />
      <path
        fill="#523042"
        d="M0 118l86 52 37 9 47 43 92 9 111 59L0 319Zm800 48-67 16-38 37-52 8-27 28-106 30 290 20Z"
      />
      <path
        fill="#321f32"
        d="M0 199l66-4 120 69 63 8 57 35-204 21 95 15 47 30L0 407Zm800 25-100 33-48 41 97 28-73 19-57 40 181 30Z"
      />
      <g stroke="#ffce8d" strokeLinecap="round" opacity=".77">
        {Array.from({ length: 32 }, (_, index) => {
          const left = 464 + Math.sin(index * 8) * 24
          const row = 294 + index * 4
          return (
            <path
              key={index}
              d={`M${left} ${row}h${92 + Math.sin(index * 3) * 39}`}
              strokeWidth={(index % 3) + 1}
            />
          )
        })}
      </g>
      <g stroke="#482235" strokeWidth="3.3" fill="none" strokeLinecap="round">
        <path d="M238 144q15-4 24 8 5-12 20-15m-69 37q10-3 17 5 6-9 15-9m39-51q9-2 16 4 5-8 14-10" />
      </g>
      <g fill="#1b1622">
        <path d="M0 329q132-9 255 76t344 7l201-88v156H0Z" />
        {[
          [39, 143, 4],
          [106, 223, 2.9],
          [147, 290, 1.7],
          [190, 285, 2.1],
          [231, 330, 1.6],
          [670, 256, 2.6],
          [720, 267, 2],
          [772, 157, 4],
        ].map(([left, top, scale]) => (
          <use
            key={left}
            href={`#${id}-pine`}
            transform={`translate(${left} ${top}) scale(${scale})`}
          />
        ))}
        <path d="M311 435q-9-24 8-46l-4-13v-20l12 11h15l12-11v20l-5 13q15 20 11 46Z" />
        <path
          d="M322 427q-40 7-51-3t-28-1"
          stroke="#1b1622"
          strokeWidth="10"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    </svg>
  )
}
