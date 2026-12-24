import { ArrowUpRight } from "lucide-react"
import { StudioLandscape } from "@/features/remote-eye-tracking/components/remote-mode-picker"
import { trackers } from "@/features/tracking-ui/trial-menu"

const descriptions = {
  remote:
    "Use a webcam to calibrate your gaze, check accuracy and explore 3D Bulb.",
  screen:
    "Connect your eye-tracking glasses to see where you look on a display.",
  scene:
    "Follow your gaze through the scene camera on your eye-tracking glasses.",
}

export function TrackerSetup() {
  return (
    <section aria-labelledby="setup-heading">
      <div className="grid items-center overflow-hidden rounded-[34px] border border-[var(--line)] bg-[var(--card)] sm:grid-cols-[1fr_42%]">
        <div className="p-6 lg:p-9">
          <h1
            id="setup-heading"
            className="font-serif text-[clamp(36px,4vw,56px)] leading-[1.05] tracking-[-0.05em]"
          >
            Choose a <em className="text-[var(--primary)]">tracker</em>
          </h1>
          <p className="mt-3 text-[var(--dim)]">
            Start with your webcam or connect your glasses.
          </p>
        </div>
        <div className="hidden h-44 sm:block">
          <StudioLandscape />
        </div>
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        {trackers.map(({ id, label, path, icon: Icon }) => (
          <a
            key={id}
            href={path}
            className="group rounded-[28px] border border-[var(--line)] bg-[var(--card)] p-5 transition-colors hover:border-[var(--primary)] focus-visible:outline-2 focus-visible:outline-[var(--primary)] lg:p-6"
          >
            <div className="flex items-center justify-between text-[var(--primary)]">
              <Icon size={25} aria-hidden="true" />
              <ArrowUpRight size={20} aria-hidden="true" />
            </div>
            <h2 className="mt-5 text-lg font-semibold">{label}</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              {descriptions[id]}
            </p>
            {id !== "remote" && (
              <span className="mt-4 inline-block text-xs font-medium text-[var(--primary)]">
                In development
              </span>
            )}
          </a>
        ))}
      </div>
    </section>
  )
}
