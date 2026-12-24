import { ApiKeysPanel } from "@/components/dashboard/api-keys-panel"
import { DashboardHeader } from "@/components/dashboard/dashboard-header"
import { TrackerSetup } from "@/components/dashboard/tracker-setup"
import { accountStyles } from "@/features/account/account-frame"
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
    <main data-theme={theme} className={accountStyles + " [--radius:0.625rem]"}>
      <DashboardHeader
        session={session}
        busy={busy}
        onSignOut={onSignOut}
        theme={theme}
        toggleTheme={toggleTheme}
      />
      <section className="mx-auto w-full max-w-[1050px] px-[var(--gutter)] py-[clamp(24px,5svh,64px)]">
        <p className="mb-5 text-sm wrap-anywhere text-[var(--dim)] md:hidden">
          {session?.user.email}
        </p>
        <TrackerSetup />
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
        {error ? (
          <p role="alert" className="mt-3 text-sm text-red-500">
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="mt-3 text-sm text-[var(--primary)]">
            {message}
          </p>
        ) : null}
      </section>
    </main>
  )
}
