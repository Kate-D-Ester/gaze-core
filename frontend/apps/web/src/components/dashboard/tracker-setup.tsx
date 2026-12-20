import { ArrowRight } from "lucide-react"
import { useState } from "react"
import { StudioLandscape } from "@/features/remote-eye-tracking/components/remote-mode-picker"

export function TrackerSetup() {
  const [server, setServer] = useState(false)
  return (
    <section
      aria-labelledby="setup-heading"
      className="grid overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--card)] md:grid-cols-[1.1fr_1fr]"
    >
      <div className="grid justify-items-start gap-5 p-6 sm:p-10 lg:p-12">
        <div>
          <h2
            id="setup-heading"
            className="font-serif text-[clamp(36px,4.2vw,56px)] leading-[1.05] tracking-[-0.05em]"
          >
            Set up <em className="text-[var(--primary)]">tracking</em>
          </h2>
          <p className="mt-4 max-w-sm text-base leading-relaxed text-[var(--dim)]">
            Choose a camera, follow five dots, then check your gaze accuracy.
          </p>
        </div>
        <div className="grid gap-1">
          <label className="flex cursor-pointer items-center gap-2 py-1">
            <input
              className="size-4"
              type="checkbox"
              checked={server}
              onChange={(event) => setServer(event.target.checked)}
            />{" "}
            Use server processing
          </label>
          <p className="max-w-sm text-sm text-[var(--dim)]" aria-live="polite">
            {server
              ? "Only eye and head measurements are sent to GazeCore."
              : "Your camera video and gaze processing stay on this device."}
          </p>
        </div>
        <a
          href={
            "/trial/remote-eye-tracking" + (server ? "?processing=server" : "")
          }
          className="inline-flex min-h-12 items-center gap-4 rounded-xl bg-[var(--primary)] px-5 font-semibold text-[var(--primary-foreground)] hover:brightness-105"
        >
          Open remote tracking <ArrowRight size={17} />
        </a>
      </div>
      <div className="max-md:row-start-1 max-md:aspect-[2.05]">
        <StudioLandscape />
      </div>
    </section>
  )
}
