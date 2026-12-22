import { Installers } from "./installers"
import { SiteShell } from "../home/landing"
import "../home/landing.css"
import "../home/studio.css"
import "./download.css"

export const metadata = { title: "Download GazeCore for desktop" }
export default function DownloadPage() {
  return (
    <SiteShell>
      <main className="gc-wrap gc-download">
        <p className="gc-kicker">GazeCore for desktop</p>
        <h1>
          Take gaze tracking <em>beyond the browser.</em>
        </h1>
        <p>
          Use a webcam to follow your gaze across your display. Show a floating
          bubble or connect a trusted app. Camera video stays on your computer.
        </p>
        <Installers />
        <a className="gc-action" href="/trial/remote-eye-tracking">
          Try the browser version
        </a>
      </main>
    </SiteShell>
  )
}
