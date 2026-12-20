import { ChevronRight } from "lucide-react"
import { REMOTE_MODES } from "./remote-setup"
import {
  RemotePickerStyles,
  RemoteCardsStyles,
  RemoteModeCardStyles,
} from "@/features/tracking-ui/remote-styles"
import { preview } from "../preview"
import type {
  RemoteModePickerProps,
  StudioLandscapeProps,
} from "./remote-mode-picker.types"

export function StudioLandscape({ vignette = false }: StudioLandscapeProps) {
  return (
    <div
      aria-hidden="true"
      className={`relative isolate w-full overflow-hidden bg-[#35282b] ${vignette ? "aspect-[2.6] max-w-[580px] [mask-image:radial-gradient(ellipse_50%_54%,black_65%,transparent)]" : "h-full"}`}
    >
      <svg
        preserveAspectRatio="xMidYMax slice"
        viewBox={vignette ? "0 154 640 246" : "0 0 640 480"}
        className="absolute inset-0 size-full"
      >
        <defs>
          <linearGradient id="studio-dusk" x2="0" y2="1">
            <stop stopColor="#423747" />
            <stop offset=".44" stopColor="#ce8267" />
            <stop offset=".72" stopColor="#f8ca93" />
          </linearGradient>
          <radialGradient id="studio-halo">
            <stop stopColor="#ffdda1" stopOpacity=".85" />
            <stop offset="1" stopColor="#ffbd80" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path fill="url(#studio-dusk)" d="M0 0H640V480H0Z" />
        <circle cx="410" cy="247" r="224" fill="url(#studio-halo)" />
        <circle cx="410" cy="247" r="52" fill="#fff0ce" />
        <path
          fill="#bc735b"
          d="M0 215Q45 195 143 251T306 269Q392 241 470 267T640 220V480H0Z"
        />
        <path
          fill="#915651"
          d="M0 189C125 187 172 343 355 298S571 184 640 204V480H0Z"
        />
        <path
          fill="#613e40"
          d="M0 274Q54 263 182 316T487 305Q565 267 640 268V480H0Z"
        />
        <path fill="#38292a" d="M0 305Q130 391 361 357T640 309V480H0Z" />
        <path
          fill="none"
          stroke="#573b39"
          strokeWidth="2.5"
          strokeLinecap="round"
          d="M213 180q10-1 14 7 4-9 13-11m20-17q6 0 10 5 3-7 10-8m-86 52q6 0 9 5 3-7 9-7"
        />
        <path fill="#271c1a" d="M0 408H640V480H0Z" />
        <path stroke="#956343" strokeWidth="3" d="M0 407H640" />
      </svg>
      <div
        className={`absolute [&>svg]:w-full ${vignette ? "bottom-[12%] left-[30%] w-[34%]" : "bottom-[9%] left-[9%] w-[46%]"}`}
      >
        <RestingCat />
      </div>
    </div>
  )
}

function RestingCat() {
  return (
    <svg
      viewBox="0 0 282 128"
      fill="none"
      stroke="#30261f"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="w-60 max-sm:w-40"
    >
      <path stroke="#796655" d="M6 112h267m-239 7h62m115 0h37" />
      <path fill="#b37b60" d="M36 91h158q-7 10 0 20H36c-15 0-15-20 0-20Z" />
      <path fill="#f1d9b6" d="M44 96h146v10H44q-8-5 0-10Z" />
      <path fill="#bd6f51" d="M156 100v17l7-5 7 5v-17" />
      <path
        fill="#e5a56d"
        d="M72 82C79 55 103 29 138 32c32 2 50 27 45 49q-2 10-16 10H79Z"
      />
      <path
        fill="#bd7047"
        stroke="none"
        d="M127 33q-5 24 9 0m5 1q-1 25 10 2m5 2q-1 21 8 5"
      />
      <path
        fill="#e5a56d"
        d="M151 62c27-5 30 18 5 18h-35c-12 0-15 11-2 11h46q23-1 18-23"
      />
      <path stroke="#ae6442" strokeWidth="5" d="m137 83 2 4m9-4 2 4m9-4 2 4" />
      <path fill="#f9dfb9" d="M33 77Q21 91 41 91h73q13-1 3-12L83 64Z" />
      <path
        fill="#e5a56d"
        d="M39 60 42 34q1-6 6-2l17 13q8-2 16 0l21-13q4-2 4 3l-1 27c11 34-77 35-66-2Z"
      />
      <path
        fill="#f9dfb9"
        stroke="none"
        d="M41 72q17 18 33-2 12 17 29 2-4 12-31 13-25-1-31-13"
      />
      <path
        fill="#bc704d"
        stroke="none"
        d="m46 39-2 15 13-6Zm54 1-1 14-11-6ZM65 46q1 15 6 0m4 0q1 14 6 0"
      />
      <path d="M51 64q5 6 11 0m20 0q6 6 11 0m-26 9q3 4 6-1 3 5 6 1M45 71l-16-2m16 6-14 3m67-7 15-3m-15 7 14 2" />
      <path fill="#30261f" d="m71 69 2 2 2-2Z" />
      <path stroke="#ddb699" strokeWidth="7" d="M244 78q30-8 10 15l-12 3" />
      <path fill="#ddb699" d="M203 71h45q0 38-13 38h-18q-14 0-14-38Z" />
      <ellipse
        cx="225.5"
        cy="71"
        rx="22.5"
        ry="4"
        fill="#6d4734"
        stroke="#f7dfc4"
      />
      <path
        stroke="#dac1a2"
        d="M220 58c-14-14 12-15 1-32m11 30c-8-10 8-13 3-23M17 51h9m-4-5v10m161-37h12m-6-6v12"
      />
    </svg>
  )
}

export function RemoteModePicker({ onChoose }: RemoteModePickerProps) {
  const modes = preview()?.desktop
    ? REMOTE_MODES.filter(
        (item) => item.id === (preview()?.phone ? "mobile" : "webcam")
      )
    : REMOTE_MODES
  return (
    <div className={`remote-picker ${RemotePickerStyles}`}>
      <StudioLandscape vignette />
      <h2 className="mt-1 mb-7 [font-family:Georgia,serif] text-[clamp(2.25rem,5vw,4rem)] leading-tight tracking-[-0.055em] max-sm:mb-5">
        Choose a <em className="text-[var(--primary)]">camera</em>
      </h2>
      <div className={`remote-cards ${RemoteCardsStyles}`}>
        {modes.map((item) => (
          <button
            type="button"
            className={`remote-mode-card ${RemoteModeCardStyles} ${item.id === "webcam" ? "bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-[var(--primary)]! hover:brightness-95" : "text-[var(--ink)]"}`}
            key={item.id}
            aria-label={item.title}
            onClick={() => onChoose(item.id)}
          >
            <span className="grid size-8 shrink-0 place-items-center">
              <item.icon size={23} strokeWidth={1.6} aria-hidden="true" />
            </span>
            <span className="flex-1">
              <span className="block text-base font-medium">{item.short}</span>
              <span className="mt-0.5 block text-xs opacity-80">
                {item.hint}
              </span>
            </span>
            <ChevronRight
              size={17}
              aria-hidden="true"
              className="opacity-70 group-hover:opacity-100"
            />
          </button>
        ))}
      </div>
    </div>
  )
}
