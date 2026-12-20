import { ApiKeysPanel } from "@/components/dashboard/api-keys-panel"
import { DashboardHeader } from "@/components/dashboard/dashboard-header"
import { TrackerSetup } from "@/components/dashboard/tracker-setup"
import { LocalData } from "@/features/remote-eye-tracking/local-data"
import { EyeAppStyles } from "@/features/tracking-ui/layout-styles"
import { RemoteAppStyles } from "@/features/tracking-ui/remote-styles"
import { useRemoteTheme } from "@/features/tracking-ui/use-remote-theme"
import type { DashboardPageProps } from "./dashboard-page.types"
export function DashboardPage({
  session,
  busy,
  loadingKeys,
  apiKeys,
  newKeyName,
  createdApiKey,
  message,
  error,
  onSignOut,
  onNewKeyNameChange,
  onCreateKey,
  onCopyCreatedKey,
  onRegenerateKey,
  onDeleteKey,
}: DashboardPageProps) {
  const { theme, toggleTheme } = useRemoteTheme()
  return (
    <main
      data-theme={theme}
      className={"eye-app remote-app " + EyeAppStyles + RemoteAppStyles}
    >
      <DashboardHeader
        session={session}
        busy={busy}
        onSignOut={onSignOut}
        theme={theme}
        toggleTheme={toggleTheme}
      />
      <section className="mx-auto w-full max-w-[1050px] px-[var(--gutter)] py-[clamp(24px,8svh,104px)]">
        <p className="mb-5 text-sm wrap-anywhere text-[var(--dim)] md:hidden">
          {session?.user.email}
        </p>
        <TrackerSetup />
        <div className="mt-6 divide-y divide-[var(--line)] border-y border-[var(--line)] [&>details>summary]:py-5 [&>details>summary]:text-base [&>details>summary]:font-medium">
          {session && (
            <LocalData key={session.user.id} accountId={session.user.id} />
          )}
          <details>
            <summary className="cursor-pointer">API keys</summary>
            <ApiKeysPanel
              loadingKeys={loadingKeys}
              busy={busy}
              apiKeys={apiKeys}
              newKeyName={newKeyName}
              createdApiKey={createdApiKey}
              onNewKeyNameChange={onNewKeyNameChange}
              onCreateKey={onCreateKey}
              onCopyCreatedKey={onCopyCreatedKey}
              onRegenerateKey={onRegenerateKey}
              onDeleteKey={onDeleteKey}
            />
          </details>
        </div>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        {message ? <p className="text-sm text-emerald-600">{message}</p> : null}
      </section>
    </main>
  )
}
