import { Check, ChevronDown, Eye, Glasses, Monitor, Webcam } from "lucide-react"
import Link from "next/link"
import type { TrialMenuProps } from "./trial-menu.types"

const trials = [
  {
    id: "remote",
    label: "Remote eye tracking",
    icon: Webcam,
    path: "remote-eye-tracking",
  },
  {
    id: "screen",
    label: "Screen tracking",
    icon: Monitor,
    path: "screen-eye-tracking",
  },
  {
    id: "scene",
    label: "Scene tracking",
    icon: Glasses,
    path: "scene-camera-eye-tracking",
  },
] as const

export function TrialMenu({ current }: TrialMenuProps) {
  return (
    <>
      <button
        type="button"
        popoverTarget="scene-trials"
        aria-label="GazeCore trials"
        className="eye-brand"
      >
        <span className="eye-logo grid size-8 place-items-center">
          <Eye size={20} aria-hidden="true" />
        </span>
        GazeCore
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <nav id="scene-trials" aria-label="Public trials" popover="auto">
        {trials.map(({ id, label, icon: Icon, path }) =>
          current === id ? (
            <span key={id} aria-current="page">
              <Icon size={17} aria-hidden="true" />
              {label}
              <Check size={16} aria-hidden="true" />
            </span>
          ) : (
            <Link key={id} href={`/trial/${path}`} prefetch={false}>
              <Icon size={17} aria-hidden="true" />
              {label}
            </Link>
          )
        )}
      </nav>
    </>
  )
}
