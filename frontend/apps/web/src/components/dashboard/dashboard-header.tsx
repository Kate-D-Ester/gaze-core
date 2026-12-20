import { LogOut, Moon, Sun } from "lucide-react"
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
        <button
          type="button"
          className="grid size-10 place-items-center rounded-xl hover:bg-[var(--secondary)]"
          onClick={toggleTheme}
          aria-label={
            theme === "dark" ? "Switch to Latte" : "Switch to Espresso"
          }
        >
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button
          type="button"
          className="flex min-h-10 items-center gap-2 rounded-xl border border-[var(--line)] px-3 hover:bg-[var(--secondary)]"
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
