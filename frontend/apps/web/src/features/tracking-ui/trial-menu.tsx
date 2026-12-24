import {
  LayoutDashboard,
  Check,
  ChevronDown,
  Eye,
  Glasses,
  Monitor,
  Webcam,
} from "lucide-react"
import Link from "next/link"
import type { TrialMenuProps } from "./trial-menu.types"

const dashboard = {
  id: "dashboard",
  label: "Dashboard",
  icon: LayoutDashboard,
  path: "/dashboard",
} as const
export const trackers = [
  {
    id: "remote",
    label: "Remote eye tracking",
    icon: Webcam,
    path: "/trial/remote-eye-tracking",
  },
  {
    id: "screen",
    label: "Screen tracking",
    icon: Monitor,
    path: "/trial/screen-eye-tracking",
  },
  {
    id: "scene",
    label: "Scene tracking",
    icon: Glasses,
    path: "/trial/scene-camera-eye-tracking",
  },
] as const

const trials = [dashboard, ...trackers]
export function TrialMenu({ current, openDashboard }: TrialMenuProps) {
  return (
    <>
      <button
        type="button"
        popoverTarget="scene-trials"
        aria-label="GazeCore navigation"
        className="eye-brand"
      >
        <span className="eye-logo grid size-8 place-items-center">
          <Eye size={20} aria-hidden="true" />
        </span>
        GazeCore
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <nav id="scene-trials" aria-label="Workspace" popover="auto">
        {trials
          .filter(
            ({ id }) => !openDashboard || id === "dashboard" || id === "remote"
          )
          .map(({ id, label, icon: Icon, path }) => {
            if (current === id) {
              return (
                <span key={id} aria-current="page">
                  <Icon size={17} aria-hidden="true" />
                  {label}
                  <Check size={16} aria-hidden="true" />
                </span>
              )
            }
            if (openDashboard) {
              return (
                <button
                  key={id}
                  type="button"
                  className="w-full"
                  onClick={(event) => {
                    event.currentTarget.closest("nav")?.hidePopover()
                    openDashboard()
                  }}
                >
                  <Icon size={17} aria-hidden="true" />
                  {label}
                </button>
              )
            }
            return (
              <Link key={id} href={path} prefetch={false}>
                <Icon size={17} aria-hidden="true" />
                {label}
              </Link>
            )
          })}
      </nav>
    </>
  )
}
