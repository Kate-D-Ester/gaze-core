import { useState, useEffect } from "react"
import { preview } from "@/features/remote-eye-tracking/preview"
import type { ApiKeyChoice } from "@/features/remote-eye-tracking/preview.types"
import type { Grant } from "./share"

export function SdkControls({
  grant,
  start,
  stop,
}: {
  grant: Grant | null
  start: (value: Grant) => void
  stop: () => void
}) {
  const [keys, setKeys] = useState<ApiKeyChoice[]>([])
  const [keyId, selectKey] = useState("")
  const [refresh, reload] = useState(0)
  const [status, setStatus] = useState("Loading API keys…")
  useEffect(() => {
    if (grant) return
    let active = true
    const load = preview()?.keys
    if (!load) return
    load()
      .then((items) => {
        if (!active) return
        setKeys(items)
        selectKey(items.length === 1 ? items[0]!.id : "")
        setStatus(
          items.length
            ? ""
            : "Create an API key on your GazeCore dashboard, then refresh."
        )
      })
      .catch(() => {
        if (active) setStatus("Could not load keys. Try refreshing.")
      })
    return () => {
      active = false
    }
  }, [refresh, grant])
  const selected = keys.find((k) => k.id === keyId)
  const describe = (k: ApiKeyChoice) =>
    (k.name || "API key") + " · " + k.id.slice(-6)
  return (
    <div className="sdk-controls">
      <div className="control-row">
        <div>
          <strong>SDK access</strong>
          {grant ? (
            <p role="status">
              {grant.connecting ? "Connecting…" : "Sharing live coordinates"}
              <br />
              {grant.label} · Active calibration
            </p>
          ) : (
            <p>
              This key follows your active calibration automatically, even when
              you close the window.
            </p>
          )}
        </div>
        {grant ? (
          <button onClick={stop}>
            {grant.connecting ? "Cancel" : "Stop sharing"}
          </button>
        ) : (
          <button
            onClick={() => {
              setKeys([])
              setStatus("Loading API keys…")
              reload((n) => n + 1)
            }}
          >
            Refresh
          </button>
        )}
      </div>
      {!grant &&
        (status ? (
          <p role="status">{status}</p>
        ) : (
          <>
            <label>
              API key
              <select
                aria-label="API key"
                value={keyId}
                onChange={(e) => selectKey(e.target.value)}
              >
                <option value="" disabled>
                  Choose a key
                </option>
                {keys.map((k) => (
                  <option key={k.id} value={k.id}>
                    {describe(k)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="start-sharing"
              disabled={!selected}
              onClick={() => {
                if (selected)
                  start({
                    keyId,
                    label: describe(selected),
                  })
              }}
            >
              Start sharing
            </button>
          </>
        ))}
    </div>
  )
}
