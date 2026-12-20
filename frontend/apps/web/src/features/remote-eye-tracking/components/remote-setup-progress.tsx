import { Check } from "lucide-react"
import { REMOTE_STEPS } from "./remote-setup"
import { RemoteStepsStyles } from "@/features/tracking-ui/remote-styles"
import type { RemoteSetupProgressProps } from "./remote-setup-progress.types"
export function RemoteSetupProgress({
  singleMode,
  step,
  replaying,
  allowedSteps,
  onStepChange,
}: RemoteSetupProgressProps) {
  const steps = REMOTE_STEPS.slice(
    singleMode ? 1 : 0,
    replaying ? 3 : undefined
  )
  const labels = steps.map((item) =>
    replaying && item.id === 3 ? "Inspect" : item.label
  )
  return (
    <>
      <select
        aria-label="Go to setup step"
        className="min-h-11 max-w-full min-w-0 rounded-xl bg-[var(--secondary)] px-2 text-sm min-[1150px]:hidden"
        value={step}
        onChange={(event) => onStepChange(Number(event.target.value))}
      >
        {steps.map((item, index) => (
          <option
            key={item.id}
            value={item.id}
            disabled={!allowedSteps.includes(item.id)}
          >
            {index + 1}. {labels[index]}
          </option>
        ))}
      </select>
      <ol
        className={`remote-steps ${RemoteStepsStyles}`}
        aria-label="Setup progress"
      >
        {steps.map((item, index) => {
          const label = labels[index]
          const StepIcon = item.id < step ? Check : item.icon
          return (
            <li
              key={item.id}
              aria-current={step === item.id ? "step" : undefined}
              className={item.id <= step ? "active" : ""}
            >
              <button
                type="button"
                className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl px-2 text-[13px] enabled:hover:bg-[var(--secondary)]"
                aria-label={`${index + 1}. ${label}`}
                aria-current={step === item.id ? "step" : undefined}
                disabled={!allowedSteps.includes(item.id)}
                onClick={() => onStepChange(item.id)}
              >
                <StepIcon size={16} aria-hidden="true" />
                <span>{label}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </>
  )
}
