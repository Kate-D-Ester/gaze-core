import { useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import { Controls } from "./Controls"

export function CameraHelp({ retry }: { retry: () => void }) {
  const [open, setOpen] = useState(true)
  const [failed, setFailed] = useState(false)
  if (!open) return null
  const windows = /Windows/.test(navigator.userAgent)
  const mac = /Macintosh/.test(navigator.userAgent)
  return (
    <Controls title="Allow camera access" close={() => setOpen(false)}>
      <p>
        {windows
          ? "In Settings → Privacy & security → Camera, turn on Camera access and Let desktop apps access your camera."
          : mac
            ? "In System Settings → Privacy & Security → Camera, enable GazeCore. Quit and reopen GazeCore if macOS asks."
            : "Allow GazeCore to use your camera in your system privacy settings."}
      </p>
      <p>
        Return here and try again. If a permission prompt appears, choose Allow.
      </p>
      {failed && (
        <p role="alert">
          Couldn’t open Settings. Follow the steps above manually.
        </p>
      )}
      <footer>
        {(windows || mac) && (
          <button
            type="button"
            onClick={() =>
              void invoke("open_camera_settings").catch(() => setFailed(true))
            }
          >
            Open camera settings
          </button>
        )}
        <button type="button" onClick={retry}>
          Try again
        </button>
      </footer>
    </Controls>
  )
}
