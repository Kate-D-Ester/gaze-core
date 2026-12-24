import { ThemeToggle } from "@/features/account/account-frame"
import { LogOut } from "lucide-react"
import { TrialMenu } from "@/features/tracking-ui/trial-menu"
import { EyeHeaderStyles } from "@/features/tracking-ui/head-tracking-styles"
import type { DashboardHeaderProps } from "./dashboard-header.types"

export function DashboardHeader({
  session,
  busy,
  onSignOut,
  theme,
  toggleTheme,
}: DashboardHeaderProps) {
  return (
    <header className={"eye-header " + EyeHeaderStyles}>
      <div className="flex items-center gap-3">
        <TrialMenu current="dashboard" />
        <h1 className="border-l border-[var(--line)] pl-5 text-sm text-[var(--dim)] max-sm:sr-only">
          Dashboard
        </h1>
      </div>
      <div className="flex items-center gap-2 sm:gap-4">
        <span className="max-w-[30vw] truncate text-[var(--dim)] max-md:hidden">
          {session?.user.email}
        </span>
        <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
        <button
          type="button"
          className="flex min-h-10 items-center gap-2 rounded-full border border-[var(--line)] px-3 hover:bg-[var(--secondary)]"
          disabled={busy}
          onClick={onSignOut}
          aria-label="Sign out"
        >
          <LogOut size={16} />
          <span className="max-sm:sr-only">Sign out</span>
        </button>
      </div>
    </header>
  )
}
