import { SiteShell } from "../home/landing"
import { Installers } from "./installers"
import "../home/landing.css"
import "./download.css"

export const metadata = {
  title: "Download GazeCore for desktop",
  description:
    "Get webcam eye tracking for macOS, Windows and Linux. Choose your installer and follow the setup guide.",
}
export default function DownloadPage() {
  return (
    <SiteShell>
      <main className="gc-wrap gc-download">
        <Installers />
      </main>
    </SiteShell>
  )
}
