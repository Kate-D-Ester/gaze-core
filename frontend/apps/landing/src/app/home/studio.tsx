"use client"

import { useId, useState } from "react"
import { Pause, Play } from "lucide-react"
import { Glasses } from "./glasses"
import { Landscape } from "./landscape"
import { setups } from "./setups"
import type { Setup } from "./setups.types"
import type { IllustrationProps } from "./studio.types"

function Infrared() {
  const id = useId()
  return (
    <svg viewBox="0 0 600 400" className="gc-infrared" aria-hidden="true">
      <defs>
        <radialGradient id={id}>
          <stop stopColor="#adb5c4" />
          <stop offset=".26" stopColor="#38334b" />
          <stop offset=".66" stopColor="#100f13" />
          <stop offset="1" stopColor="#78665c" />
        </radialGradient>
      </defs>
      {[150, 450].map((center) => (
        <g key={center} transform={`translate(${center} 114)`}>
          <path d="M-118 0Q-20 -102 118 0Q10 88 -118 0" fill="#dbd5ce" />
          <circle r="48" fill="#786e69" stroke="#483f3d" strokeWidth="5" />
          <circle r="26" fill="#0f0c0d" />
          <circle cx="-12" cy="-12" r="6" fill="white" />
          <path
            d="M-118 0Q-20 -102 118 0"
            fill="none"
            stroke="#171311"
            strokeWidth="9"
          />
          <circle r="29" stroke="#ffc18b" strokeWidth="2" fill="none" />
          <path
            d="M-64 -36v-25h26m76 0h26v25M-64 36v25h26m76 0h26V36M-8 0H8M0 -8V8"
            stroke="#ffd4a5"
            strokeWidth="3"
            fill="none"
          />
        </g>
      ))}
      <path
        d="M48 213H552"
        stroke="#ffc89d"
        opacity=".55"
        strokeDasharray="5 7"
      />
      <rect
        x="66"
        y="248"
        width="468"
        height="88"
        rx="16"
        fill="#211d22"
        stroke="#c19370"
        strokeWidth="3"
      />
      <circle
        cx="300"
        cy="292"
        r="52"
        fill="#191618"
        stroke="#94796a"
        strokeWidth="5"
      />
      <circle cx="300" cy="292" r="39" fill={`url(#${id})`} />
      <circle cx="290" cy="280" r="6" fill="white" />
      {[130, 470].map((center) => (
        <g key={center} transform={`translate(${center} 292)`}>
          <circle r="35" fill="#353034" stroke="#b29a85" strokeWidth="2" />
          <circle
            r="25"
            fill={`url(#${id})`}
            stroke="#d0ad86"
            strokeWidth="4"
          />
          <circle r="12" fill="#ab889b" />
          <circle cx="-7" cy="-8" r="5" fill="#ffead7" />
        </g>
      ))}
      <g fill="#fff1db" fontSize="21" textAnchor="middle">
        <text x="130" y="376">
          3 W IR
        </text>
        <text x="300" y="376">
          Camera
        </text>
        <text x="470" y="376">
          3 W IR
        </text>
      </g>
    </svg>
  )
}

export function Illustration({ setup }: IllustrationProps) {
  const wearable = setup.slug === "glasses" || setup.slug === "display"
  const [paused, setPaused] = useState(false)
  return (
    <div className="gc-stage" data-mode={setup.slug} data-paused={paused}>
      {setup.slug === "infrared" ? (
        <Infrared />
      ) : (
        <div className="gc-monitor">
          <div className="gc-view" aria-hidden="true">
            <Landscape />
            {setup.slug === "display" && (
              <>
                {[0, 1, 2, 3].map((corner) => (
                  <i key={corner} className="gc-marker" />
                ))}
              </>
            )}
            <span className="gc-look" />
            {wearable && <span className="gc-xy" />}
          </div>
        </div>
      )}
      {wearable && <Glasses />}
      {wearable && (
        <button
          type="button"
          className="gc-motion"
          aria-label={`${paused ? "Play" : "Pause"} ${setup.label} example`}
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </button>
      )}
    </div>
  )
}

export function Studio() {
  const [active, select] = useState<Setup>(setups[2])
  return (
    <figure className="gc-studio">
      <Illustration key={active.slug} setup={active} />
      <div
        className="gc-tabs"
        role="group"
        aria-label="Illustrated tracking modes"
      >
        {setups.map((setup) => (
          <button
            type="button"
            key={setup.slug}
            aria-pressed={setup === active}
            onClick={() => select(setup)}
          >
            {setup.label}
          </button>
        ))}
      </div>
      <figcaption aria-live="polite">{active.caption}</figcaption>
    </figure>
  )
}
