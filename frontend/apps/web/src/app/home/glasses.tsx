import { useId } from "react"

const rim =
  "M88 117 Q211 87 325 117 Q369 126 353 178 Q324 291 224 296 Q154 301 129 242Z"

export function Glasses() {
  const id = useId()
  const finish = (name: string) => `url(#${id}-${name})`
  return (
    <svg className="gc-glasses" viewBox="0 0 760 334" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-frame`} x2=".13" y2="1">
          <stop stopColor="#88888a" />
          <stop offset=".08" stopColor="#383b42" />
          <stop offset=".4" stopColor="#15161d" />
          <stop offset=".85" stopColor="#44434a" />
          <stop offset="1" stopColor="#1e1e24" />
        </linearGradient>
        <linearGradient id={`${id}-tape`} x2=".87" y2=".3">
          <stop stopColor="#aa9072" />
          <stop offset=".24" stopColor="#ebe1ca" />
          <stop offset=".69" stopColor="#fff5dc" />
          <stop offset="1" stopColor="#b9a88d" />
        </linearGradient>
        <linearGradient id={`${id}-glass`} x2=".65" y2="1">
          <stop stopColor="#a8846c" stopOpacity=".33" />
          <stop offset=".42" stopColor="#f3dec2" stopOpacity=".08" />
          <stop offset=".43" stopColor="#ffe6c9" stopOpacity=".2" />
          <stop offset=".58" stopColor="#fff5e0" stopOpacity=".12" />
          <stop offset=".59" stopColor="#2b2024" stopOpacity=".43" />
        </linearGradient>
        <radialGradient id={`${id}-lens`} cx=".42" cy=".38">
          <stop stopColor="#687993" />
          <stop offset=".28" stopColor="#39344c" />
          <stop offset=".56" stopColor="#080a12" />
          <stop offset=".78" stopColor="#45434a" />
          <stop offset="1" stopColor="#0c0b0f" />
        </radialGradient>
      </defs>
      <path
        d="M43 116Q-2 39 14 138Q36 177 78 131"
        fill="none"
        stroke="#686061"
        strokeWidth="7"
      />
      <path
        d="M313 113Q380 150 447 113L433 190Q380 153 327 190Z"
        fill={finish("frame")}
      />
      {[false, true].map((mirror) => (
        <g
          key={String(mirror)}
          transform={mirror ? "translate(760 0) scale(-1 1)" : undefined}
        >
          <path
            d="M46 110L216 64Q278 51 311 76L294 78Q249 69 213 88L72 160Z"
            fill={finish("frame")}
            stroke="#86776b"
            strokeWidth="2"
          />
          <path
            d={rim}
            fill={finish("glass")}
            stroke="#111017"
            strokeWidth="23"
            transform="translate(0 5)"
          />
          <path d={rim} fill="none" stroke={finish("frame")} strokeWidth="22" />
          <path
            d="M87 108Q216 77 327 108Q376 127 380 124"
            fill="none"
            stroke="#d5c1a5"
            strokeOpacity=".77"
            strokeWidth="2"
          />
          <path
            d="M254 295Q168 314 132 245L65 107Q67 61 42 86T60 135"
            fill="none"
            stroke="#2f2323"
            strokeWidth="8"
          />
          <path
            d="M254 295Q168 314 132 245L65 107Q67 61 42 86T60 135"
            fill="none"
            stroke="#df765a"
            strokeWidth="3"
          />
          <rect
            x="50"
            y="91"
            width="65"
            height="42"
            rx="6"
            fill="#26252a"
            stroke="#a0927e"
          />
          <circle cx="65" cy="107" r="8" fill="#b59b78" />
          <path d="M61 103l8 8" stroke="#413537" strokeWidth="3" />
          <g transform="translate(87 113) rotate(-26)">
            <rect
              x="-23"
              y="-7"
              width="46"
              height="201"
              rx="5"
              fill="#25252c"
              stroke="#dac3a2"
              strokeWidth="3"
            />
            <rect
              x="-26"
              y="-8"
              width="52"
              height="107"
              rx="5"
              fill={finish("tape")}
            />
            <path
              d="M-26 10L26 31M-26 75L25 89M-26 84L25 98"
              stroke="#bfae93"
              strokeWidth="2"
              opacity=".8"
            />
            <rect
              x="-18"
              y="102"
              width="36"
              height="39"
              rx="4"
              fill="#171820"
              stroke="#8e765b"
            />
            <circle cy="121" r="14" fill={finish("lens")} />
            <circle cx="-5" cy="116" r="3" fill="#d5c9bb" />
            <rect
              x="-27"
              y="141"
              width="54"
              height="48"
              rx="5"
              fill={finish("tape")}
            />
            <path
              d="M-27 148L27 164M-27 161L27 178"
              stroke="#b9a98c"
              strokeWidth="3"
            />
          </g>
          <g transform="rotate(-9 242 293)">
            <rect
              x="198"
              y="277"
              width="46"
              height="34"
              rx="5"
              fill={finish("tape")}
            />
            <rect
              x="250"
              y="275"
              width="26"
              height="34"
              rx="4"
              fill={finish("tape")}
            />
            <rect
              x="279"
              y="276"
              width="13"
              height="11"
              rx="2"
              fill="#c6af90"
            />
            <circle cx="285" cy="281" r="4" fill="#efe1dd" />
          </g>
        </g>
      ))}
      <g transform="rotate(2 211 70)">
        <rect
          x="83"
          y="37"
          width="269"
          height="62"
          rx="6"
          fill="#19506c"
          stroke="#9797a2"
          strokeWidth="3"
        />
        <path
          d="M93 42H343M93 91H343"
          stroke="#ecc486"
          strokeWidth="5"
          strokeDasharray="4 6"
        />
        <rect
          x="110"
          y="46"
          width="81"
          height="41"
          rx="3"
          fill="#87705d"
          stroke="#e3c5a0"
        />
        <rect x="266" y="54" width="29" height="28" fill="#17161b" />
        <path
          d="M261 60h39m-39 6h39m-39 6h39"
          stroke="#cca788"
          strokeDasharray="5 29"
          strokeWidth="3"
        />
        <path
          d="M94 47C153 21 239 71 323 44L343 83"
          fill="none"
          stroke="#b94e39"
          strokeWidth="5"
        />
        <path
          d="M87 53Q190 30 321 51"
          fill="none"
          stroke="#edd6ba"
          strokeWidth="3"
        />
        <path d="M111 69L201 72V90L105 90Z" fill="#ca772d" stroke="#edac48" />
        <rect
          x="223"
          y="30"
          width="35"
          height="91"
          rx="6"
          fill={finish("tape")}
        />
        <rect
          x="339"
          y="42"
          width="33"
          height="51"
          rx="6"
          fill={finish("tape")}
        />
        <circle
          cx="198"
          cy="79"
          r="28"
          fill="#212126"
          stroke="#988271"
          strokeWidth="3"
        />
        <circle
          cx="198"
          cy="79"
          r="21"
          fill={finish("lens")}
          stroke="#080911"
          strokeWidth="4"
        />
        <circle cx="191" cy="72" r="4" fill="#e5e1d8" />
      </g>
    </svg>
  )
}
