import type { ApiKeyRecord } from "@/lib/auth.types"
import { Button } from "@workspace/ui/components/button"
import type { ApiKeysPanelProps } from "./api-keys-panel.types"
function getApiKeyLabel(key: ApiKeyRecord) {
  if (key.name && key.name.trim().length > 0) {
    return key.name
  }
  if (key.start && key.start.trim().length > 0) {
    return key.start
  }
  return key.id
}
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
  return (
    <section className="pb-5">
      <p className="text-sm text-[var(--dim)]">
        Create a key for an app that reads your live gaze coordinates. Keep each
        key private.
      </p>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row">
        <input
          value={newKeyName}
          onChange={(event) => onNewKeyNameChange(event.target.value)}
          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
          aria-label="API key name"
          placeholder="API key name"
        />
        <Button disabled={busy} onClick={onCreateKey}>
          Create API Key
        </Button>
      </div>

      {createdApiKey ? (
        <div className="mt-3 rounded-md border bg-muted/60 p-3">
          <p className="text-xs text-muted-foreground">New API Key</p>
          <p className="mt-1 font-mono text-sm break-all">{createdApiKey}</p>
          <Button
            className="mt-3"
            variant="outline"
            disabled={busy}
            onClick={onCopyCreatedKey}
          >
            Copy Key
          </Button>
        </div>
      ) : null}

      <div className="mt-4 space-y-2">
        {loadingKeys && (
          <p className="text-sm text-muted-foreground">Loading keys...</p>
        )}
        {!loadingKeys && apiKeys.length === 0 && (
          <p className="text-sm text-muted-foreground">No API keys yet.</p>
        )}
        {!loadingKeys &&
          apiKeys.length > 0 &&
          apiKeys.map((key) => (
            <div
              key={key.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 wrap-anywhere"
            >
              <div>
                <p className="text-sm font-medium">{getApiKeyLabel(key)}</p>
                <p className="text-xs text-muted-foreground">
                  {key.enabled === false ? "Disabled" : "Enabled"}
                </p>
                {key.start ? (
                  <p className="text-xs text-muted-foreground">
                    Starts with {key.start}****
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-mono text-xs text-muted-foreground">
                  {key.prefix || "gaze_"}
                </p>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => onDeleteKey(key)}
                >
                  Delete
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => onRegenerateKey(key)}
                >
                  Regenerate
                </Button>
              </div>
            </div>
          ))}
      </div>
    </section>
  )
}
