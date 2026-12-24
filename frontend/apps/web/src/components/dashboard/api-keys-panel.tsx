import {
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react"
import { useState } from "react"
import type { ApiKeysPanelProps } from "./api-keys-panel.types"

const action =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-[var(--line)] px-3 text-sm transition-colors hover:bg-[var(--secondary)] disabled:opacity-50"

export function ApiKeysPanel({
  loadingKeys,
  busy,
  apiKeys,
  newKeyName,
  createdApiKey,
  onNewKeyNameChange,
  onCreateKey,
  onCopyCreatedKey,
  onRegenerateKey,
  onDeleteKey,
}: ApiKeysPanelProps) {
  const [visible, setVisible] = useState(false)
  return (
    <section
      aria-labelledby="keys-heading"
      className="mt-5 rounded-[28px] border border-[var(--line)] bg-[var(--card)] p-5 lg:p-6"
    >
      <div className="grid items-center gap-5 lg:grid-cols-2">
        <div>
          <div className="flex items-center gap-3">
            <KeyRound size={24} className="text-[var(--primary)]" aria-hidden />
            <h2 id="keys-heading" className="text-lg font-semibold">
              API keys
            </h2>
            {!loadingKeys && apiKeys.length > 0 && (
              <span className="border-l border-[var(--line)] pl-3 text-sm text-[var(--dim)]">
                {apiKeys.filter((k) => k.enabled !== false).length} active
              </span>
            )}
          </div>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Give a trusted app access to your live gaze coordinates. Use a
            separate key for each app.
          </p>
        </div>
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && newKeyName.trim()) {
              setVisible(false)
              onCreateKey()
            }
          }}
        >
          <input
            value={newKeyName}
            required
            disabled={busy}
            onChange={(event) => onNewKeyNameChange(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-full border border-[var(--line)] bg-[var(--background)] px-4 text-sm focus-visible:outline-[var(--primary)]"
            aria-label="API key name"
            placeholder="App name"
          />
          <button
            type="submit"
            disabled={busy || !newKeyName.trim()}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
          >
            <Plus size={17} aria-hidden />
            Create API key
          </button>
        </form>
      </div>
      {createdApiKey && (
        <div className="mt-5 rounded-[20px] border border-[var(--primary)] p-4">
          <p className="flex items-center gap-2 text-sm">
            <ShieldCheck size={18} aria-hidden />
            Copy your new key before leaving this page.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="min-w-0 grow basis-48 text-sm break-all">
              {visible ? createdApiKey : "••••••••••••••••"}
            </code>
            <button
              type="button"
              className={action}
              aria-label={visible ? "Hide new key" : "Show new key"}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
            <button
              type="button"
              className={action}
              disabled={busy}
              onClick={onCopyCreatedKey}
            >
              <Copy size={16} aria-hidden />
              Copy key
            </button>
          </div>
        </div>
      )}
      {loadingKeys ? (
        <p role="status" className="mt-4 text-sm text-[var(--dim)]">
          Loading keys…
        </p>
      ) : (
        apiKeys.length > 0 && (
          <ul className="mt-5 divide-y divide-[var(--line)] border-t border-[var(--line)]">
            {apiKeys.map((key) => {
              const name = key.name?.trim() || "Unnamed key"
              return (
                <li
                  key={key.id}
                  className="flex flex-wrap items-center justify-between gap-3 pt-4 not-last:pb-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold wrap-anywhere">
                      {name}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
                      <span
                        className={`size-1.5 rounded-full ${key.enabled === false ? "bg-[var(--dim)]" : "bg-[var(--primary)]"}`}
                      />
                      {key.enabled === false ? "Disabled" : "Active"}
                      <code>
                        {(key.start || key.prefix || "gaze_").slice(0, 9)}••••
                      </code>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className={action}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Regenerate this key? Apps using the current key will need the new one."
                          )
                        ) {
                          setVisible(false)
                          onRegenerateKey(key)
                        }
                      }}
                    >
                      <RefreshCw size={15} aria-hidden />
                      Regenerate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className={action}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Delete this key? Apps using it will lose access."
                          )
                        ) {
                          setVisible(false)
                          onDeleteKey(key)
                        }
                      }}
                    >
                      <Trash2 size={15} aria-hidden />
                      Delete
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )
      )}
    </section>
  )
}
