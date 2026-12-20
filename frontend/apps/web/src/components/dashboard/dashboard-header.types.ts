import type { SessionData } from "@/lib/auth.types"

export type DashboardHeaderProps = {
  theme: string
  toggleTheme: () => void
  session: SessionData
  busy: boolean
  onSignOut: () => void
}
