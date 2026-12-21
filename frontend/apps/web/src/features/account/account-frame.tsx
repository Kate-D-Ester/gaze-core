import { Eye, Moon, Sun } from "lucide-react"
import type { PropsWithChildren } from "react"
import { StudioLandscape } from "@/features/remote-eye-tracking/components/remote-mode-picker"
import { EyeHeaderStyles } from "@/features/tracking-ui/head-tracking-styles"
import {
  EyeAppStyles,
  EyeBrandStyles,
} from "@/features/tracking-ui/layout-styles"
import { RemoteAppStyles } from "@/features/tracking-ui/remote-styles"
import { useRemoteTheme } from "@/features/tracking-ui/use-remote-theme"
import type { DashboardHeaderProps } from "@/components/dashboard/dashboard-header.types"

export const accountStyles =
  "eye-app remote-app " + EyeAppStyles + RemoteAppStyles

export function ThemeToggle({
  theme,
  toggleTheme,
}: Pick<DashboardHeaderProps, "theme" | "toggleTheme">) {
  return (
    <button
      type="button"
      className="grid size-10 place-items-center rounded-xl hover:bg-[var(--secondary)]"
      onClick={toggleTheme}
      aria-label={theme === "dark" ? "Switch to Latte" : "Switch to Espresso"}
    >
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  )
}

export function AccountFrame({ children }: PropsWithChildren) {
  const appearance = useRemoteTheme()
  return (
    <main data-theme={appearance.theme} className={accountStyles}>
      <header className={"eye-header " + EyeHeaderStyles}>
        <a href="/" className={EyeBrandStyles} aria-label="GazeCore home">
          <span className="eye-logo grid size-8 place-items-center">
            <Eye size={20} aria-hidden="true" />
          </span>
          GazeCore
        </a>
        <ThemeToggle {...appearance} />
      </header>
      <div className="mx-auto grid w-full max-w-[1050px] flex-1 items-center px-[var(--gutter)] pt-4 pb-12 md:pb-20">
        <section className="mx-auto grid w-full max-w-md overflow-hidden rounded-[24px] border border-[var(--line)] bg-[var(--card)] md:max-w-none md:grid-cols-[1.1fr_1fr]">
          <div className="min-w-0 self-center p-5 sm:p-9 lg:p-12">
            {children}
          </div>
          <div className="relative max-md:row-start-1 max-md:h-[clamp(85px,16svh,148px)]">
            <div className="absolute inset-0">
              <StudioLandscape />
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}

export function SessionLoading() {
  return (
    <main className={accountStyles} data-theme="dark">
      <p
        role="status"
        className="m-auto flex items-center gap-3 text-[var(--dim)]"
      >
        <Eye size={20} className="text-[var(--primary)]" /> Checking your
        session…
      </p>
    </main>
  )
}
