import { useEffect, useState } from "react"
import { DeleteSelection } from "../tracking-ui/delete-selection"
import { RecordingSelection } from "../gaze-recording/recording-selection"
import {
  deleteHeatmapEntries,
  listHeatmapSummaries,
} from "../gaze-recording/heatmap-archive"
import type { HeatmapArchiveSummary } from "../gaze-recording/heatmap-archive.types"
import {
  deleteCalibrationProfiles,
  readCalibrationProfiles,
  profileSetupDescription,
} from "../tracking-calibration/calibration-profiles"
import { accountStorage } from "./account-storage"

type LocalDataProps = {
  accountId: string
  onRemove?: (ids: string[]) => void
  disabled?: boolean
}
export function LocalData({ accountId, onRemove, disabled }: LocalDataProps) {
  const [open, setOpen] = useState(false)
  return (
    <details
      className="text-left text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer py-2">Local data</summary>
      {open && (
        <LocalItems
          key={accountId}
          accountId={accountId}
          onRemove={onRemove}
          disabled={disabled}
        />
      )}
    </details>
  )
}
function LocalItems({ accountId, onRemove, disabled }: LocalDataProps) {
  const storage = accountStorage(accountId)
  const [profiles, setProfiles] = useState(() =>
    readCalibrationProfiles(storage).profiles.map(({ id, name, context }) => ({
      id,
      name,
      description: profileSetupDescription(context),
    }))
  )
  const [entries, setEntries] = useState<HeatmapArchiveSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void listHeatmapSummaries("remote", accountId)
      .then((items) => {
        if (active) {
          setEntries(items)
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true)
        }
      })
    return () => {
      active = false
    }
  }, [accountId])
  return (
    <div className="grid gap-2 pb-3">
      <p>
        Remote tracking data for this account on this device. Downloads are
        stored separately.
      </p>
      {profiles.length ? (
        <DeleteSelection
          kind="profiles"
          items={profiles}
          disabled={disabled}
          remove={(ids) => {
            if (onRemove) {
              onRemove(ids)
            } else {
              deleteCalibrationProfiles(ids, storage)
            }
            setProfiles((previous) =>
              previous.filter((item) => !ids.includes(item.id))
            )
          }}
        />
      ) : (
        <p>No saved profiles.</p>
      )}
      {failed && <p role="alert">Could not load recordings.</p>}
      {!failed && !entries && <p>Loading recordings…</p>}
      {entries && entries.length > 0 && (
        <RecordingSelection
          entries={entries}
          disabled={disabled}
          remove={async (ids) => {
            await deleteHeatmapEntries(ids, accountId)
            setEntries(entries.filter((item) => !ids.includes(item.id)))
          }}
        />
      )}
      {entries?.length === 0 && <p>No saved recordings.</p>}
    </div>
  )
}
